package com.casavoz.lanscanner

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.SelectionKey
import java.nio.channels.Selector
import java.nio.channels.SocketChannel
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.Collections
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentSkipListSet
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.CRC32
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

class LanScannerModule : Module() {

  private class HostAccumulator(val ip: String) {
    @Volatile var hostname: String = ""
    @Volatile var mac: String = ""
    @Volatile var mdnsName: String = ""
    @Volatile var ssdpServer: String = ""
    @Volatile var ssdpLocation: String = ""
    @Volatile var protoHint: String = ""
    @Volatile var protoMeta: String = ""
    @Volatile var latencyMs: Int = 0
    val openPorts = ConcurrentSkipListSet<Int>()
    val mdnsServices = ConcurrentSkipListSet<String>()

    fun toMap(): Map<String, Any> = mapOf(
      "ip" to ip,
      "hostname" to hostname,
      "mac" to mac,
      "openPorts" to openPorts.toList(),
      "mdnsServices" to mdnsServices.toList(),
      "mdnsName" to mdnsName,
      "ssdpServer" to ssdpServer,
      "ssdpLocation" to ssdpLocation,
      "protoHint" to protoHint,
      "protoMeta" to protoMeta,
      "latencyMs" to latencyMs
    )
  }

  private data class GreeSession(val mac: String, val key: String)

  // Automatically negotiated Gree / Panavox EWPE AC session keys (zero user intervention)
  private val greeSessions = ConcurrentHashMap<String, GreeSession>()

  private class LanWsClient(
    private val socket: Socket,
    private val input: InputStream,
    private val output: OutputStream
  ) {
    private val rng = SecureRandom()

    fun sendText(text: String) {
      sendFrame(0x1, text.toByteArray(Charsets.UTF_8))
    }

    private fun sendFrame(opcode: Int, payload: ByteArray) {
      val out = ByteArrayOutputStream()
      out.write(0x80 or (opcode and 0x0F))
      val len = payload.size
      when {
        len <= 125 -> out.write(0x80 or len)
        len <= 65535 -> {
          out.write(0x80 or 126)
          out.write((len shr 8) and 0xFF)
          out.write(len and 0xFF)
        }
        else -> {
          out.write(0x80 or 127)
          val buf = ByteBuffer.allocate(8).putLong(len.toLong()).array()
          out.write(buf)
        }
      }
      val mask = ByteArray(4)
      rng.nextBytes(mask)
      out.write(mask)
      val masked = ByteArray(len)
      for (i in 0 until len) {
        masked[i] = (payload[i].toInt() xor mask[i % 4].toInt()).toByte()
      }
      out.write(masked)
      synchronized(output) {
        output.write(out.toByteArray())
        output.flush()
      }
    }

    private fun readFully(buf: ByteArray) {
      var offset = 0
      while (offset < buf.size) {
        val read = input.read(buf, offset, buf.size - offset)
        if (read < 0) throw IllegalStateException("Conexión cerrada por el dispositivo")
        offset += read
      }
    }

    fun readText(timeoutMs: Int): String? {
      val deadline = System.currentTimeMillis() + timeoutMs
      while (System.currentTimeMillis() < deadline) {
        val remaining = (deadline - System.currentTimeMillis()).toInt().coerceAtLeast(200)
        socket.soTimeout = remaining
        val b0 = input.read()
        if (b0 < 0) return null
        val b1 = input.read()
        if (b1 < 0) return null

        val opcode = b0 and 0x0F
        val isMasked = (b1 and 0x80) != 0
        var payloadLen = (b1 and 0x7F)
        if (payloadLen == 126) {
          val ext = ByteArray(2)
          readFully(ext)
          payloadLen = ((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)
        } else if (payloadLen == 127) {
          val ext = ByteArray(8)
          readFully(ext)
          payloadLen = ByteBuffer.wrap(ext).long.toInt().coerceIn(0, 2 * 1024 * 1024)
        }

        val mask = ByteArray(4)
        if (isMasked) {
          readFully(mask)
        }

        val data = ByteArray(payloadLen)
        if (payloadLen > 0) {
          readFully(data)
        }
        if (isMasked) {
          for (i in 0 until payloadLen) {
            data[i] = (data[i].toInt() xor mask[i % 4].toInt()).toByte()
          }
        }

        when (opcode) {
          0x1 -> return String(data, Charsets.UTF_8)
          0x8 -> return null
          0x9 -> sendFrame(0xA, data)
        }
      }
      return null
    }

    fun close() {
      try {
        sendFrame(0x8, ByteArray(0))
      } catch (_: Exception) {
      }
      try {
        socket.close()
      } catch (_: Exception) {
      }
    }
  }

  companion object {
    private const val GEMINI_PACKAGE = "com.google.android.apps.bard"
    private const val GREE_GENERIC_KEY = "a3K8Bx%2r8Y7#xDh"

    // 25 ports tested concurrently via non-blocking NIO Selector (550ms window per batch):
    // 53 (DNS), 80/443/8080 (HTTP/Shelly/Hue/WLED/Tasmota/Tapo), 1400 (Sonos), 1883 (MQTT),
    // 3000/3001 (LG WebOS TV), 6444 (Midea/Panavox AC), 6466 (Android TV Remote),
    // 6668 (Tuya/Smart Life), 8001/8002 (Samsung Tizen TV), 8008/8009 (Chromecast/Google TV),
    // 8060 (Roku TV), 8081 (Sonoff DIY), 8123 (Home Assistant), 9999/20002 (TP-Link Kasa/Tapo),
    // 20060 (Sony Bravia Simple IP), 55443 (Yeelight/Xiaomi), 445 (PC), 554 (Cam), 62078 (Apple)
    private val SCAN_PORTS = intArrayOf(
      53, 80, 443, 1400, 1883, 3000, 3001, 6444, 6466, 6668, 8001, 8002,
      8008, 8009, 8060, 8080, 8081, 8123, 9999, 20002, 20060, 55443, 445, 554, 62078
    )

    private val SINGLE_IP_PORTS = intArrayOf(
      53, 80, 443, 1400, 1883, 3000, 3001, 5555, 6444, 6466, 6668, 6669, 8001, 8002,
      8008, 8009, 8060, 8080, 8081, 8443, 8123, 9999, 20002, 20060, 55000, 55443, 22, 139, 445, 554, 62078
    )

    private val MDNS_SERVICE_TYPES = listOf(
      "_googlecast._tcp.",
      "_androidtvremote2._tcp.",
      "_home-assistant._tcp.",
      "_hap._tcp.",
      "_matter._tcp.",
      "_shelly._tcp.",
      "_http._tcp.",
      "_esphomelib._tcp.",
      "_hue._tcp.",
      "_wled._tcp.",
      "_wiz._udp.",
      "_miio._udp.",
      "_spotify-connect._tcp.",
      "_airplay._tcp.",
      "_ipp._tcp."
    )
  }

  private fun getContext(): Context {
    return appContext.reactContext ?: throw IllegalStateException("React context unavailable")
  }

  private fun isPrivateLanIp(host: String): Boolean {
    val clean = host.trim()
    if (clean.endsWith(".local", ignoreCase = true)) return true
    val parts = clean.split(".")
    if (parts.size != 4) return false
    val a = parts[0].toIntOrNull() ?: return false
    val b = parts[1].toIntOrNull() ?: return false
    if (a == 10) return true
    if (a == 192 && b == 168) return true
    if (a == 172 && b in 16..31) return true
    return false
  }

  private fun aesEcbEncryptB64(plain: String, keyStr: String): String {
    val keySpec = SecretKeySpec(keyStr.toByteArray(Charsets.UTF_8), "AES")
    val cipher = Cipher.getInstance("AES/ECB/PKCS5Padding")
    cipher.init(Cipher.ENCRYPT_MODE, keySpec)
    val enc = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(enc, Base64.NO_WRAP)
  }

  private fun aesEcbDecryptB64(b64: String, keyStr: String): String {
    val keySpec = SecretKeySpec(keyStr.toByteArray(Charsets.UTF_8), "AES")
    val cipher = Cipher.getInstance("AES/ECB/PKCS5Padding")
    cipher.init(Cipher.DECRYPT_MODE, keySpec)
    val raw = Base64.decode(b64, Base64.DEFAULT)
    return String(cipher.doFinal(raw), Charsets.UTF_8)
  }

  private fun kasaXorEncodeWithHeader(plainJson: String): ByteArray {
    val plain = plainJson.toByteArray(Charsets.UTF_8)
    val outBuf = ByteBuffer.allocate(4 + plain.size)
    outBuf.putInt(plain.size)
    var key = 171
    for (b in plain) {
      val enc = (b.toInt() and 0xFF) xor key
      key = enc
      outBuf.put(enc.toByte())
    }
    return outBuf.array()
  }

  private fun kasaXorEncodeRaw(plainJson: String): ByteArray {
    val plain = plainJson.toByteArray(Charsets.UTF_8)
    val out = ByteArray(plain.size)
    var key = 171
    for (i in plain.indices) {
      val enc = (plain[i].toInt() and 0xFF) xor key
      key = enc
      out[i] = enc.toByte()
    }
    return out
  }

  private fun kasaXorDecodeRaw(buf: ByteArray, offset: Int, len: Int): String {
    val dec = ByteArray(len)
    var rKey = 171
    for (i in 0 until len) {
      val c = buf[offset + i].toInt() and 0xFF
      dec[i] = (c xor rKey).toByte()
      rKey = c
    }
    return String(dec, Charsets.UTF_8)
  }

  private fun connectLanWebSocket(
    ip: String,
    port: Int,
    pathAndQuery: String,
    useTls: Boolean,
    connectTimeoutMs: Int = 2400
  ): LanWsClient {
    if (!isPrivateLanIp(ip)) {
      throw IllegalArgumentException("Solo se permiten conexiones directas a IPs de red local Wi-Fi ($ip)")
    }

    val rawSocket = Socket()
    rawSocket.connect(InetSocketAddress(ip, port), connectTimeoutMs)
    val finalSocket: Socket = if (useTls) {
      val trustAllLan = arrayOf<X509TrustManager>(object : X509TrustManager {
        override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
        override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
      })
      val sslCtx = SSLContext.getInstance("TLS")
      sslCtx.init(null, trustAllLan, SecureRandom())
      val sslSock = sslCtx.socketFactory.createSocket(rawSocket, ip, port, true) as javax.net.ssl.SSLSocket
      sslSock.soTimeout = connectTimeoutMs + 1500
      sslSock.startHandshake()
      sslSock
    } else {
      rawSocket
    }

    finalSocket.soTimeout = 3500
    val input = finalSocket.getInputStream()
    val output = finalSocket.getOutputStream()

    val nonce = ByteArray(16)
    SecureRandom().nextBytes(nonce)
    val wsKey = Base64.encodeToString(nonce, Base64.NO_WRAP)

    val req = (
      "GET $pathAndQuery HTTP/1.1\r\n" +
        "Host: $ip:$port\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        "Sec-WebSocket-Key: $wsKey\r\n" +
        "Sec-WebSocket-Version: 13\r\n" +
        "Origin: http://$ip\r\n\r\n"
      ).toByteArray(Charsets.UTF_8)

    output.write(req)
    output.flush()

    val headerBuf = ByteArrayOutputStream()
    var state = 0
    while (headerBuf.size() < 8192) {
      val b = input.read()
      if (b < 0) break
      headerBuf.write(b)
      state = when {
        state == 0 && b == '\r'.code -> 1
        state == 1 && b == '\n'.code -> 2
        state == 2 && b == '\r'.code -> 3
        state == 3 && b == '\n'.code -> 4
        b == '\r'.code -> 1
        else -> 0
      }
      if (state == 4) break
    }

    val headerText = String(headerBuf.toByteArray(), Charsets.UTF_8)
    val firstLine = headerText.lineSequence().firstOrNull() ?: ""
    if (!firstLine.contains("101")) {
      try {
        finalSocket.close()
      } catch (_: Exception) {
      }
      throw IllegalStateException("El televisor no aceptó WebSocket ($firstLine)")
    }

    return LanWsClient(finalSocket, input, output)
  }

  private fun readArpMacMap(): Map<String, String> {
    val result = HashMap<String, String>()
    try {
      val arpFile = File("/proc/net/arp")
      if (arpFile.exists() && arpFile.canRead()) {
        arpFile.forEachLine { line ->
          val parts = line.trim().split(Regex("\\s+"))
          if (parts.size >= 4) {
            val ip = parts[0]
            val mac = parts[3].uppercase()
            if (mac.length == 17 && mac != "00:00:00:00:00:00" && mac.contains(":")) {
              result[ip] = mac
            }
          }
        }
      }
    } catch (_: Exception) {
    }
    return result
  }

  private fun formatDhcpIp(raw: Int): String {
    if (raw == 0) return ""
    return String.format(
      "%d.%d.%d.%d",
      raw and 0xff,
      raw shr 8 and 0xff,
      raw shr 16 and 0xff,
      raw shr 24 and 0xff
    )
  }

  private fun detectLocalWifi(): Map<String, Any> {
    var localIp = ""
    var gatewayIp = ""
    var isWifi = false

    val ctx = getContext().applicationContext

    // 1. Modern Android ConnectivityManager LinkProperties (most accurate on Android 10-16)
    try {
      val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      val active = cm?.activeNetwork
      val caps = if (active != null) cm.getNetworkCapabilities(active) else null
      val props = if (active != null) cm.getLinkProperties(active) else null
      if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && props != null) {
        isWifi = true
        for (la in props.linkAddresses) {
          val addr = la.address
          if (addr is Inet4Address && !addr.isLoopbackAddress) {
            localIp = addr.hostAddress ?: ""
            break
          }
        }
        for (route in props.routes) {
          val gw = route.gateway
          if (gw is Inet4Address && !gw.isLoopbackAddress && gw.hostAddress != "0.0.0.0") {
            gatewayIp = gw.hostAddress ?: ""
            break
          }
        }
      }
    } catch (_: Exception) {
    }

    // 2. Fallback WifiManager dhcpInfo
    if (localIp.isEmpty() || localIp == "0.0.0.0") {
      try {
        val wifiManager = ctx.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val dhcp = wifiManager?.dhcpInfo
        if (dhcp != null && dhcp.ipAddress != 0) {
          localIp = formatDhcpIp(dhcp.ipAddress)
          if (gatewayIp.isEmpty()) gatewayIp = formatDhcpIp(dhcp.gateway)
          isWifi = true
        }
      } catch (_: Exception) {
      }
    }

    // 3. Fallback NetworkInterface enumeration
    if (localIp.isEmpty() || localIp == "0.0.0.0") {
      try {
        val interfaces = Collections.list(NetworkInterface.getNetworkInterfaces())
        for (nif in interfaces) {
          if (!nif.isUp || nif.isLoopback) continue
          val name = nif.name.lowercase()
          val addrs = Collections.list(nif.inetAddresses)
          for (addr in addrs) {
            if (addr is Inet4Address && !addr.isLoopbackAddress && addr.isSiteLocalAddress) {
              val candidate = addr.hostAddress ?: continue
              if (name.startsWith("wlan") || name.startsWith("wifi") || name.startsWith("ap")) {
                localIp = candidate
                isWifi = true
                break
              } else if (localIp.isEmpty()) {
                localIp = candidate
              }
            }
          }
          if (isWifi && localIp.isNotEmpty()) break
        }
      } catch (_: Exception) {
      }
    }

    val parts = localIp.split(".")
    val prefix = if (parts.size == 4) "${parts[0]}.${parts[1]}.${parts[2]}" else "192.168.1"
    if (gatewayIp.isEmpty() || gatewayIp == "0.0.0.0") {
      gatewayIp = "$prefix.1"
    }

    return mapOf(
      "ip" to (if (localIp.isNotEmpty()) localIp else "0.0.0.0"),
      "subnetPrefix" to prefix,
      "gateway" to gatewayIp,
      "isWifi" to isWifi
    )
  }

  /**
   * SSDP (:1900 UPnP/DLNA/DIAL/Roku/Samsung/LG/Hue) + Yeelight/Xiaomi (:1982 wifi_bulb)
   */
  private fun runSsdpAndYeelightDiscovery(
    hosts: ConcurrentHashMap<String, HostAccumulator>,
    localIp: String,
    durationMs: Long
  ) {
    var socket: DatagramSocket? = null
    try {
      socket = DatagramSocket()
      socket.broadcast = true
      socket.soTimeout = 350

      val ssdpGroup = InetAddress.getByName("239.255.255.250")
      val queries = listOf(
        "ssdp:all",
        "upnp:rootdevice",
        "urn:schemas-upnp-org:device:MediaRenderer:1",
        "urn:dial-multiscreen-org:service:dial:1"
      )
      for (st in queries) {
        val payload = (
          "M-SEARCH * HTTP/1.1\r\n" +
            "HOST: 239.255.255.250:1900\r\n" +
            "MAN: \"ssdp:discover\"\r\n" +
            "MX: 2\r\n" +
            "ST: $st\r\n\r\n"
          ).toByteArray(Charsets.UTF_8)
        socket.send(DatagramPacket(payload, payload.size, ssdpGroup, 1900))
      }

      // Yeelight / Xiaomi Wi-Fi Smart Bulb discovery on port 1982
      val yeePayload = (
        "M-SEARCH * HTTP/1.1\r\n" +
          "HOST: 239.255.255.250:1982\r\n" +
          "MAN: \"ssdp:discover\"\r\n" +
          "ST: wifi_bulb\r\n\r\n"
        ).toByteArray(Charsets.UTF_8)
      socket.send(DatagramPacket(yeePayload, yeePayload.size, ssdpGroup, 1982))

      // Govee LAN discovery on 239.255.255.250:4001
      val goveeGroup = InetAddress.getByName("239.255.255.250")
      val goveePayload = """{"msg":{"cmd":"scan","data":{"account_topic":"reserve"}}}""".toByteArray(Charsets.UTF_8)
      socket.send(DatagramPacket(goveePayload, goveePayload.size, goveeGroup, 4001))

      val deadline = System.currentTimeMillis() + durationMs
      val buf = ByteArray(4096)
      while (System.currentTimeMillis() < deadline) {
        try {
          val recv = DatagramPacket(buf, buf.size)
          socket.receive(recv)
          val senderIp = recv.address?.hostAddress ?: continue
          if (senderIp == localIp) continue
          val text = String(recv.data, 0, recv.length, Charsets.UTF_8)
          val acc = hosts.getOrPut(senderIp) { HostAccumulator(senderIp) }
          if (acc.latencyMs == 0) acc.latencyMs = 10

          if (text.contains("yeelight://", ignoreCase = true)) {
            acc.protoHint = "yeelight"
            acc.openPorts.add(55443)
            val meta = JSONObject()
            for (line in text.split("\r\n", "\n")) {
              val idx = line.indexOf(':')
              if (idx > 0) {
                val k = line.substring(0, idx).trim().lowercase()
                val v = line.substring(idx + 1).trim()
                if (k in listOf("model", "power", "bright", "name", "id")) {
                  meta.put(k, v)
                }
              }
            }
            acc.protoMeta = meta.toString()
          } else {
            for (line in text.split("\r\n", "\n")) {
              val lower = line.lowercase()
              if (lower.startsWith("server:") && acc.ssdpServer.isEmpty()) {
                acc.ssdpServer = line.substringAfter(":").trim()
              } else if (lower.startsWith("location:") && acc.ssdpLocation.isEmpty()) {
                acc.ssdpLocation = line.substringAfter(":").trim()
              }
            }
          }
          sendEvent("onHostFound", acc.toMap())
        } catch (_: Exception) {
        }
      }
    } catch (_: Exception) {
    } finally {
      try {
        socket?.close()
      } catch (_: Exception) {
      }
    }
  }

  /**
   * Active UDP broadcasts for WiZ (:38899), Panavox/Gree AC (:7000 with auto-bind!),
   * TP-Link Kasa/Tapo (:9999 / :20002), Xiaomi miIO (:54321), Midea/Panavox AC (:6444 / :20086),
   * Broadlink/AUX AC & Plugs (:80), and LIFX (:56700).
   */
  private fun runUdpSmartHomeDiscovery(
    hosts: ConcurrentHashMap<String, HostAccumulator>,
    prefix: String,
    localIp: String,
    durationMs: Long
  ) {
    var sock: DatagramSocket? = null
    try {
      sock = DatagramSocket()
      sock.broadcast = true
      sock.soTimeout = 300

      val targets = listOf(
        InetAddress.getByName("$prefix.255"),
        InetAddress.getByName("255.255.255.255")
      )

      // 1. Philips WiZ Smart Bulbs & Plugs (:38899)
      val wizPilot = """{"method":"getPilot","params":{}}""".toByteArray(Charsets.UTF_8)
      // 2. Panavox / Gree / EWPE Smart Air Conditioners (:7000)
      val greeScan = """{"t":"scan"}""".toByteArray(Charsets.UTF_8)
      // 3. TP-Link Kasa & Tapo (:9999)
      val kasaUdp = kasaXorEncodeRaw("""{"system":{"get_sysinfo":{}}}""")
      // 4. Xiaomi miIO 32-byte Hello (:54321)
      val miioHello = ByteArray(32) { idx ->
        when (idx) {
          0 -> 0x21.toByte()
          1 -> 0x31.toByte()
          2 -> 0x00.toByte()
          3 -> 0x20.toByte()
          else -> 0xFF.toByte()
        }
      }
      // 5. LIFX GetService (:56700)
      val lifxDiscovery = ByteArray(36).apply {
        this[0] = 0x24
        this[3] = 0x34
        this[32] = 0x02
      }
      // 6. Midea / Panavox / NetHome AC V2/V3 LAN Broadcast (:6444 and :20086)
      val mideaProbe = byteArrayOf(
        0x5a, 0x5a, 0x01, 0x11, 0x48, 0x00, 0x92.toByte(), 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x7f, 0x75, 0xbd.toByte(), 0x6b, 0x3e, 0x4f, 0x8b.toByte(), 0x76,
        0x2e, 0x84.toByte(), 0x9c.toByte(), 0x6e, 0x57, 0x8d.toByte(), 0x65, 0x90.toByte(),
        0x03, 0x6e, 0x9d.toByte(), 0x43, 0x42, 0xa5.toByte(), 0x0f, 0x1f,
        0x56, 0x9e.toByte(), 0xb8.toByte(), 0xec.toByte(), 0x91.toByte(), 0x8e.toByte(), 0x92.toByte(), 0xe5.toByte()
      )
      // 7. Broadlink / AUX AC & SP Smart Plugs (:80)
      val broadlinkProbe = ByteArray(48).apply {
        val ipParts = localIp.split(".").mapNotNull { it.toIntOrNull() }
        if (ipParts.size == 4) {
          this[0x18] = ipParts[3].toByte()
          this[0x19] = ipParts[2].toByte()
          this[0x1a] = ipParts[1].toByte()
          this[0x1b] = ipParts[0].toByte()
        }
        val port = sock.localPort
        this[0x1c] = (port and 0xFF).toByte()
        this[0x1d] = ((port shr 8) and 0xFF).toByte()
        this[0x26] = 0x06
        var checksum = 0xbeaf
        for (b in this) checksum += (b.toInt() and 0xFF)
        this[0x20] = (checksum and 0xFF).toByte()
        this[0x21] = ((checksum shr 8) and 0xFF).toByte()
      }

      for (bcast in targets) {
        try { sock.send(DatagramPacket(wizPilot, wizPilot.size, bcast, 38899)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(greeScan, greeScan.size, bcast, 7000)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(kasaUdp, kasaUdp.size, bcast, 9999)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(miioHello, miioHello.size, bcast, 54321)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(lifxDiscovery, lifxDiscovery.size, bcast, 56700)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(mideaProbe, mideaProbe.size, bcast, 6444)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(mideaProbe, mideaProbe.size, bcast, 20086)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(broadlinkProbe, broadlinkProbe.size, bcast, 80)) } catch (_: Exception) {}
      }

      val deadline = System.currentTimeMillis() + durationMs
      val buf = ByteArray(4096)
      while (System.currentTimeMillis() < deadline) {
        try {
          val recv = DatagramPacket(buf, buf.size)
          sock.receive(recv)
          val senderIp = recv.address?.hostAddress ?: continue
          if (senderIp == localIp || senderIp == "0.0.0.0") continue
          val srcPort = recv.port
          val acc = hosts.getOrPut(senderIp) { HostAccumulator(senderIp) }
          if (acc.latencyMs == 0) acc.latencyMs = 11

          when (srcPort) {
            38899 -> {
              val txt = String(recv.data, 0, recv.length, Charsets.UTF_8)
              acc.protoHint = "wiz"
              acc.protoMeta = txt
              try {
                val resObj = JSONObject(txt).optJSONObject("result")
                val m = resObj?.optString("mac") ?: ""
                if (m.length == 12) {
                  acc.mac = m.uppercase().chunked(2).joinToString(":")
                }
              } catch (_: Exception) {}
            }
            7000 -> {
              val txt = String(recv.data, 0, recv.length, Charsets.UTF_8)
              try {
                val outer = JSONObject(txt)
                if (outer.optString("t") == "pack") {
                  val dec = aesEcbDecryptB64(outer.optString("pack"), GREE_GENERIC_KEY)
                  val devObj = JSONObject(dec)
                  if (devObj.optString("t") == "dev") {
                    val acMac = devObj.optString("mac").ifEmpty { devObj.optString("cid") }
                    acc.protoHint = "gree_ac"
                    acc.protoMeta = dec
                    if (acMac.length == 12) {
                      acc.mac = acMac.uppercase().chunked(2).joinToString(":")
                      // Auto-bind silently so user can turn AC on/off immediately with ZERO key!
                      autoBindGreeAc(senderIp, acMac)
                    }
                  }
                }
              } catch (_: Exception) {
                if (acc.protoHint.isEmpty()) acc.protoHint = "gree_ac"
              }
            }
            9999 -> {
              val dec = kasaXorDecodeRaw(recv.data, 0, recv.length)
              if (dec.contains("get_sysinfo")) {
                acc.protoHint = "kasa"
                acc.protoMeta = dec
                acc.openPorts.add(9999)
              }
            }
            54321 -> {
              if (recv.length >= 32 && recv.data[0] == 0x21.toByte() && recv.data[1] == 0x31.toByte()) {
                if (acc.protoHint.isEmpty()) {
                  acc.protoHint = "miio"
                }
              }
            }
            56700 -> {
              if (acc.protoHint.isEmpty()) acc.protoHint = "lifx"
            }
            6444, 20086 -> {
              acc.protoHint = "midea_ac"
              acc.openPorts.add(6444)
            }
            80 -> {
              if (recv.length >= 64) {
                acc.protoHint = "broadlink"
                val macBytes = recv.data.sliceArray(0x3a..0x3f).reversedArray()
                acc.mac = macBytes.joinToString(":") { "%02X".format(it) }
              }
            }
          }
          sendEvent("onHostFound", acc.toMap())
        } catch (_: Exception) {
        }
      }
    } catch (_: Exception) {
    } finally {
      try {
        sock?.close()
      } catch (_: Exception) {
      }
    }
  }

  /**
   * Passive UDP listener on ports 6666 & 6667 (Tuya / Smart Life continuous Wi-Fi heartbeat)
   * and 4002 (Govee scan reply). Catches sleeping 2.4GHz Tuya bulbs, plugs, and ACs!
   */
  private fun listenPassiveTuyaAndGoveeUdp(
    hosts: ConcurrentHashMap<String, HostAccumulator>,
    localIp: String,
    port: Int,
    durationMs: Long
  ) {
    var sock: DatagramSocket? = null
    try {
      sock = DatagramSocket(null)
      sock.reuseAddress = true
      sock.bind(InetSocketAddress(port))
      sock.soTimeout = 350

      val tuyaUdpKey = MessageDigest.getInstance("MD5").digest("yGAdlopoPVldABfn".toByteArray(Charsets.UTF_8))
      val tuyaKeySpec = SecretKeySpec(tuyaUdpKey, "AES")

      val deadline = System.currentTimeMillis() + durationMs
      val buf = ByteArray(2048)
      while (System.currentTimeMillis() < deadline) {
        try {
          val recv = DatagramPacket(buf, buf.size)
          sock.receive(recv)
          val senderIp = recv.address?.hostAddress ?: continue
          if (senderIp == localIp || senderIp == "0.0.0.0") continue

          val acc = hosts.getOrPut(senderIp) { HostAccumulator(senderIp) }
          if (acc.latencyMs == 0) acc.latencyMs = 14

          if (port == 4002) {
            acc.protoHint = "govee"
            acc.protoMeta = String(recv.data, 0, recv.length, Charsets.UTF_8)
          } else {
            // Port 6666 or 6667 -> Guaranteed Tuya / Smart Life Wi-Fi device!
            if (acc.protoHint.isEmpty()) acc.protoHint = "tuya"
            acc.openPorts.add(6668)

            if (port == 6666 && recv.length > 28) {
              val jsonTxt = String(recv.data, 20, recv.length - 28, Charsets.UTF_8)
              if (jsonTxt.startsWith("{")) acc.protoMeta = jsonTxt
            } else if (port == 6667 && recv.length > 28) {
              try {
                val encSlice = recv.data.copyOfRange(20, recv.length - 8)
                if (encSlice.isNotEmpty() && encSlice.size % 16 == 0) {
                  val cipher = Cipher.getInstance("AES/ECB/PKCS5Padding")
                  cipher.init(Cipher.DECRYPT_MODE, tuyaKeySpec)
                  val decTxt = String(cipher.doFinal(encSlice), Charsets.UTF_8)
                  if (decTxt.contains("gwId")) acc.protoMeta = decTxt
                }
              } catch (_: Exception) {
              }
            }
          }
          sendEvent("onHostFound", acc.toMap())
        } catch (_: Exception) {
        }
      }
    } catch (_: Exception) {
    } finally {
      try {
        sock?.close()
      } catch (_: Exception) {
      }
    }
  }

  /**
   * Raw mDNS multicast DNS-SD packet query on 224.0.0.251:5353 to catch responders directly by IP
   */
  private fun runRawMdnsMulticastPing(
    hosts: ConcurrentHashMap<String, HostAccumulator>,
    localIp: String,
    durationMs: Long
  ) {
    var mSock: MulticastSocket? = null
    try {
      val group = InetAddress.getByName("224.0.0.251")
      mSock = MulticastSocket(5353)
      mSock.reuseAddress = true
      mSock.soTimeout = 300
      try { mSock.joinGroup(group) } catch (_: Exception) {}

      // DNS query for _services._dns-sd._udp.local. (PTR = 0x000c, QU/QM = 0x0001)
      val dnsQuery = byteArrayOf(
        0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x09, '_'.code.toByte(), 's'.code.toByte(), 'e'.code.toByte(), 'r'.code.toByte(),
        'v'.code.toByte(), 'i'.code.toByte(), 'c'.code.toByte(), 'e'.code.toByte(), 's'.code.toByte(),
        0x07, '_'.code.toByte(), 'd'.code.toByte(), 'n'.code.toByte(), 's'.code.toByte(),
        '-'.code.toByte(), 's'.code.toByte(), 'd'.code.toByte(),
        0x04, '_'.code.toByte(), 'u'.code.toByte(), 'd'.code.toByte(), 'p'.code.toByte(),
        0x05, 'l'.code.toByte(), 'o'.code.toByte(), 'c'.code.toByte(), 'a'.code.toByte(), 'l'.code.toByte(),
        0x00, 0x00, 0x0c, 0x00, 0x01
      )
      mSock.send(DatagramPacket(dnsQuery, dnsQuery.size, group, 5353))

      val deadline = System.currentTimeMillis() + durationMs
      val buf = ByteArray(2048)
      while (System.currentTimeMillis() < deadline) {
        try {
          val recv = DatagramPacket(buf, buf.size)
          mSock.receive(recv)
          val senderIp = recv.address?.hostAddress ?: continue
          if (senderIp == localIp || senderIp.contains(":")) continue
          val acc = hosts.getOrPut(senderIp) { HostAccumulator(senderIp) }
          if (acc.latencyMs == 0) acc.latencyMs = 12
          sendEvent("onHostFound", acc.toMap())
        } catch (_: Exception) {
        }
      }
    } catch (_: Exception) {
    } finally {
      try {
        mSock?.close()
      } catch (_: Exception) {
      }
    }
  }

  /**
   * Sequential NsdManager discovery + single-flight resolve queue so Android never drops
   * mDNS services with FAILURE_ALREADY_ACTIVE.
   */
  private fun startSequentialMdnsDiscovery(
    ctx: Context,
    hosts: ConcurrentHashMap<String, HostAccumulator>,
    stopFlag: AtomicBoolean
  ): Pair<List<Pair<NsdManager, NsdManager.DiscoveryListener>>, Thread?> {
    val nsdManager = ctx.getSystemService(Context.NSD_SERVICE) as? NsdManager
      ?: return Pair(emptyList(), null)
    val active = mutableListOf<Pair<NsdManager, NsdManager.DiscoveryListener>>()
    val resolveQueue = LinkedBlockingQueue<Pair<String, NsdServiceInfo>>()

    val worker = Thread {
      while (!stopFlag.get()) {
        val item = try {
          resolveQueue.poll(250, TimeUnit.MILLISECONDS)
        } catch (_: Exception) {
          null
        } ?: continue

        val (serviceType, serviceInfo) = item
        val latch = CountDownLatch(1)
        try {
          nsdManager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
            override fun onResolveFailed(si: NsdServiceInfo, errorCode: Int) {
              latch.countDown()
            }

            override fun onServiceResolved(resolved: NsdServiceInfo) {
              try {
                val hostAddr = resolved.host?.hostAddress
                if (!hostAddr.isNullOrBlank() && !hostAddr.contains(":")) {
                  val acc = hosts.getOrPut(hostAddr) { HostAccumulator(hostAddr) }
                  acc.mdnsServices.add(serviceType)
                  if (resolved.port > 0) acc.openPorts.add(resolved.port)
                  if (!resolved.serviceName.isNullOrBlank() && acc.mdnsName.isEmpty()) {
                    acc.mdnsName = resolved.serviceName
                  }
                  if (acc.latencyMs == 0) acc.latencyMs = 10
                  sendEvent("onHostFound", acc.toMap())
                }
              } finally {
                latch.countDown()
              }
            }
          })
          latch.await(950, TimeUnit.MILLISECONDS)
        } catch (_: Exception) {
        }
      }
    }.apply {
      isDaemon = true
      start()
    }

    for (serviceType in MDNS_SERVICE_TYPES) {
      val listener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(regType: String) {}
        override fun onServiceLost(service: NsdServiceInfo) {}
        override fun onDiscoveryStopped(serviceType: String) {}
        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}

        override fun onServiceFound(serviceInfo: NsdServiceInfo) {
          if (!stopFlag.get()) {
            resolveQueue.offer(Pair(serviceType, serviceInfo))
          }
        }
      }

      try {
        nsdManager.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, listener)
        active.add(Pair(nsdManager, listener))
      } catch (_: Exception) {
      }
    }

    return Pair(active, worker)
  }

  /**
   * Non-blocking NIO Selector batch TCP scanner: probes 16 IPs x 25 ports concurrently
   * with a full 550ms timeout per batch (wakes sleeping 2.4GHz IoT devices reliably in ~8.5s total).
   */
  private fun runNioTcpBatch(
    ips: List<String>,
    ports: IntArray,
    timeoutMs: Long,
    hosts: ConcurrentHashMap<String, HostAccumulator>
  ) {
    var selector: Selector? = null
    val channels = ArrayList<SocketChannel>(ips.size * ports.size)
    val startMs = System.currentTimeMillis()

    try {
      selector = Selector.open()
      for (ip in ips) {
        for (port in ports) {
          try {
            val ch = SocketChannel.open()
            ch.configureBlocking(false)
            val connectedNow = ch.connect(InetSocketAddress(ip, port))
            channels.add(ch)
            if (connectedNow) {
              val acc = hosts.getOrPut(ip) { HostAccumulator(ip) }
              acc.openPorts.add(port)
              if (acc.latencyMs == 0) acc.latencyMs = 5
              try { ch.close() } catch (_: Exception) {}
            } else {
              ch.register(selector, SelectionKey.OP_CONNECT, Pair(ip, port))
            }
          } catch (_: Exception) {
          }
        }
      }

      val deadline = startMs + timeoutMs
      while (System.currentTimeMillis() < deadline && selector.keys().isNotEmpty()) {
        val wait = (deadline - System.currentTimeMillis()).coerceAtLeast(25L)
        val ready = selector.select(wait)
        if (ready == 0) continue

        val iter = selector.selectedKeys().iterator()
        while (iter.hasNext()) {
          val key = iter.next()
          iter.remove()
          val ch = key.channel() as? SocketChannel ?: continue
          val meta = key.attachment() as? Pair<*, *> ?: continue
          val ip = meta.first as String
          val port = meta.second as Int
          try {
            if (ch.finishConnect()) {
              val lat = (System.currentTimeMillis() - startMs).toInt().coerceAtLeast(1)
              val acc = hosts.getOrPut(ip) { HostAccumulator(ip) }
              acc.openPorts.add(port)
              if (acc.latencyMs == 0 || lat < acc.latencyMs) {
                acc.latencyMs = lat
              }
            }
          } catch (_: Exception) {
          } finally {
            key.cancel()
            try { ch.close() } catch (_: Exception) {}
          }
        }
      }
    } catch (_: Exception) {
    } finally {
      for (ch in channels) {
        try { ch.close() } catch (_: Exception) {}
      }
      try { selector?.close() } catch (_: Exception) {}
    }

    for (ip in ips) {
      val acc = hosts[ip]
      if (acc != null) {
        sendEvent("onHostFound", acc.toMap())
      }
    }
  }

  /**
   * Uses Android's native /system/bin/ping binary (CAP_NET_RAW) + isReachable fallback
   * so devices with ZERO open TCP/UDP ports (appliances, phones, Echo, sleeping plugs) are detected.
   */
  private fun pingHostNative(ip: String): Int {
    val t0 = System.currentTimeMillis()
    try {
      val proc = ProcessBuilder("/system/bin/ping", "-c", "1", "-W", "1", ip)
        .redirectErrorStream(true)
        .start()
      val finished = proc.waitFor(1150, TimeUnit.MILLISECONDS)
      if (finished && proc.exitValue() == 0) {
        return (System.currentTimeMillis() - t0).toInt().coerceAtLeast(1)
      }
      if (!finished) {
        proc.destroyForcibly()
      }
    } catch (_: Exception) {
    }

    try {
      val t1 = System.currentTimeMillis()
      if (InetAddress.getByName(ip).isReachable(450)) {
        return (System.currentTimeMillis() - t1).toInt().coerceAtLeast(1)
      }
    } catch (_: Exception) {
    }
    return -1
  }

  private fun deepProbeSingleIp(ip: String, customPort: Int): Map<String, Any>? {
    val portsToTest = LinkedHashSet<Int>()
    if (customPort in 1..65535) {
      portsToTest.add(customPort)
    }
    for (p in SINGLE_IP_PORTS) {
      portsToTest.add(p)
    }

    val hosts = ConcurrentHashMap<String, HostAccumulator>()
    runNioTcpBatch(listOf(ip), portsToTest.toIntArray(), 950L, hosts)
    val pingLat = pingHostNative(ip)

    // Also test WiZ :38899 & Gree AC :7000 unicast on single IP probe
    runUdpSmartHomeDiscovery(
      hosts,
      ip.substringBeforeLast('.', "192.168.1"),
      "0.0.0.0",
      700L
    )

    val acc = hosts[ip] ?: if (pingLat > 0) HostAccumulator(ip) else return null
    if (pingLat > 0 && (acc.latencyMs == 0 || pingLat < acc.latencyMs)) {
      acc.latencyMs = pingLat
    }

    try {
      val canonical = InetAddress.getByName(ip).canonicalHostName
      if (!canonical.isNullOrBlank() && canonical != ip) {
        acc.hostname = canonical
      }
    } catch (_: Exception) {
    }

    val arpMap = readArpMacMap()
    if (acc.mac.isEmpty()) {
      acc.mac = arpMap[ip] ?: ""
    }
    return acc.toMap()
  }

  private fun autoBindGreeAc(ip: String, knownMac: String = ""): GreeSession? {
    val cached = greeSessions[ip]
    if (cached != null && cached.key.isNotEmpty()) return cached

    var sock: DatagramSocket? = null
    return try {
      sock = DatagramSocket()
      sock.soTimeout = 1400
      val addr = InetAddress.getByName(ip)

      var acMac = knownMac.replace(":", "").lowercase()
      if (acMac.isEmpty()) {
        val scanBytes = """{"t":"scan"}""".toByteArray(Charsets.UTF_8)
        sock.send(DatagramPacket(scanBytes, scanBytes.size, addr, 7000))
        val buf = ByteArray(2048)
        val recv = DatagramPacket(buf, buf.size)
        sock.receive(recv)
        val outer = JSONObject(String(recv.data, 0, recv.length, Charsets.UTF_8))
        val dec = aesEcbDecryptB64(outer.optString("pack"), GREE_GENERIC_KEY)
        val devObj = JSONObject(dec)
        acMac = devObj.optString("mac").ifEmpty { devObj.optString("cid") }
      }
      if (acMac.isEmpty()) return null

      val bindInner = JSONObject().apply {
        put("mac", acMac)
        put("t", "bind")
        put("uid", 0)
      }.toString()
      val bindOuter = JSONObject().apply {
        put("cid", "app")
        put("i", 1)
        put("t", "pack")
        put("uid", 0)
        put("tcid", acMac)
        put("pack", aesEcbEncryptB64(bindInner, GREE_GENERIC_KEY))
      }.toString().toByteArray(Charsets.UTF_8)

      sock.send(DatagramPacket(bindOuter, bindOuter.size, addr, 7000))
      val rBuf = ByteArray(2048)
      val rPkt = DatagramPacket(rBuf, rBuf.size)
      sock.receive(rPkt)
      val rOuter = JSONObject(String(rPkt.data, 0, rPkt.length, Charsets.UTF_8))
      val rDec = JSONObject(aesEcbDecryptB64(rOuter.optString("pack"), GREE_GENERIC_KEY))
      val devKey = rDec.optString("key")
      if (devKey.isNotEmpty()) {
        val session = GreeSession(acMac, devKey)
        greeSessions[ip] = session
        session
      } else {
        null
      }
    } catch (_: Exception) {
      null
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun executeGreeAcCommand(
    rawIp: String,
    colsJsonArray: String,
    datJsonArray: String
  ): Map<String, Any> {
    val ip = rawIp.trim()
    val session = autoBindGreeAc(ip)
      ?: return mapOf(
        "ok" to false,
        "message" to "El aire acondicionado ($ip) no respondió en UDP :7000."
      )

    var sock: DatagramSocket? = null
    return try {
      val inner = JSONObject().apply {
        put("opt", JSONArray(colsJsonArray))
        put("p", JSONArray(datJsonArray))
        put("t", "cmd")
      }.toString()

      val outer = JSONObject().apply {
        put("cid", "app")
        put("i", 0)
        put("t", "pack")
        put("uid", 0)
        put("tcid", session.mac)
        put("pack", aesEcbEncryptB64(inner, session.key))
      }.toString().toByteArray(Charsets.UTF_8)

      sock = DatagramSocket()
      sock.soTimeout = 1800
      sock.send(DatagramPacket(outer, outer.size, InetAddress.getByName(ip), 7000))

      val buf = ByteArray(2048)
      val recv = DatagramPacket(buf, buf.size)
      sock.receive(recv)
      val rOuter = JSONObject(String(recv.data, 0, recv.length, Charsets.UTF_8))
      val dec = aesEcbDecryptB64(rOuter.optString("pack"), session.key)

      mapOf(
        "ok" to true,
        "response" to dec,
        "message" to "Orden ejecutada en Aire Acondicionado ($ip)"
      )
    } catch (e: Exception) {
      // Clear cached session in case AC rebooted and rotated key
      greeSessions.remove(ip)
      mapOf(
        "ok" to false,
        "message" to "Aire acondicionado ($ip) no confirmó comando: ${e.message ?: "timeout"}"
      )
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun executeWizCommand(rawIp: String, payloadJson: String): Map<String, Any> {
    val ip = rawIp.trim()
    var sock: DatagramSocket? = null
    return try {
      sock = DatagramSocket()
      sock.soTimeout = 1400
      val bytes = payloadJson.toByteArray(Charsets.UTF_8)
      sock.send(DatagramPacket(bytes, bytes.size, InetAddress.getByName(ip), 38899))
      val buf = ByteArray(1024)
      val recv = DatagramPacket(buf, buf.size)
      sock.receive(recv)
      val resp = String(recv.data, 0, recv.length, Charsets.UTF_8)
      mapOf("ok" to true, "response" to resp, "message" to "Comando WiZ ejecutado en $ip")
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Foco/Enchufe WiZ ($ip) no respondió: ${e.message ?: "timeout"}")
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun executeYeelightCommand(
    rawIp: String,
    method: String,
    paramsJsonArray: String
  ): Map<String, Any> {
    val ip = rawIp.trim()
    var sock: Socket? = null
    return try {
      sock = Socket()
      sock.connect(InetSocketAddress(ip, 55443), 1800)
      sock.soTimeout = 1800
      val cmd = JSONObject().apply {
        put("id", 1)
        put("method", method)
        put("params", JSONArray(paramsJsonArray))
      }.toString() + "\r\n"
      val out = sock.getOutputStream()
      out.write(cmd.toByteArray(Charsets.UTF_8))
      out.flush()
      val line = BufferedReader(InputStreamReader(sock.getInputStream())).readLine() ?: ""
      mapOf("ok" to true, "response" to line, "message" to "Luz Xiaomi/Yeelight controlada")
    } catch (e: Exception) {
      mapOf(
        "ok" to false,
        "message" to "Yeelight ($ip:55443) no respondió. Activa 'Control LAN' una vez en la app Yeelight."
      )
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun executeSonySimpleIpCommand(rawIp: String, commandLine: String): Map<String, Any> {
    val ip = rawIp.trim()
    var sock: Socket? = null
    return try {
      sock = Socket()
      sock.connect(InetSocketAddress(ip, 20060), 1500)
      sock.soTimeout = 1500
      val payload = (commandLine.trim() + "\n").toByteArray(Charsets.UTF_8)
      val out = sock.getOutputStream()
      out.write(payload)
      out.flush()
      mapOf("ok" to true, "message" to "Comando Sony Simple IP enviado")
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Sony TCP :20060 no disponible (${e.message})")
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun executeGoveeCommand(rawIp: String, payloadJson: String): Map<String, Any> {
    val ip = rawIp.trim()
    var sock: DatagramSocket? = null
    return try {
      sock = DatagramSocket()
      val bytes = payloadJson.toByteArray(Charsets.UTF_8)
      sock.send(DatagramPacket(bytes, bytes.size, InetAddress.getByName(ip), 4003))
      mapOf("ok" to true, "message" to "Comando enviado a luz Govee ($ip)")
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error enviando UDP a Govee: ${e.message}")
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun executeLifxCommand(rawIp: String, turnOn: Boolean, brightnessPct: Int): Map<String, Any> {
    val ip = rawIp.trim()
    var sock: DatagramSocket? = null
    return try {
      sock = DatagramSocket()
      val addr = InetAddress.getByName(ip)
      // LIFX SetPower (Message 117 / 0x75): 36-byte header + 6-byte payload (level uint16 + duration uint32)
      val pkt = ByteBuffer.allocate(42).order(ByteOrder.LITTLE_ENDIAN)
      pkt.putShort(42) // size
      pkt.putShort(0x1400.toShort()) // origin=0, tagged=0, addressable=1, protocol=1024
      pkt.putInt(0x43565A01) // source
      pkt.put(ByteArray(16)) // target + reserved
      pkt.putShort(0) // flags/seq
      pkt.putLong(0) // reserved
      pkt.putShort(117) // LightSetPower (117)
      pkt.putShort(0)
      pkt.putShort(if (turnOn) 65535.toShort() else 0.toShort())
      pkt.putInt(250) // 250ms smooth transition
      val arr = pkt.array()
      sock.send(DatagramPacket(arr, arr.size, addr, 56700))

      if (turnOn && brightnessPct in 1..100) {
        val cPkt = ByteBuffer.allocate(49).order(ByteOrder.LITTLE_ENDIAN)
        cPkt.putShort(49)
        cPkt.putShort(0x1400.toShort())
        cPkt.putInt(0x43565A01)
        cPkt.put(ByteArray(16))
        cPkt.putShort(0)
        cPkt.putLong(0)
        cPkt.putShort(102) // LightSetColor
        cPkt.putShort(0)
        cPkt.put(0) // reserved
        cPkt.putShort(0) // hue
        cPkt.putShort(0) // sat
        cPkt.putShort(((brightnessPct * 65535) / 100).toShort())
        cPkt.putShort(3500) // kelvin
        cPkt.putInt(250)
        val cArr = cPkt.array()
        sock.send(DatagramPacket(cArr, cArr.size, addr, 56700))
      }

      mapOf("ok" to true, "message" to "Luz LIFX ${if (turnOn) "encendida" else "apagada"}")
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error enviando comando a LIFX: ${e.message}")
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun executeWakeOnLan(rawMac: String, broadcastIp: String): Map<String, Any> {
    val hex = rawMac.replace(Regex("[^0-9A-Fa-f]"), "")
    if (hex.length != 12) {
      return mapOf(
        "ok" to false,
        "message" to "Dirección MAC no disponible para encender por red ($rawMac)."
      )
    }

    val macBytes = ByteArray(6)
    for (i in 0 until 6) {
      macBytes[i] = hex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
    }

    val magic = ByteArray(102)
    for (i in 0 until 6) magic[i] = 0xFF.toByte()
    for (rep in 0 until 16) {
      System.arraycopy(macBytes, 0, magic, 6 + rep * 6, 6)
    }

    var socket: DatagramSocket? = null
    return try {
      socket = DatagramSocket()
      socket.broadcast = true
      val targets = linkedSetOf("255.255.255.255")
      if (broadcastIp.isNotBlank()) targets.add(broadcastIp.trim())

      for (target in targets) {
        try {
          val addr = InetAddress.getByName(target)
          socket.send(DatagramPacket(magic, magic.size, addr, 9))
          socket.send(DatagramPacket(magic, magic.size, addr, 7))
        } catch (_: Exception) {
        }
      }
      mapOf(
        "ok" to true,
        "message" to "Señal de encendido enviada por Wi‑Fi (Wake-on-LAN)"
      )
    } catch (e: Exception) {
      mapOf(
        "ok" to false,
        "message" to "Error al enviar Wake-on-LAN: ${e.message ?: "fallo UDP"}"
      )
    } finally {
      try {
        socket?.close()
      } catch (_: Exception) {
      }
    }
  }

  private fun executeKasaCommand(ip: String, payloadJson: String): Map<String, Any> {
    var sock: Socket? = null
    return try {
      sock = Socket()
      sock.connect(InetSocketAddress(ip.trim(), 9999), 1800)
      sock.soTimeout = 2200

      val encoded = kasaXorEncodeWithHeader(payloadJson)
      val out = sock.getOutputStream()
      out.write(encoded)
      out.flush()

      val din = DataInputStream(sock.getInputStream())
      val respLen = din.readInt()
      if (respLen <= 0 || respLen > 65536) {
        return mapOf("ok" to false, "message" to "Respuesta inesperada de TP-Link ($respLen bytes)")
      }
      val encResp = ByteArray(respLen)
      din.readFully(encResp)

      val jsonStr = kasaXorDecodeRaw(encResp, 0, respLen)
      mapOf(
        "ok" to true,
        "response" to jsonStr,
        "message" to "Comando TP-Link ejecutado en $ip"
      )
    } catch (e: Exception) {
      // Fallback UDP :9999 for Kasa bulbs/plugs that prefer UDP
      var udp: DatagramSocket? = null
      try {
        udp = DatagramSocket()
        udp.soTimeout = 1400
        val raw = kasaXorEncodeRaw(payloadJson)
        udp.send(DatagramPacket(raw, raw.size, InetAddress.getByName(ip.trim()), 9999))
        val buf = ByteArray(2048)
        val pkt = DatagramPacket(buf, buf.size)
        udp.receive(pkt)
        val jsonStr = kasaXorDecodeRaw(pkt.data, 0, pkt.length)
        mapOf("ok" to true, "response" to jsonStr, "message" to "Comando TP-Link UDP ejecutado")
      } catch (_: Exception) {
        mapOf(
          "ok" to false,
          "message" to "TP-Link ($ip:9999) no respondió: ${e.message ?: "timeout"}"
        )
      } finally {
        try { udp?.close() } catch (_: Exception) {}
      }
    } finally {
      try {
        sock?.close()
      } catch (_: Exception) {
      }
    }
  }

  private fun executeSamsungTvCommand(
    rawIp: String,
    keyCmd: String,
    savedToken: String,
    allowRetryWithoutToken: Boolean = true
  ): Map<String, Any> {
    val ip = rawIp.trim()
    val appNameB64 = Base64.encodeToString("CasaVoz Wi-Fi".toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
    val tokenParam = if (savedToken.isNotBlank()) "&token=${savedToken.trim()}" else ""
    val path = "/api/v2/channels/samsung.remote.control?name=$appNameB64$tokenParam"

    var ws: LanWsClient? = null
    return try {
      ws = try {
        connectLanWebSocket(ip, 8002, path, useTls = true, connectTimeoutMs = 2200)
      } catch (_: Exception) {
        connectLanWebSocket(ip, 8001, path, useTls = false, connectTimeoutMs = 2000)
      }

      val waitMs = if (savedToken.isBlank()) 15000 else 4500
      val deadline = System.currentTimeMillis() + waitMs
      var connected = false
      var resolvedToken = savedToken.trim()

      while (System.currentTimeMillis() < deadline) {
        val rem = (deadline - System.currentTimeMillis()).toInt().coerceAtLeast(300)
        val msg = ws.readText(rem) ?: break
        val obj = try {
          JSONObject(msg)
        } catch (_: Exception) {
          null
        } ?: continue

        val event = obj.optString("event")
        if (event == "ms.channel.connect") {
          connected = true
          val newTok = obj.optJSONObject("data")?.optString("token") ?: ""
          if (newTok.isNotBlank()) {
            resolvedToken = newTok
          }
          break
        } else if (event == "ms.channel.unauthorized" || event == "ms.channel.timeOut") {
          ws.close()
          if (savedToken.isNotBlank() && allowRetryWithoutToken) {
            return executeSamsungTvCommand(ip, keyCmd, "", allowRetryWithoutToken = false)
          }
          return mapOf(
            "ok" to false,
            "message" to "En tu TV Samsung apareció '¿Permitir CasaVoz?': presiona 'Permitir' una sola vez con tu control."
          )
        }
      }

      if (!connected) {
        return mapOf(
          "ok" to false,
          "message" to "Presiona 'Permitir' en la pantalla de tu TV Samsung (solo la primera vez)."
        )
      }

      if (keyCmd.isNotBlank() && keyCmd != "PAIR_ONLY") {
        val payload = JSONObject().apply {
          put("method", "ms.remote.control")
          put("params", JSONObject().apply {
            put("Cmd", "Click")
            put("DataOfCmd", keyCmd)
            put("Option", "false")
            put("TypeOfRemote", "SendRemoteKey")
          })
        }
        ws.sendText(payload.toString())
        Thread.sleep(180)
      }

      mapOf(
        "ok" to true,
        "token" to resolvedToken,
        "message" to "Comando enviado a TV Samsung"
      )
    } catch (e: Exception) {
      mapOf(
        "ok" to false,
        "message" to "TV Samsung ($ip) en espera o apagada."
      )
    } finally {
      ws?.close()
    }
  }

  private fun buildLgRegisterPacket(clientKey: String): String {
    val permissions = JSONArray(
      listOf(
        "LAUNCH",
        "LAUNCH_WEBAPP",
        "CONTROL_AUDIO",
        "CONTROL_DISPLAY",
        "CONTROL_INPUT_JOYSTICK",
        "CONTROL_INPUT_MEDIA_PLAYBACK",
        "CONTROL_INPUT_TV",
        "CONTROL_POWER",
        "READ_CURRENT_CHANNEL",
        "READ_INSTALLED_APPS",
        "READ_POWER_STATE",
        "READ_RUNNING_APPS",
        "CONTROL_MOUSE_AND_KEYBOARD",
        "WRITE_NOTIFICATION_TOAST"
      )
    )
    val manifest = JSONObject().apply {
      put("manifestVersion", 1)
      put("appVersion", "1.3")
      put("permissions", permissions)
    }
    val payload = JSONObject().apply {
      put("forcePairing", false)
      put("pairingType", "PROMPT")
      put("manifest", manifest)
      if (clientKey.isNotBlank()) {
        put("client-key", clientKey.trim())
      }
    }
    return JSONObject().apply {
      put("id", "reg_1")
      put("type", "register")
      put("payload", payload)
    }.toString()
  }

  private fun executeLgWebOsCommand(
    rawIp: String,
    uri: String,
    payloadJson: String,
    clientKey: String
  ): Map<String, Any> {
    val ip = rawIp.trim()
    var ws: LanWsClient? = null
    return try {
      ws = try {
        connectLanWebSocket(ip, 3000, "/", useTls = false, connectTimeoutMs = 2000)
      } catch (_: Exception) {
        connectLanWebSocket(ip, 3001, "/", useTls = true, connectTimeoutMs = 2400)
      }

      ws.sendText(buildLgRegisterPacket(clientKey))

      val waitMs = if (clientKey.isBlank()) 15000 else 5000
      val deadline = System.currentTimeMillis() + waitMs
      var registered = false
      var resolvedKey = clientKey.trim()

      while (System.currentTimeMillis() < deadline) {
        val rem = (deadline - System.currentTimeMillis()).toInt().coerceAtLeast(300)
        val msg = ws.readText(rem) ?: break
        val obj = try {
          JSONObject(msg)
        } catch (_: Exception) {
          null
        } ?: continue

        val type = obj.optString("type")
        if (type == "registered") {
          registered = true
          val k = obj.optJSONObject("payload")?.optString("client-key") ?: ""
          if (k.isNotBlank()) resolvedKey = k
          break
        } else if (type == "error") {
          return mapOf(
            "ok" to false,
            "message" to "Presiona 'Aceptar' en el aviso de tu TV LG (solo la primera vez)."
          )
        }
      }

      if (!registered) {
        return mapOf(
          "ok" to false,
          "message" to "Mira tu TV LG y presiona 'Aceptar' con el control remoto (solo la primera vez)."
        )
      }

      var cmdResponse = ""
      if (uri.isNotBlank() && uri != "PAIR_ONLY") {
        val reqObj = JSONObject().apply {
          put("id", "cmd_1")
          put("type", "request")
          put("uri", uri)
          if (payloadJson.isNotBlank()) {
            try {
              put("payload", JSONObject(payloadJson))
            } catch (_: Exception) {
            }
          }
        }
        ws.sendText(reqObj.toString())
        val respMsg = ws.readText(1600)
        if (respMsg != null) cmdResponse = respMsg
      }

      mapOf(
        "ok" to true,
        "token" to resolvedKey,
        "response" to cmdResponse,
        "message" to "Comando enviado a TV LG"
      )
    } catch (e: Exception) {
      mapOf(
        "ok" to false,
        "message" to "TV LG ($ip) en espera o apagada."
      )
    } finally {
      ws?.close()
    }
  }

  private fun md5Hex(input: ByteArray): String {
    val digest = MessageDigest.getInstance("MD5").digest(input)
    return digest.joinToString("") { "%02x".format(it) }
  }

  private fun executeTuyaLocalCommand(
    rawIp: String,
    deviceId: String,
    localKey: String,
    dpsJson: String,
    version: String
  ): Map<String, Any> {
    val ip = rawIp.trim()
    val cleanId = deviceId.trim()
    val cleanKey = localKey.trim()
    if (cleanId.isEmpty() || cleanKey.length != 16) {
      return mapOf(
        "ok" to false,
        "message" to "Sin clave local Tuya"
      )
    }

    val isQuery = dpsJson.isBlank()
    val cmdInt = if (isQuery) 0x0A else 0x07
    val ts = (System.currentTimeMillis() / 1000).toString()

    val innerJson = if (isQuery) {
      JSONObject().apply {
        put("gwId", cleanId)
        put("devId", cleanId)
        put("uid", cleanId)
        put("t", ts)
      }.toString()
    } else {
      JSONObject().apply {
        put("devId", cleanId)
        put("uid", cleanId)
        put("t", ts)
        put("dps", JSONObject(dpsJson))
      }.toString()
    }

    var sock: Socket? = null
    return try {
      val keySpec = SecretKeySpec(cleanKey.toByteArray(Charsets.UTF_8), "AES")
      val cipher = Cipher.getInstance("AES/ECB/PKCS5Padding")
      cipher.init(Cipher.ENCRYPT_MODE, keySpec)
      val encrypted = cipher.doFinal(innerJson.toByteArray(Charsets.UTF_8))

      val payloadBytes: ByteArray = if (version == "3.1" && !isQuery) {
        val b64 = Base64.encodeToString(encrypted, Base64.NO_WRAP)
        val sigFull = md5Hex("data=$b64||lpv=3.1||$cleanKey".toByteArray(Charsets.UTF_8))
        val sigMid = sigFull.substring(8, 24)
        ("3.1$sigMid$b64").toByteArray(Charsets.UTF_8)
      } else if (!isQuery) {
        val out = ByteArrayOutputStream()
        out.write("3.3".toByteArray(Charsets.UTF_8))
        out.write(ByteArray(12))
        out.write(encrypted)
        out.toByteArray()
      } else {
        encrypted
      }

      val totalBodyLen = payloadBytes.size + 8
      val preCrc = ByteBuffer.allocate(16 + payloadBytes.size)
      preCrc.putInt(0x000055AA)
      preCrc.putInt(1)
      preCrc.putInt(cmdInt)
      preCrc.putInt(totalBodyLen)
      preCrc.put(payloadBytes)

      val crc = CRC32()
      crc.update(preCrc.array())

      val packet = ByteBuffer.allocate(16 + payloadBytes.size + 8)
      packet.put(preCrc.array())
      packet.putInt(crc.value.toInt())
      packet.putInt(0x0000AA55)

      sock = Socket()
      sock.connect(InetSocketAddress(ip, 6668), 2400)
      sock.soTimeout = 2200
      val out = sock.getOutputStream()
      out.write(packet.array())
      out.flush()

      mapOf(
        "ok" to true,
        "response" to "",
        "message" to "Comando enviado a Tuya ($ip)"
      )
    } catch (e: Exception) {
      mapOf(
        "ok" to false,
        "message" to "Error Tuya ($ip:6668): ${e.message ?: "fallo TCP"}"
      )
    } finally {
      try {
        sock?.close()
      } catch (_: Exception) {
      }
    }
  }

  private fun isPackageInstalled(pm: PackageManager, pkg: String): Boolean {
    return try {
      pm.getPackageInfo(pkg, 0)
      true
    } catch (_: Exception) {
      false
    }
  }

  override fun definition() = ModuleDefinition {
    Name("LanScanner")

    Events("onHostFound", "onScanProgress")

    AsyncFunction("getWifiInfoAsync") {
      detectLocalWifi()
    }

    AsyncFunction("probeIpAsync") { ip: String, customPort: Int ->
      deepProbeSingleIp(ip.trim(), customPort)
    }

    AsyncFunction("scanLanAsync") { rawPrefix: String ->
      val ctx = getContext().applicationContext
      val wifiInfo = detectLocalWifi()
      val localIp = (wifiInfo["ip"] as? String) ?: "0.0.0.0"
      val prefix = rawPrefix.trim().trimEnd('.').ifEmpty {
        (wifiInfo["subnetPrefix"] as? String) ?: "192.168.1"
      }

      val wifiManager = ctx.getSystemService(Context.WIFI_SERVICE) as? WifiManager
      val multicastLock = wifiManager?.createMulticastLock("casavoz_wifi_discovery_v3")?.apply {
        setReferenceCounted(false)
        try {
          acquire()
        } catch (_: Exception) {
        }
      }

      val hosts = ConcurrentHashMap<String, HostAccumulator>()
      val stopMdns = AtomicBoolean(false)
      val (mdnsListeners, mdnsWorker) = startSequentialMdnsDiscovery(ctx, hosts, stopMdns)

      val discoveryPool = Executors.newFixedThreadPool(7)
      val pingPool = Executors.newFixedThreadPool(32)

      try {
        // Launch all UDP / Multicast IoT, Smart Bulb & Air Conditioner discovery protocols in parallel!
        discoveryPool.submit { runSsdpAndYeelightDiscovery(hosts, localIp, 3200L) }
        discoveryPool.submit { runUdpSmartHomeDiscovery(hosts, prefix, localIp, 3200L) }
        discoveryPool.submit { runRawMdnsMulticastPing(hosts, localIp, 2600L) }
        discoveryPool.submit { listenPassiveTuyaAndGoveeUdp(hosts, localIp, 6666, 3600L) }
        discoveryPool.submit { listenPassiveTuyaAndGoveeUdp(hosts, localIp, 6667, 3600L) }
        discoveryPool.submit { listenPassiveTuyaAndGoveeUdp(hosts, localIp, 4002, 2600L) }

        val total = 254
        val scanned = AtomicInteger(0)

        // Launch concurrent native ICMP ping across 1..254 to catch zero-TCP-port devices
        val pingFutures = (1..254).map { octet ->
          val ip = "$prefix.$octet"
          pingPool.submit(Callable {
            if (ip == localIp) return@Callable
            val lat = pingHostNative(ip)
            if (lat > 0) {
              val acc = hosts.getOrPut(ip) { HostAccumulator(ip) }
              if (acc.latencyMs == 0 || lat < acc.latencyMs) acc.latencyMs = lat
              sendEvent("onHostFound", acc.toMap())
            }
          })
        }

        // Run non-blocking NIO Selector TCP sweep in batches of 16 IPs x 25 ports (550ms per batch)
        val allIps = (1..254).map { "$prefix.$it" }
        for (batch in allIps.chunked(16)) {
          runNioTcpBatch(batch, SCAN_PORTS, 550L, hosts)
          val done = scanned.addAndGet(batch.size).coerceAtMost(total)
          sendEvent(
            "onScanProgress",
            mapOf(
              "scanned" to done,
              "total" to total,
              "found" to hosts.size
            )
          )
        }

        // Wait briefly for remaining ICMP pings & UDP listeners
        for (f in pingFutures) {
          try { f.get(150, TimeUnit.MILLISECONDS) } catch (_: Exception) {}
        }

        // Second pass on newly found ping-only hosts: re-test ports with 700ms window in case they just woke from DTIM sleep!
        val quietHosts = hosts.values.filter { it.openPorts.isEmpty() && it.protoHint.isEmpty() }.map { it.ip }
        if (quietHosts.isNotEmpty()) {
          for (batch in quietHosts.chunked(16)) {
            runNioTcpBatch(batch, SCAN_PORTS, 700L, hosts)
          }
        }

        // Enrich with reverse DNS & ARP MAC table where available
        val arpMap = readArpMacMap()
        val dnsPool = Executors.newFixedThreadPool(16)
        try {
          val dnsTasks = hosts.values.map { acc ->
            Callable {
              val arpMac = arpMap[acc.ip]
              if (!arpMac.isNullOrBlank() && acc.mac.isEmpty()) {
                acc.mac = arpMac
              }
              if (acc.hostname.isEmpty()) {
                try {
                  val canonical = InetAddress.getByName(acc.ip).canonicalHostName
                  if (!canonical.isNullOrBlank() && canonical != acc.ip) {
                    acc.hostname = canonical
                  }
                } catch (_: Exception) {
                }
              }
            }
          }
          dnsPool.invokeAll(dnsTasks, 2, TimeUnit.SECONDS)
        } finally {
          dnsPool.shutdownNow()
        }
      } finally {
        stopMdns.set(true)
        for ((mgr, listener) in mdnsListeners) {
          try {
            mgr.stopServiceDiscovery(listener)
          } catch (_: Exception) {
          }
        }
        try { mdnsWorker?.interrupt() } catch (_: Exception) {}
        try {
          if (multicastLock?.isHeld == true) {
            multicastLock.release()
          }
        } catch (_: Exception) {
        }
        discoveryPool.shutdownNow()
        pingPool.shutdownNow()
      }

      hosts.values
        .filter { it.ip != localIp }
        .sortedBy { it.ip.substringAfterLast('.').toIntOrNull() ?: 999 }
        .map { it.toMap() }
    }

    AsyncFunction("sendWakeOnLanAsync") { macAddress: String, broadcastIp: String ->
      executeWakeOnLan(macAddress, broadcastIp)
    }

    AsyncFunction("kasaCommandAsync") { ip: String, payloadJson: String ->
      executeKasaCommand(ip, payloadJson)
    }

    AsyncFunction("wizCommandAsync") { ip: String, payloadJson: String ->
      executeWizCommand(ip, payloadJson)
    }

    AsyncFunction("greeAcCommandAsync") { ip: String, colsJsonArray: String, datJsonArray: String ->
      executeGreeAcCommand(ip, colsJsonArray, datJsonArray)
    }

    AsyncFunction("yeelightCommandAsync") { ip: String, method: String, paramsJsonArray: String ->
      executeYeelightCommand(ip, method, paramsJsonArray)
    }

    AsyncFunction("sonySimpleIpCommandAsync") { ip: String, commandLine: String ->
      executeSonySimpleIpCommand(ip, commandLine)
    }

    AsyncFunction("goveeCommandAsync") { ip: String, payloadJson: String ->
      executeGoveeCommand(ip, payloadJson)
    }

    AsyncFunction("lifxCommandAsync") { ip: String, turnOn: Boolean, brightnessPct: Int ->
      executeLifxCommand(ip, turnOn, brightnessPct)
    }

    AsyncFunction("samsungTvCommandAsync") { ip: String, keyCmd: String, savedToken: String ->
      executeSamsungTvCommand(ip, keyCmd, savedToken)
    }

    AsyncFunction("lgWebOsCommandAsync") { ip: String, uri: String, payloadJson: String, clientKey: String ->
      executeLgWebOsCommand(ip, uri, payloadJson, clientKey)
    }

    AsyncFunction("tuyaLocalCommandAsync") { ip: String, deviceId: String, localKey: String, dpsJson: String, version: String ->
      executeTuyaLocalCommand(ip, deviceId, localKey, dpsJson, version)
    }

    AsyncFunction("isGeminiAppInstalledAsync") {
      val ctx = getContext()
      isPackageInstalled(ctx.packageManager, GEMINI_PACKAGE)
    }

    AsyncFunction("openGeminiVoiceOverlayAsync") {
      val ctx = getContext()
      val mainHandler = Handler(Looper.getMainLooper())
      var launchedMethod = ""

      val candidates = listOf(
        Pair("voice_command", Intent(Intent.ACTION_VOICE_COMMAND).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)),
        Pair("assist", Intent(Intent.ACTION_ASSIST).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)),
        Pair(
          "gemini_app",
          ctx.packageManager.getLaunchIntentForPackage(GEMINI_PACKAGE)?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
      )

      for ((name, intent) in candidates) {
        if (intent == null) continue
        val resolved = ctx.packageManager.resolveActivity(intent, 0)
        if (resolved != null) {
          launchedMethod = name
          mainHandler.post {
            try {
              ctx.startActivity(intent)
            } catch (_: Exception) {
            }
          }
          break
        }
      }

      if (launchedMethod.isNotEmpty()) {
        mapOf(
          "launched" to true,
          "method" to launchedMethod,
          "message" to "Abriendo tu asistente Gemini del celular."
        )
      } else {
        mapOf(
          "launched" to false,
          "method" to "none",
          "message" to "No se detectó la app de Gemini instalada en este Android."
        )
      }
    }

    AsyncFunction("sendToGeminiAppAsync") { prompt: String ->
      val ctx = getContext()
      val pm = ctx.packageManager
      val mainHandler = Handler(Looper.getMainLooper())

      try {
        val clipboard = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        clipboard?.setPrimaryClip(ClipData.newPlainText("CasaVoz Wi-Fi", prompt))
      } catch (_: Exception) {
      }

      val geminiShare = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, prompt)
        setPackage(GEMINI_PACKAGE)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }

      if (pm.resolveActivity(geminiShare, 0) != null) {
        mainHandler.post {
          ctx.startActivity(geminiShare)
        }
        return@AsyncFunction mapOf(
          "ok" to true,
          "launched" to true,
          "method" to "gemini_share_intent",
          "message" to "Enviado directamente a tu app oficial de Gemini."
        )
      }

      val launchGemini = pm.getLaunchIntentForPackage(GEMINI_PACKAGE)?.apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      if (launchGemini != null) {
        mainHandler.post {
          ctx.startActivity(launchGemini)
        }
        return@AsyncFunction mapOf(
          "ok" to true,
          "launched" to true,
          "method" to "gemini_launch_clipboard",
          "message" to "App de Gemini abierta (orden copiada al portapapeles)."
        )
      }

      val chooser = Intent.createChooser(
        Intent(Intent.ACTION_SEND).apply {
          type = "text/plain"
          putExtra(Intent.EXTRA_TEXT, prompt)
        },
        "Enviar a Gemini"
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }

      mainHandler.post {
        ctx.startActivity(chooser)
      }
      mapOf(
        "ok" to true,
        "launched" to true,
        "method" to "share_chooser",
        "message" to "Selecciona la app de Gemini en el menú."
      )
    }
  }
}
