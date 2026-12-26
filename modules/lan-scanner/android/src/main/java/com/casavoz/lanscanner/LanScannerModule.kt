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
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.Socket
import java.net.URL
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.SelectionKey
import java.nio.channels.Selector
import java.nio.channels.SocketChannel
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.text.SimpleDateFormat
import java.util.Collections
import java.util.Date
import java.util.Locale
import java.util.UUID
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
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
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
  // Automatically fetched Midea V3 (tokenHex, keyHex) indexed by IP or deviceId
  private val mideaV3Keys = ConcurrentHashMap<String, Pair<String, String>>()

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

      val tuyaUdpKey = MessageDigest.getInstance("MD5").digest("yGAdlopoPVldABfn".toByteArray(Charsets.UTF_8))
      val tuyaV35Req = try {
        if (localIp != "0.0.0.0") {
          val reqJson = JSONObject().put("from", "app").put("ip", localIp).toString().toByteArray(Charsets.UTF_8)
          packTuya6699Frame(tuyaUdpKey, 1, 0x25, reqJson)
        } else null
      } catch (_: Exception) { null }

      for (bcast in targets) {
        try { sock.send(DatagramPacket(wizPilot, wizPilot.size, bcast, 38899)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(greeScan, greeScan.size, bcast, 7000)) } catch (_: Exception) {}
        if (tuyaV35Req != null) {
          try { sock.send(DatagramPacket(tuyaV35Req, tuyaV35Req.size, bcast, 7000)) } catch (_: Exception) {}
        }
        try { sock.send(DatagramPacket(kasaUdp, kasaUdp.size, bcast, 9999)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(miioHello, miioHello.size, bcast, 54321)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(lifxDiscovery, lifxDiscovery.size, bcast, 56700)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(mideaProbe, mideaProbe.size, bcast, 6444)) } catch (_: Exception) {}
        try { sock.send(DatagramPacket(mideaProbe, mideaProbe.size, bcast, 6445)) } catch (_: Exception) {}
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
              if (
                recv.length > 34 &&
                recv.data[0] == 0x00.toByte() &&
                recv.data[1] == 0x00.toByte() &&
                recv.data[2] == 0x66.toByte() &&
                recv.data[3] == 0x99.toByte()
              ) {
                // Tuya v3.5 solicited discovery response!
                acc.protoHint = "tuya"
                acc.openPorts.add(6668)
                val decTxt = decryptTuya6699Discovery(recv.data, recv.length, tuyaUdpKey)
                if (!decTxt.isNullOrBlank()) acc.protoMeta = decTxt
              } else {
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
                        autoBindGreeAc(senderIp, acMac)
                      }
                    }
                  }
                } catch (_: Exception) {
                  if (acc.protoHint.isEmpty()) acc.protoHint = "gree_ac"
                }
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
                val did = ByteBuffer.wrap(recv.data, 8, 4).int.toLong() and 0xFFFFFFFFL
                val tokSlice = recv.data.copyOfRange(16, 32)
                val allFf = tokSlice.all { it == 0xFF.toByte() }
                val allZero = tokSlice.all { it == 0x00.toByte() }
                val meta = JSONObject().put("did", did.toString())
                if (!allFf && !allZero) {
                  meta.put("token", tokSlice.joinToString("") { "%02x".format(it) })
                }
                acc.protoMeta = meta.toString()
              }
            }
            56700 -> {
              if (acc.protoHint.isEmpty()) acc.protoHint = "lifx"
            }
            6444, 6445, 20086 -> {
              acc.protoHint = "midea_ac"
              acc.openPorts.add(6444)
              val idOffset = when {
                recv.length >= 28 && recv.data[0] == 0x5A.toByte() && recv.data[1] == 0x5A.toByte() -> 20
                recv.length >= 36 && recv.data[0] == 0x83.toByte() && recv.data[1] == 0x70.toByte() &&
                  recv.data[8] == 0x5A.toByte() && recv.data[9] == 0x5A.toByte() -> 28
                else -> -1
              }
              if (idOffset >= 0) {
                var mideaId = 0L
                for (i in 0 until 6) {
                  mideaId = mideaId or ((recv.data[idOffset + i].toLong() and 0xFFL) shl (i * 8))
                }
                if (mideaId > 0L) {
                  acc.protoMeta = JSONObject().put("mideaId", mideaId.toString()).toString()
                }
              }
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
   * and 4002 (Govee scan reply). Catches sleeping 2.4GHz Tuya bulbs, plugs, and ACs (v3.1 - v3.5)!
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

            if (
              recv.length > 34 &&
              recv.data[0] == 0x00.toByte() &&
              recv.data[1] == 0x00.toByte() &&
              recv.data[2] == 0x66.toByte() &&
              recv.data[3] == 0x99.toByte()
            ) {
              val decTxt = decryptTuya6699Discovery(recv.data, recv.length, tuyaUdpKey)
              if (!decTxt.isNullOrBlank()) acc.protoMeta = decTxt
            } else if (port == 6666 && recv.length > 28) {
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

  private fun md5Bytes(input: ByteArray): ByteArray =
    MessageDigest.getInstance("MD5").digest(input)

  private fun md5Hex(input: ByteArray): String =
    md5Bytes(input).joinToString("") { "%02x".format(it) }

  private fun sha1Bytes(input: ByteArray): ByteArray =
    MessageDigest.getInstance("SHA-1").digest(input)

  private fun sha256Bytes(input: ByteArray): ByteArray =
    MessageDigest.getInstance("SHA-256").digest(input)

  private fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key, "HmacSHA256"))
    return mac.doFinal(data)
  }

  private fun hexToBytes(hex: String): ByteArray {
    val clean = hex.trim().replace(Regex("[^0-9A-Fa-f]"), "")
    val out = ByteArray(clean.length / 2)
    for (i in out.indices) {
      out[i] = clean.substring(i * 2, i * 2 + 2).toInt(16).toByte()
    }
    return out
  }

  private fun bytesToHexUpper(bytes: ByteArray): String =
    bytes.joinToString("") { "%02X".format(it) }

  private fun packTuya6699Frame(key: ByteArray, seq: Int, cmd: Int, plain: ByteArray): ByteArray {
    val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
    val bodyLen = 12 + plain.size + 16
    val header = ByteBuffer.allocate(18).apply {
      putInt(0x00006699)
      putShort(0)
      putInt(seq)
      putInt(cmd)
      putInt(bodyLen)
    }.array()

    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
    cipher.updateAAD(header.copyOfRange(4, 18))
    val encAndTag = cipher.doFinal(plain)

    return ByteBuffer.allocate(18 + 12 + encAndTag.size + 4).apply {
      put(header)
      put(iv)
      put(encAndTag)
      putInt(0x00009966.toInt())
    }.array()
  }

  private fun decryptTuya6699Discovery(buf: ByteArray, length: Int, key: ByteArray): String? {
    return try {
      if (length < 38) return null
      val aad = buf.copyOfRange(4, 18)
      val iv = buf.copyOfRange(18, 30)
      val cipherAndTag = buf.copyOfRange(30, length - 4)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
      cipher.updateAAD(aad)
      val plain = cipher.doFinal(cipherAndTag)
      val str = String(plain, Charsets.UTF_8)
      val braceIdx = str.indexOf('{')
      if (braceIdx >= 0) str.substring(braceIdx) else null
    } catch (_: Exception) {
      null
    }
  }

  private fun readTuya55AAFrame(din: DataInputStream): Pair<Int, ByteArray>? {
    val prefix = din.readInt()
    if (prefix != 0x000055AA) return null
    din.readInt() // seq
    val cmd = din.readInt()
    val len = din.readInt()
    if (len < 8 || len > 65536) return null
    val rest = ByteArray(len)
    din.readFully(rest)
    return Pair(cmd, rest)
  }

  private fun readTuya6699Frame(din: DataInputStream, key: ByteArray): Pair<Int, ByteArray>? {
    val prefix = din.readInt()
    if (prefix != 0x00006699) return null
    val reserved = din.readShort()
    val seq = din.readInt()
    val cmd = din.readInt()
    val len = din.readInt()
    if (len < 28 || len > 65536) return null
    val body = ByteArray(len)
    din.readFully(body)
    din.readInt() // 0x00009966 footer

    val aad = ByteBuffer.allocate(14).apply {
      putShort(reserved)
      putInt(seq)
      putInt(cmd)
      putInt(len)
    }.array()
    val iv = body.copyOfRange(0, 12)
    val cipherAndTag = body.copyOfRange(12, len)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
    cipher.updateAAD(aad)
    return Pair(cmd, cipher.doFinal(cipherAndTag))
  }

  private fun buildTuya55AAHmacPacket(
    hmacKey: ByteArray,
    seq: Int,
    cmd: Int,
    payload: ByteArray
  ): ByteArray {
    val lengthField = payload.size + 36
    val preMac = ByteBuffer.allocate(16 + payload.size).apply {
      putInt(0x000055AA)
      putInt(seq)
      putInt(cmd)
      putInt(lengthField)
      put(payload)
    }.array()
    val mac = hmacSha256(hmacKey, preMac)
    return ByteBuffer.allocate(preMac.size + 36).apply {
      put(preMac)
      put(mac)
      putInt(0x0000AA55.toInt())
    }.array()
  }

  private fun tryTuyaSingleVersion(
    ip: String,
    cleanId: String,
    keyBytes: ByteArray,
    cleanKeyStr: String,
    dpsJson: String,
    ver: String
  ): Map<String, Any> {
    var sock: Socket? = null
    return try {
      sock = Socket()
      sock.connect(InetSocketAddress(ip, 6668), 2200)
      sock.soTimeout = 2200
      val out = sock.getOutputStream()
      val din = DataInputStream(sock.getInputStream())
      val epochSec = System.currentTimeMillis() / 1000

      if (ver == "3.4") {
        val ecbEnc = Cipher.getInstance("AES/ECB/PKCS5Padding").apply {
          init(Cipher.ENCRYPT_MODE, SecretKeySpec(keyBytes, "AES"))
        }
        val ecbDec = Cipher.getInstance("AES/ECB/PKCS5Padding").apply {
          init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, "AES"))
        }
        val clientNonce = ByteArray(16).also { SecureRandom().nextBytes(it) }
        out.write(buildTuya55AAHmacPacket(keyBytes, 1, 0x03, ecbEnc.doFinal(clientNonce)))
        out.flush()

        val resp = readTuya55AAFrame(din)
          ?: return mapOf("ok" to false, "message" to "Sin respuesta handshake Tuya 3.4")
        val frameBody = resp.second
        if (frameBody.size < 4 + 48 + 36) {
          return mapOf("ok" to false, "message" to "Clave Local Tuya o versión 3.4 rechazada")
        }
        val encResp = frameBody.copyOfRange(4, frameBody.size - 36)
        val decResp = ecbDec.doFinal(encResp)
        val devNonce = decResp.copyOfRange(0, 16)
        val expectedHmac = hmacSha256(keyBytes, clientNonce)
        if (!decResp.copyOfRange(16, 48).contentEquals(expectedHmac)) {
          return mapOf("ok" to false, "message" to "Local Key incorrecta en Tuya 3.4")
        }

        val finishCipher = ecbEnc.doFinal(hmacSha256(keyBytes, devNonce))
        out.write(buildTuya55AAHmacPacket(keyBytes, 2, 0x05, finishCipher))
        out.flush()

        val xored = ByteArray(16) { i -> (clientNonce[i].toInt() xor devNonce[i].toInt()).toByte() }
        val rawEcb = Cipher.getInstance("AES/ECB/NoPadding").apply {
          init(Cipher.ENCRYPT_MODE, SecretKeySpec(keyBytes, "AES"))
        }
        val sessionKey = rawEcb.doFinal(xored)

        val ctrlJson = JSONObject().apply {
          put("protocol", 5)
          put("t", epochSec)
          put("data", JSONObject().put("dps", JSONObject(dpsJson)))
        }.toString().toByteArray(Charsets.UTF_8)

        val plainBlock = ByteArrayOutputStream().apply {
          write("3.4".toByteArray(Charsets.UTF_8))
          write(ByteArray(12))
          write(ctrlJson)
        }.toByteArray()

        val sessCipher = Cipher.getInstance("AES/ECB/PKCS5Padding").apply {
          init(Cipher.ENCRYPT_MODE, SecretKeySpec(sessionKey, "AES"))
        }
        out.write(buildTuya55AAHmacPacket(sessionKey, 3, 0x0D, sessCipher.doFinal(plainBlock)))
        out.flush()
        try { readTuya55AAFrame(din) } catch (_: Exception) {}
        return mapOf("ok" to true, "token" to "3.4", "message" to "Tuya 3.4 controlado en $ip")
      }

      if (ver == "3.5") {
        val clientNonce = ByteArray(16).also { SecureRandom().nextBytes(it) }
        out.write(packTuya6699Frame(keyBytes, 1, 0x03, clientNonce))
        out.flush()

        val resp = readTuya6699Frame(din, keyBytes)
          ?: return mapOf("ok" to false, "message" to "Sin respuesta handshake Tuya 3.5")
        val rawPlain = resp.second
        val payload = if (rawPlain.size >= 52) rawPlain.copyOfRange(4, 52) else rawPlain
        if (payload.size < 48) {
          return mapOf("ok" to false, "message" to "Respuesta inválida Tuya 3.5")
        }
        val devNonce = payload.copyOfRange(0, 16)
        if (!payload.copyOfRange(16, 48).contentEquals(hmacSha256(keyBytes, clientNonce))) {
          return mapOf("ok" to false, "message" to "Local Key incorrecta en Tuya 3.5")
        }

        out.write(packTuya6699Frame(keyBytes, 2, 0x05, hmacSha256(keyBytes, devNonce)))
        out.flush()

        val xored = ByteArray(16) { i -> (clientNonce[i].toInt() xor devNonce[i].toInt()).toByte() }
        val gcmDerive = Cipher.getInstance("AES/GCM/NoPadding").apply {
          init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(keyBytes, "AES"),
            GCMParameterSpec(128, clientNonce.copyOfRange(0, 12))
          )
        }
        val sessionKey = gcmDerive.doFinal(xored).copyOfRange(0, 16)

        val ctrlJson = JSONObject().apply {
          put("protocol", 5)
          put("t", epochSec)
          put("data", JSONObject().put("dps", JSONObject(dpsJson)))
        }.toString().toByteArray(Charsets.UTF_8)

        val plainBlock = ByteArrayOutputStream().apply {
          write("3.5".toByteArray(Charsets.UTF_8))
          write(ByteArray(12))
          write(ctrlJson)
        }.toByteArray()

        out.write(packTuya6699Frame(sessionKey, 3, 0x0D, plainBlock))
        out.flush()
        try { readTuya6699Frame(din, sessionKey) } catch (_: Exception) {}
        return mapOf("ok" to true, "token" to "3.5", "message" to "Tuya 3.5 controlado en $ip")
      }

      // Version 3.1 or 3.3
      val isQuery = dpsJson.isBlank()
      val cmdInt = if (isQuery) 0x0A else 0x07
      val ts = epochSec.toString()
      val innerJson = if (isQuery) {
        JSONObject().put("gwId", cleanId).put("devId", cleanId).put("uid", cleanId).put("t", ts).toString()
      } else {
        JSONObject().put("devId", cleanId).put("uid", cleanId).put("t", ts).put("dps", JSONObject(dpsJson)).toString()
      }

      val cipher = Cipher.getInstance("AES/ECB/PKCS5Padding").apply {
        init(Cipher.ENCRYPT_MODE, SecretKeySpec(keyBytes, "AES"))
      }
      val encrypted = cipher.doFinal(innerJson.toByteArray(Charsets.UTF_8))
      val payloadBytes: ByteArray = if (ver == "3.1" && !isQuery) {
        val b64 = Base64.encodeToString(encrypted, Base64.NO_WRAP)
        val sigMid = md5Hex("data=$b64||lpv=3.1||$cleanKeyStr".toByteArray(Charsets.UTF_8)).substring(8, 24)
        ("3.1$sigMid$b64").toByteArray(Charsets.UTF_8)
      } else if (!isQuery) {
        ByteArrayOutputStream().apply {
          write("3.3".toByteArray(Charsets.UTF_8))
          write(ByteArray(12))
          write(encrypted)
        }.toByteArray()
      } else {
        encrypted
      }

      val preCrc = ByteBuffer.allocate(16 + payloadBytes.size).apply {
        putInt(0x000055AA)
        putInt(1)
        putInt(cmdInt)
        putInt(payloadBytes.size + 8)
        put(payloadBytes)
      }.array()
      val crc = CRC32().apply { update(preCrc) }
      val packet = ByteBuffer.allocate(preCrc.size + 8).apply {
        put(preCrc)
        putInt(crc.value.toInt())
        putInt(0x0000AA55.toInt())
      }.array()

      out.write(packet)
      out.flush()

      sock.soTimeout = 900
      val ack = try { readTuya55AAFrame(din) } catch (_: Exception) { null }
      if (ack != null && ack.second.size >= 12) {
        val retCode = ByteBuffer.wrap(ack.second, 0, 4).int
        if (retCode != 0) {
          return mapOf("ok" to false, "message" to "Tuya $ver devolvió código $retCode (revisa Local Key o versión)")
        }
      }

      mapOf("ok" to true, "token" to ver, "message" to "Comando Tuya ($ver) ejecutado en $ip")
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error Tuya $ver ($ip:6668): ${e.message ?: "fallo TCP"}")
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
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
        "message" to "Falta configurar el Device ID y la Local Key (16 caracteres) del equipo Tuya."
      )
    }
    val keyBytes = cleanKey.toByteArray(Charsets.UTF_8)
    val requested = version.trim().ifEmpty { "auto" }
    val candidates = if (requested == "auto") {
      listOf("3.3", "3.4", "3.5", "3.1")
    } else {
      listOf(requested) + listOf("3.3", "3.4", "3.5", "3.1").filter { it != requested }
    }

    var lastErr: Map<String, Any> = mapOf("ok" to false, "message" to "No respondió en TCP :6668")
    for (ver in candidates) {
      val res = tryTuyaSingleVersion(ip, cleanId, keyBytes, cleanKey, dpsJson, ver)
      if (res["ok"] == true) return res
      lastErr = res
    }
    return lastErr
  }

  private fun tuyaCloudBaseUrl(region: String): String = when (region.trim().lowercase()) {
    "eu" -> "https://openapi.tuyaeu.com"
    "cn" -> "https://openapi.tuyacn.com"
    "in" -> "https://openapi.tuyain.com"
    else -> "https://openapi.tuyaus.com"
  }

  private fun tuyaOpenApiRequest(
    baseUrl: String,
    accessId: String,
    accessSecret: String,
    method: String,
    pathWithQuery: String,
    bodyStr: String = "",
    accessToken: String = ""
  ): JSONObject {
    val t = System.currentTimeMillis().toString()
    val nonce = UUID.randomUUID().toString().replace("-", "")
    val bodyHash = sha256Bytes(bodyStr.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    val stringToSign = "$method\n$bodyHash\n\n$pathWithQuery"
    val signPayload = if (accessToken.isEmpty()) {
      accessId + t + nonce + stringToSign
    } else {
      accessId + accessToken + t + nonce + stringToSign
    }
    val sign = bytesToHexUpper(
      hmacSha256(accessSecret.toByteArray(Charsets.UTF_8), signPayload.toByteArray(Charsets.UTF_8))
    )

    val conn = (URL(baseUrl + pathWithQuery).openConnection() as HttpURLConnection).apply {
      requestMethod = method
      connectTimeout = 5000
      readTimeout = 5000
      setRequestProperty("client_id", accessId)
      setRequestProperty("sign", sign)
      setRequestProperty("t", t)
      setRequestProperty("nonce", nonce)
      setRequestProperty("sign_method", "HMAC-SHA256")
      if (accessToken.isNotEmpty()) {
        setRequestProperty("access_token", accessToken)
      }
      if (bodyStr.isNotEmpty()) {
        doOutput = true
        setRequestProperty("Content-Type", "application/json")
        outputStream.use { it.write(bodyStr.toByteArray(Charsets.UTF_8)) }
      }
    }

    val code = conn.responseCode
    val stream = if (code in 200..299) conn.inputStream else conn.errorStream
    val txt = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
    conn.disconnect()
    return JSONObject(txt)
  }

  private fun executeTuyaFetchCloudKeys(
    rawAccessId: String,
    rawSecret: String,
    region: String
  ): Map<String, Any> {
    val accessId = rawAccessId.trim()
    val secret = rawSecret.trim()
    if (accessId.isEmpty() || secret.isEmpty()) {
      return mapOf("ok" to false, "message" to "Ingresa tu Access ID y Access Secret de Tuya IoT.")
    }

    return try {
      val base = tuyaCloudBaseUrl(region)
      val tokJson = tuyaOpenApiRequest(base, accessId, secret, "GET", "/v1.0/token?grant_type=1")
      if (!tokJson.optBoolean("success")) {
        return mapOf(
          "ok" to false,
          "message" to "Tuya rechazó credenciales (${tokJson.optString("msg", "verifica Región / Access ID")})"
        )
      }
      val token = tokJson.optJSONObject("result")?.optString("access_token") ?: ""
      val outArr = JSONArray()
      val seenIds = HashSet<String>()

      for (endpoint in listOf(
        "/v1.0/iot-01/associated-users/devices?size=100",
        "/v1.0/iot-03/devices?size=100"
      )) {
        try {
          val devJson = tuyaOpenApiRequest(base, accessId, secret, "GET", endpoint, "", token)
          val resObj = devJson.optJSONObject("result")
          val list = resObj?.optJSONArray("devices")
            ?: resObj?.optJSONArray("list")
            ?: devJson.optJSONArray("result")
          if (list != null) {
            for (i in 0 until list.length()) {
              val d = list.optJSONObject(i) ?: continue
              val id = d.optString("id")
              val lk = d.optString("local_key")
              if (id.isNotEmpty() && seenIds.add(id)) {
                outArr.put(
                  JSONObject()
                    .put("id", id)
                    .put("name", d.optString("name"))
                    .put("localKey", lk)
                    .put("category", d.optString("category"))
                    .put("online", d.optBoolean("online", true))
                )
              }
            }
          }
        } catch (_: Exception) {}
      }

      mapOf(
        "ok" to true,
        "response" to outArr.toString(),
        "message" to "Se importaron ${outArr.length()} equipos y claves Local Key desde tu cuenta Tuya."
      )
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error conectando a Tuya IoT: ${e.message}")
    }
  }

  private fun executeTuyaCloudCommand(
    rawAccessId: String,
    rawSecret: String,
    region: String,
    deviceId: String,
    commandsJsonArray: String
  ): Map<String, Any> {
    val accessId = rawAccessId.trim()
    val secret = rawSecret.trim()
    val cleanId = deviceId.trim()
    if (accessId.isEmpty() || secret.isEmpty() || cleanId.isEmpty()) {
      return mapOf("ok" to false, "message" to "Faltan credenciales Tuya o Device ID.")
    }
    return try {
      val base = tuyaCloudBaseUrl(region)
      val tokJson = tuyaOpenApiRequest(base, accessId, secret, "GET", "/v1.0/token?grant_type=1")
      val token = tokJson.optJSONObject("result")?.optString("access_token") ?: ""
      if (token.isEmpty()) {
        return mapOf("ok" to false, "message" to "No se pudo autenticar en Tuya API (${tokJson.optString("msg")})")
      }
      val body = JSONObject().put("commands", JSONArray(commandsJsonArray)).toString()
      val cmdRes = tuyaOpenApiRequest(
        base,
        accessId,
        secret,
        "POST",
        "/v1.0/iot-03/devices/$cleanId/commands",
        body,
        token
      )
      if (cmdRes.optBoolean("success")) {
        mapOf("ok" to true, "message" to "Orden ejecutada en equipo Smart Life / Tuya")
      } else {
        mapOf("ok" to false, "message" to "Tuya API: ${cmdRes.optString("msg", "comando rechazado")}")
      }
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error Tuya API: ${e.message}")
    }
  }

  private fun httpPostBinary(
    urlStr: String,
    body: ByteArray,
    cookie: String? = null,
    contentType: String = "application/octet-stream"
  ): Triple<Int, String?, ByteArray> {
    val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
      requestMethod = "POST"
      connectTimeout = 2500
      readTimeout = 2500
      doOutput = true
      setRequestProperty("Content-Type", contentType)
      if (!cookie.isNullOrBlank()) {
        setRequestProperty("Cookie", cookie)
      }
    }
    conn.outputStream.use { it.write(body) }
    val status = conn.responseCode
    val setCookieHeader = conn.headerFields["Set-Cookie"]
      ?.firstOrNull { it.contains("TP_SESSIONID=") }
      ?.substringBefore(";")
    val stream = if (status in 200..299) conn.inputStream else conn.errorStream
    val respBytes = stream?.use { it.readBytes() } ?: ByteArray(0)
    conn.disconnect()
    return Triple(status, setCookieHeader, respBytes)
  }

  private fun tryTapoKlap(
    ip: String,
    email: String,
    password: String,
    payloadJson: String
  ): Map<String, Any>? {
    val localSeed = ByteArray(16).also { SecureRandom().nextBytes(it) }
    val (st1, cookieHeader, resp1) = try {
      httpPostBinary("http://$ip/app/handshake1", localSeed)
    } catch (_: Exception) {
      return null
    }
    if (st1 != 200 || resp1.size < 48) return null

    val sessionCookie = cookieHeader ?: ""
    val remoteSeed = resp1.copyOfRange(0, 16)
    val serverHash = resp1.copyOfRange(16, 48)

    val candidateHashes = listOf(
      sha256Bytes(sha1Bytes(email.toByteArray(Charsets.UTF_8)) + sha1Bytes(password.toByteArray(Charsets.UTF_8))),
      sha256Bytes(sha1Bytes(email.lowercase().toByteArray(Charsets.UTF_8)) + sha1Bytes(password.toByteArray(Charsets.UTF_8))),
      md5Bytes(email.toByteArray(Charsets.UTF_8)) + md5Bytes(password.toByteArray(Charsets.UTF_8)),
      md5Bytes(email.lowercase().toByteArray(Charsets.UTF_8)) + md5Bytes(password.toByteArray(Charsets.UTF_8)),
      sha256Bytes(sha1Bytes(ByteArray(0)) + sha1Bytes(ByteArray(0))),
      sha256Bytes(
        sha1Bytes("test@tp-link.net".toByteArray(Charsets.UTF_8)) +
          sha1Bytes("test".toByteArray(Charsets.UTF_8))
      )
    )

    val matchedAuth = candidateHashes.firstOrNull { cand ->
      sha256Bytes(localSeed + remoteSeed + cand).contentEquals(serverHash)
    } ?: return mapOf(
      "ok" to false,
      "message" to "Email o contraseña de TP-Link Tapo incorrectos para $ip."
    )

    val clientHash = sha256Bytes(remoteSeed + localSeed + matchedAuth)
    val (st2, _, _) = httpPostBinary("http://$ip/app/handshake2", clientHash, sessionCookie)
    if (st2 != 200) {
      return mapOf("ok" to false, "message" to "Tapo rechazó handshake2 (HTTP $st2).")
    }

    val seedBlock = localSeed + remoteSeed + matchedAuth
    val lsk = sha256Bytes("lsk".toByteArray(Charsets.UTF_8) + seedBlock).copyOfRange(0, 16)
    val ivFull = sha256Bytes("iv".toByteArray(Charsets.UTF_8) + seedBlock)
    val ivPrefix = ivFull.copyOfRange(0, 12)
    val seq = ByteBuffer.wrap(ivFull, 28, 4).int + 1
    val ldk = sha256Bytes("ldk".toByteArray(Charsets.UTF_8) + seedBlock).copyOfRange(0, 28)

    val seqBytes = ByteBuffer.allocate(4).putInt(seq).array()
    val ivSeq = ivPrefix + seqBytes

    val encCipher = Cipher.getInstance("AES/CBC/PKCS5Padding").apply {
      init(Cipher.ENCRYPT_MODE, SecretKeySpec(lsk, "AES"), IvParameterSpec(ivSeq))
    }
    val cipherPayload = encCipher.doFinal(payloadJson.toByteArray(Charsets.UTF_8))
    val sig = sha256Bytes(ldk + seqBytes + cipherPayload)

    val (stReq, _, respReq) = httpPostBinary(
      "http://$ip/app/request?seq=$seq",
      sig + cipherPayload,
      sessionCookie
    )
    if (stReq != 200 || respReq.size <= 32) {
      return mapOf("ok" to false, "message" to "Tapo KLAP error HTTP $stReq")
    }

    val decCipher = Cipher.getInstance("AES/CBC/PKCS5Padding").apply {
      init(Cipher.DECRYPT_MODE, SecretKeySpec(lsk, "AES"), IvParameterSpec(ivSeq))
    }
    val decStr = String(decCipher.doFinal(respReq.copyOfRange(32, respReq.size)), Charsets.UTF_8)
    val decObj = JSONObject(decStr)
    val errCode = decObj.optInt("error_code", -1)
    return if (errCode == 0) {
      mapOf("ok" to true, "response" to decStr, "message" to "TP-Link Tapo controlado localmente ($ip)")
    } else {
      mapOf("ok" to false, "message" to "Tapo devolvió código $errCode")
    }
  }

  private fun tryTapoSecurePassthrough(
    ip: String,
    email: String,
    password: String,
    payloadJson: String
  ): Map<String, Any> {
    return try {
      val kpg = KeyPairGenerator.getInstance("RSA")
      kpg.initialize(1024)
      val kp = kpg.generateKeyPair()
      val pubB64 = Base64.encodeToString(kp.public.encoded, Base64.NO_WRAP)
      val pem = "-----BEGIN PUBLIC KEY-----\n$pubB64\n-----END PUBLIC KEY-----\n"

      val hsBody = JSONObject()
        .put("method", "handshake")
        .put("params", JSONObject().put("key", pem))
        .toString()
        .toByteArray(Charsets.UTF_8)

      val (stHs, cookieHeader, respHsBytes) = httpPostBinary(
        "http://$ip/app",
        hsBody,
        null,
        "application/json"
      )
      if (stHs != 200) {
        return mapOf("ok" to false, "message" to "Tapo ($ip) no respondió en KLAP ni Passthrough (HTTP $stHs)")
      }
      val hsJson = JSONObject(String(respHsBytes, Charsets.UTF_8))
      val encKeyB64 = hsJson.optJSONObject("result")?.optString("key") ?: ""
      if (encKeyB64.isEmpty()) {
        return mapOf("ok" to false, "message" to "Tapo no entregó llave de sesión (activa 'Compatibilidad con terceros' en la app Tapo si es P110).")
      }

      val rsaDec = Cipher.getInstance("RSA/ECB/PKCS1Padding").apply {
        init(Cipher.DECRYPT_MODE, kp.private)
      }
      val keyAndIv = rsaDec.doFinal(Base64.decode(encKeyB64, Base64.DEFAULT))
      val aesKey = SecretKeySpec(keyAndIv.copyOfRange(0, 16), "AES")
      val aesIv = IvParameterSpec(keyAndIv.copyOfRange(16, 32))

      fun passthroughCall(url: String, innerJson: String): JSONObject {
        val enc = Cipher.getInstance("AES/CBC/PKCS5Padding").apply {
          init(Cipher.ENCRYPT_MODE, aesKey, aesIv)
        }.doFinal(innerJson.toByteArray(Charsets.UTF_8))
        val outer = JSONObject()
          .put("method", "securePassthrough")
          .put("params", JSONObject().put("request", Base64.encodeToString(enc, Base64.NO_WRAP)))
          .toString()
          .toByteArray(Charsets.UTF_8)
        val (_, _, rBytes) = httpPostBinary(url, outer, cookieHeader, "application/json")
        val rOuter = JSONObject(String(rBytes, Charsets.UTF_8))
        val rEncB64 = rOuter.optJSONObject("result")?.optString("response") ?: ""
        if (rEncB64.isEmpty()) return rOuter
        val rDec = Cipher.getInstance("AES/CBC/PKCS5Padding").apply {
          init(Cipher.DECRYPT_MODE, aesKey, aesIv)
        }.doFinal(Base64.decode(rEncB64, Base64.DEFAULT))
        return JSONObject(String(rDec, Charsets.UTF_8))
      }

      val sha1UserHex = sha1Bytes(email.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
      val loginInner = JSONObject()
        .put("method", "login_device")
        .put(
          "params",
          JSONObject()
            .put("username", Base64.encodeToString(sha1UserHex.toByteArray(Charsets.UTF_8), Base64.NO_WRAP))
            .put("password", Base64.encodeToString(password.toByteArray(Charsets.UTF_8), Base64.NO_WRAP))
        )
        .put("requestTimeMils", System.currentTimeMillis())
        .toString()

      val loginResp = passthroughCall("http://$ip/app", loginInner)
      val token = loginResp.optJSONObject("result")?.optString("token") ?: ""
      if (token.isEmpty()) {
        return mapOf("ok" to false, "message" to "Credenciales Tapo rechazadas (verifica tu email y contraseña de Tapo).")
      }

      val cmdResp = passthroughCall("http://$ip/app?token=$token", payloadJson)
      if (cmdResp.optInt("error_code", -1) == 0) {
        mapOf("ok" to true, "response" to cmdResp.toString(), "message" to "TP-Link Tapo controlado localmente ($ip)")
      } else {
        mapOf("ok" to false, "message" to "Tapo devolvió error ${cmdResp.optInt("error_code")}")
      }
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error conectando con Tapo ($ip): ${e.message}")
    }
  }

  private fun executeTapoCommand(
    rawIp: String,
    rawEmail: String,
    rawPassword: String,
    payloadJson: String
  ): Map<String, Any> {
    val ip = rawIp.trim()
    val email = rawEmail.trim()
    val password = rawPassword
    if (email.isEmpty() || password.isEmpty()) {
      return mapOf(
        "ok" to false,
        "message" to "Configura tu Email y Contraseña de TP-Link Tapo para controlarlo directo."
      )
    }
    val klapRes = tryTapoKlap(ip, email, password, payloadJson)
    if (klapRes != null) return klapRes
    return tryTapoSecurePassthrough(ip, email, password, payloadJson)
  }

  private fun executeMiioCommand(
    rawIp: String,
    rawTokenHex: String,
    method: String,
    paramsJsonArray: String
  ): Map<String, Any> {
    val ip = rawIp.trim()
    val cleanHex = rawTokenHex.trim().replace(Regex("[^0-9A-Fa-f]"), "")
    if (cleanHex.length != 32) {
      return mapOf(
        "ok" to false,
        "message" to "Ingresa el Token Xiaomi Mi Home de 32 caracteres hexadecimales."
      )
    }
    val tokenBytes = hexToBytes(cleanHex)
    var sock: DatagramSocket? = null
    return try {
      sock = DatagramSocket()
      sock.soTimeout = 1800
      val addr = InetAddress.getByName(ip)

      val hello = ByteArray(32) { idx ->
        when (idx) {
          0 -> 0x21.toByte()
          1 -> 0x31.toByte()
          2 -> 0x00.toByte()
          3 -> 0x20.toByte()
          else -> 0xFF.toByte()
        }
      }
      sock.send(DatagramPacket(hello, hello.size, addr, 54321))
      val hBuf = ByteArray(64)
      val hPkt = DatagramPacket(hBuf, hBuf.size)
      sock.receive(hPkt)
      if (hPkt.length < 32) {
        return mapOf("ok" to false, "message" to "Respuesta corta de Xiaomi ($ip:54321)")
      }

      val didBytes = hPkt.data.copyOfRange(8, 12)
      val stamp = ByteBuffer.wrap(hPkt.data, 12, 4).int + 1
      val key = md5Bytes(tokenBytes)
      val iv = md5Bytes(key + tokenBytes)

      val reqId = ((System.currentTimeMillis() / 1000) % 90000 + 1).toInt()
      val jsonBytes = (
        JSONObject()
          .put("id", reqId)
          .put("method", method)
          .put("params", JSONArray(paramsJsonArray))
          .toString() + "\u0000"
        ).toByteArray(Charsets.UTF_8)

      val encPayload = Cipher.getInstance("AES/CBC/PKCS5Padding").apply {
        init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), IvParameterSpec(iv))
      }.doFinal(jsonBytes)

      val totalLen = 32 + encPayload.size
      val packet = ByteBuffer.allocate(totalLen).apply {
        put(0x21.toByte())
        put(0x31.toByte())
        putShort(totalLen.toShort())
        putInt(0)
        put(didBytes)
        putInt(stamp)
        put(tokenBytes)
        put(encPayload)
      }.array()

      val checksum = md5Bytes(packet)
      System.arraycopy(checksum, 0, packet, 16, 16)

      sock.send(DatagramPacket(packet, packet.size, addr, 54321))
      val rBuf = ByteArray(2048)
      val rPkt = DatagramPacket(rBuf, rBuf.size)
      sock.receive(rPkt)

      var respTxt = ""
      if (rPkt.length > 32) {
        val dec = Cipher.getInstance("AES/CBC/PKCS5Padding").apply {
          init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), IvParameterSpec(iv))
        }.doFinal(rPkt.data.copyOfRange(32, rPkt.length))
        respTxt = String(dec, Charsets.UTF_8).trimEnd('\u0000')
      }
      mapOf("ok" to true, "response" to respTxt, "message" to "Equipo Xiaomi controlado en $ip")
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Xiaomi ($ip:54321) no respondió: ${e.message ?: "timeout"}")
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun crc8Maxim(bytes: ByteArray): Int {
    var crc = 0
    for (b in bytes) {
      crc = crc xor (b.toInt() and 0xFF)
      repeat(8) {
        crc = if ((crc and 1) != 0) (crc ushr 1) xor 0x8C else (crc ushr 1)
      }
    }
    return crc and 0xFF
  }

  private fun buildMideaAcInnerCommand(powerOn: Boolean, tempC: Int, modeInt: Int): ByteArray {
    val clampedTemp = tempC.coerceIn(17, 30)
    val clampedMode = modeInt.coerceIn(1, 5)
    val frame = ByteArray(35)
    frame[0] = 0xAA.toByte()
    frame[1] = 0x23.toByte()
    frame[2] = 0xAC.toByte()
    frame[9] = 0x02.toByte()
    frame[10] = 0x40.toByte()
    frame[11] = ((if (powerOn) 0x01 else 0x00) or 0x42).toByte()
    frame[12] = (((clampedTemp - 16) and 0x0F) or ((clampedMode and 0x07) shl 5)).toByte()
    frame[13] = 102.toByte() // auto fan
    frame[17] = 0x30.toByte()
    frame[20] = 0x10.toByte() // screen display on
    frame[33] = crc8Maxim(frame.copyOfRange(10, 33)).toByte()
    var sum = 0
    for (i in 1..33) sum += (frame[i].toInt() and 0xFF)
    frame[34] = ((sum.inv() + 1) and 0xFF).toByte()
    return frame
  }

  private fun buildMidea5a5aPacket(deviceId: Long, innerCmd: ByteArray): ByteArray {
    val signSeed = "xhdiwjnchekd4d512chdjx5d8e4c394D2D7S".toByteArray(Charsets.UTF_8)
    val ecbKey = md5Bytes(signSeed)
    val encInner = Cipher.getInstance("AES/ECB/PKCS5Padding").apply {
      init(Cipher.ENCRYPT_MODE, SecretKeySpec(ecbKey, "AES"))
    }.doFinal(innerCmd)

    val hdr = ByteArray(40)
    hdr[0] = 0x5A.toByte()
    hdr[1] = 0x5A.toByte()
    hdr[2] = 0x01.toByte()
    hdr[3] = 0x11.toByte()
    val totalLen = 40 + encInner.size + 16
    hdr[4] = (totalLen and 0xFF).toByte()
    hdr[5] = ((totalLen ushr 8) and 0xFF).toByte()
    hdr[6] = 0x20.toByte()

    val tsHex = SimpleDateFormat("yyyyMMddHHmmss", Locale.US).format(Date()) + "0000"
    val tsBytes = hexToBytes(tsHex)
    System.arraycopy(tsBytes, 0, hdr, 12, minOf(8, tsBytes.size))

    for (i in 0 until 8) {
      hdr[20 + i] = ((deviceId ushr (i * 8)) and 0xFFL).toByte()
    }

    val preMd5 = hdr + encInner
    val tailMd5 = md5Bytes(preMd5 + signSeed)
    return preMd5 + tailMd5
  }

  private fun probeMideaDeviceIdUnicast(ip: String): Long {
    var sock: DatagramSocket? = null
    return try {
      sock = DatagramSocket()
      sock.soTimeout = 450
      val addr = InetAddress.getByName(ip)
      val probe = byteArrayOf(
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
      for (p in intArrayOf(6444, 6445, 20086)) {
        try { sock.send(DatagramPacket(probe, probe.size, addr, p)) } catch (_: Exception) {}
      }
      val buf = ByteArray(512)
      val pkt = DatagramPacket(buf, buf.size)
      sock.receive(pkt)
      val off = when {
        pkt.length >= 28 && pkt.data[0] == 0x5A.toByte() && pkt.data[1] == 0x5A.toByte() -> 20
        pkt.length >= 36 && pkt.data[0] == 0x83.toByte() && pkt.data[1] == 0x70.toByte() -> 28
        else -> -1
      }
      if (off >= 0) {
        var id = 0L
        for (i in 0 until 6) {
          id = id or ((pkt.data[off + i].toLong() and 0xFFL) shl (i * 8))
        }
        id
      } else 0L
    } catch (_: Exception) {
      0L
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun computeMideaUdpId(applianceId: Long, bigEndian: Boolean): String {
    val six = ByteArray(6)
    for (i in 0 until 6) {
      val shift = if (bigEndian) (5 - i) * 8 else i * 8
      six[i] = ((applianceId ushr shift) and 0xFFL).toByte()
    }
    val digest = sha256Bytes(six)
    val folded = ByteArray(16) { idx -> (digest[idx].toInt() xor digest[idx + 16].toInt()).toByte() }
    return folded.joinToString("") { "%02x".format(it) }
  }

  private fun sha256HexLower(text: String): String =
    sha256Bytes(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

  private fun mideaNetHomePost(
    path: String,
    params: MutableMap<String, String>,
    appKey: String
  ): JSONObject? {
    return try {
      val sortedPairs = params.entries.sortedBy { it.key }
      val plainQuery = sortedPairs.joinToString("&") { "${it.key}=${it.value}" }
      val sign = sha256HexLower(path + plainQuery + appKey)
      val encodedBody = (sortedPairs.map {
        "${URLEncoder.encode(it.key, "UTF-8")}=${URLEncoder.encode(it.value, "UTF-8")}"
      } + "sign=$sign").joinToString("&")

      val conn = (URL("https://mapp.appsmb.com$path").openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 4500
        readTimeout = 4500
        doOutput = true
        setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
      }
      conn.outputStream.use { it.write(encodedBody.toByteArray(Charsets.UTF_8)) }
      val status = conn.responseCode
      val stream = if (status in 200..299) conn.inputStream else conn.errorStream
      val txt = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
      conn.disconnect()
      JSONObject(txt)
    } catch (_: Exception) {
      null
    }
  }

  private fun fetchMideaV3KeysFromAccount(
    applianceId: Long,
    rawEmail: String,
    rawPassword: String
  ): Pair<String, String>? {
    val email = rawEmail.trim()
    val password = rawPassword
    if (email.isEmpty() || password.isEmpty() || applianceId <= 0L) return null

    // Try NetHome Plus & Midea Air cloud apps (most common in LATAM for Panavox / Midea / Carrier)
    val cloudProfiles = listOf(
      Pair("1017", "3742e9e5842d4ad59c2db887e12449f9"),
      Pair("1117", "ff0cf6f5f0c3471de36341cab3f7a9af")
    )
    val devHash = sha256HexLower("Hello, $email!").substring(0, 16)

    for ((appId, appKey) in cloudProfiles) {
      val stamp = SimpleDateFormat("yyyyMMddHHmmss", Locale.US).format(Date())
      val baseMap = fun(sessionId: String?): MutableMap<String, String> {
        val m = mutableMapOf(
          "appId" to appId,
          "clientType" to "1",
          "deviceId" to devHash,
          "format" to "2",
          "reqId" to UUID.randomUUID().toString().replace("-", ""),
          "src" to appId,
          "stamp" to stamp
        )
        if (!sessionId.isNullOrEmpty()) m["sessionId"] = sessionId
        return m
      }

      val idReq = baseMap(null).apply { put("loginAccount", email) }
      val idResp = mideaNetHomePost("/v1/user/login/id/get", idReq, appKey)
      val loginId = idResp?.optJSONObject("result")?.optString("loginId") ?: ""
      if (loginId.isEmpty()) continue

      val encPass = sha256HexLower(loginId + sha256HexLower(password) + appKey)
      val loginReq = baseMap(null).apply {
        put("loginAccount", email)
        put("password", encPass)
      }
      val loginResp = mideaNetHomePost("/v1/user/login", loginReq, appKey)
      val sessionId = loginResp?.optJSONObject("result")?.optString("sessionId") ?: ""
      if (sessionId.isEmpty()) continue

      for (bigEndian in listOf(true, false)) {
        val udpId = computeMideaUdpId(applianceId, bigEndian)
        val tokReq = baseMap(sessionId).apply { put("udpid", udpId) }
        val tokResp = mideaNetHomePost("/v1/iot/secure/getToken", tokReq, appKey)
        val list = tokResp?.optJSONObject("result")?.optJSONArray("tokenlist") ?: continue
        for (i in 0 until list.length()) {
          val item = list.optJSONObject(i) ?: continue
          if (item.optString("udpId").equals(udpId, ignoreCase = true)) {
            val tok = item.optString("token").lowercase()
            val k = item.optString("key").lowercase()
            if (tok.length == 128 && k.length == 64) {
              return Pair(tok, k)
            }
          }
        }
      }
    }
    return null
  }

  private fun executeMideaAccountSync(rawEmail: String, rawPassword: String): Map<String, Any> {
    val email = rawEmail.trim()
    val password = rawPassword
    if (email.isEmpty() || password.isEmpty()) {
      return mapOf("ok" to false, "message" to "Ingresa tu email y contraseña de Midea / SmartHome / NetHome Plus.")
    }
    val cloudProfiles = listOf(
      Pair("1017", "3742e9e5842d4ad59c2db887e12449f9"),
      Pair("1117", "ff0cf6f5f0c3471de36341cab3f7a9af")
    )
    val devHash = sha256HexLower("Hello, $email!").substring(0, 16)
    for ((appId, appKey) in cloudProfiles) {
      val stamp = SimpleDateFormat("yyyyMMddHHmmss", Locale.US).format(Date())
      val idReq = mutableMapOf(
        "appId" to appId,
        "clientType" to "1",
        "deviceId" to devHash,
        "format" to "2",
        "loginAccount" to email,
        "reqId" to UUID.randomUUID().toString().replace("-", ""),
        "src" to appId,
        "stamp" to stamp
      )
      val idResp = mideaNetHomePost("/v1/user/login/id/get", idReq, appKey)
      val loginId = idResp?.optJSONObject("result")?.optString("loginId") ?: ""
      if (loginId.isEmpty()) continue

      val encPass = sha256HexLower(loginId + sha256HexLower(password) + appKey)
      val loginReq = HashMap(idReq).apply {
        put("reqId", UUID.randomUUID().toString().replace("-", ""))
        put("password", encPass)
      }
      val loginResp = mideaNetHomePost("/v1/user/login", loginReq, appKey)
      val sessionId = loginResp?.optJSONObject("result")?.optString("sessionId") ?: ""
      if (sessionId.isEmpty()) continue

      val listReq = HashMap(idReq).apply {
        remove("loginAccount")
        put("reqId", UUID.randomUUID().toString().replace("-", ""))
        put("sessionId", sessionId)
      }
      val listResp = mideaNetHomePost("/v1/appliance/user/list/get", listReq, appKey)
      val arr = listResp?.optJSONObject("result")?.optJSONArray("list") ?: JSONArray()
      val outDevices = JSONArray()
      for (i in 0 until arr.length()) {
        val a = arr.optJSONObject(i) ?: continue
        val appIdNum = a.optString("id").toLongOrNull() ?: continue
        val keys = fetchMideaV3KeysFromAccount(appIdNum, email, password)
        if (keys != null) {
          mideaV3Keys[appIdNum.toString()] = keys
        }
        outDevices.put(
          JSONObject()
            .put("id", appIdNum.toString())
            .put("name", a.optString("name", "Aire Acondicionado"))
            .put("online", a.optString("onlineStatus") == "1")
            .put("token", keys?.first ?: "")
            .put("key", keys?.second ?: "")
        )
      }
      return mapOf(
        "ok" to true,
        "response" to outDevices.toString(),
        "message" to "Cuenta Midea conectada (${outDevices.length()} equipos sincronizados)."
      )
    }
    return mapOf(
      "ok" to false,
      "message" to "No se pudo iniciar sesión en Midea / NetHome Plus (verifica email y contraseña)."
    )
  }

  private fun sendMidea8370OverTcp(
    ip: String,
    tokenHex: String,
    keyHex: String,
    packet5a5a: ByteArray
  ): Boolean {
    var sock: Socket? = null
    return try {
      sock = Socket()
      sock.connect(InetSocketAddress(ip, 6444), 2400)
      sock.soTimeout = 2400
      val out = sock.getOutputStream()
      val input = sock.getInputStream()

      val tokenBytes = hexToBytes(tokenHex)
      val keyBytes = hexToBytes(keyHex)
      val zeroIv = IvParameterSpec(ByteArray(16))

      val hsOut = ByteBuffer.allocate(6 + 2 + tokenBytes.size).apply {
        put(0x83.toByte())
        put(0x70.toByte())
        putShort(tokenBytes.size.toShort())
        put(0x20.toByte())
        put(0x00.toByte())
        putShort(0)
        put(tokenBytes)
      }.array()
      out.write(hsOut)
      out.flush()

      val hsResp = ByteArray(128)
      var readTotal = 0
      while (readTotal < 72) {
        val n = input.read(hsResp, readTotal, hsResp.size - readTotal)
        if (n <= 0) break
        if (readTotal == 0 && n == 1 && hsResp[0] == 0.toByte()) continue
        readTotal += n
      }
      if (readTotal < 72) return false

      val encPayload = hsResp.copyOfRange(8, 40)
      val sign = hsResp.copyOfRange(40, 72)
      val plain = Cipher.getInstance("AES/CBC/NoPadding").apply {
        init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, "AES"), zeroIv)
      }.doFinal(encPayload)

      if (!sha256Bytes(plain).contentEquals(sign)) return false
      val tcpKey = ByteArray(32) { i -> (plain[i].toInt() xor keyBytes[i].toInt()).toByte() }

      val rawBodyLen = packet5a5a.size
      val padLen = if ((rawBodyLen + 2) % 16 == 0) 0 else 16 - ((rawBodyLen + 2) % 16)
      val padBytes = ByteArray(padLen).also { SecureRandom().nextBytes(it) }
      val innerPlain = ByteBuffer.allocate(2 + rawBodyLen + padLen).apply {
        putShort(1)
        put(packet5a5a)
        put(padBytes)
      }.array()

      val sizeField = rawBodyLen + padLen + 32
      val frameHdr = ByteBuffer.allocate(6).apply {
        put(0x83.toByte())
        put(0x70.toByte())
        putShort(sizeField.toShort())
        put(0x20.toByte())
        put(((padLen shl 4) or 0x06).toByte())
      }.array()

      val shaSign = sha256Bytes(frameHdr + innerPlain)
      val encCmd = Cipher.getInstance("AES/CBC/NoPadding").apply {
        init(Cipher.ENCRYPT_MODE, SecretKeySpec(tcpKey, "AES"), zeroIv)
      }.doFinal(innerPlain)

      out.write(frameHdr + encCmd + shaSign)
      out.flush()
      try { input.read(ByteArray(256)) } catch (_: Exception) {}
      true
    } catch (_: Exception) {
      false
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }
  }

  private fun executeMideaAcCommand(
    rawIp: String,
    deviceIdStr: String,
    rawTokenHex: String,
    rawKeyHex: String,
    powerOn: Boolean,
    tempC: Int,
    modeInt: Int,
    accountEmail: String = "",
    accountPassword: String = ""
  ): Map<String, Any> {
    val ip = rawIp.trim()
    var devId = deviceIdStr.trim().toLongOrNull() ?: 0L
    if (devId <= 0L) {
      devId = probeMideaDeviceIdUnicast(ip)
    }
    var cleanToken = rawTokenHex.trim().replace(Regex("[^0-9A-Fa-f]"), "")
    var cleanKey = rawKeyHex.trim().replace(Regex("[^0-9A-Fa-f]"), "")
    if (cleanToken.length != 128 || cleanKey.length != 64) {
      val cached = mideaV3Keys[ip] ?: (if (devId > 0L) mideaV3Keys[devId.toString()] else null)
      if (cached != null) {
        cleanToken = cached.first
        cleanKey = cached.second
      }
    }

    val packet5a5a = buildMidea5a5aPacket(devId, buildMideaAcInnerCommand(powerOn, tempC, modeInt))

    if (cleanToken.length == 128 && cleanKey.length == 64) {
      if (sendMidea8370OverTcp(ip, cleanToken, cleanKey, packet5a5a)) {
        mideaV3Keys[ip] = Pair(cleanToken, cleanKey)
        if (devId > 0L) mideaV3Keys[devId.toString()] = Pair(cleanToken, cleanKey)
        return mapOf(
          "ok" to true,
          "token" to "$cleanToken:$cleanKey:$devId",
          "message" to "Aire acondicionado controlado localmente ($ip)"
        )
      }
    }

    // Try Midea V2 direct 5A5A over TCP :6444
    var needsV3 = false
    var sock: Socket? = null
    try {
      sock = Socket()
      sock.connect(InetSocketAddress(ip, 6444), 2400)
      sock.soTimeout = 2200
      val out = sock.getOutputStream()
      val input = sock.getInputStream()
      out.write(packet5a5a)
      out.flush()
      val rBuf = ByteArray(256)
      val rLen = try { input.read(rBuf) } catch (_: Exception) { -1 }
      if (rLen >= 6 && rBuf[0] == 0x83.toByte() && rBuf[1] == 0x70.toByte()) {
        needsV3 = true
      } else {
        return mapOf(
          "ok" to true,
          "token" to (if (devId > 0L) "::${devId}" else ""),
          "message" to "Aire acondicionado controlado localmente ($ip)"
        )
      }
    } catch (e: Exception) {
      return mapOf("ok" to false, "message" to "Aire ($ip:6444) no respondió: ${e.message ?: "fallo TCP"}")
    } finally {
      try { sock?.close() } catch (_: Exception) {}
    }

    // V3 (8370) detected! Auto-negotiate V3 handshake without asking for hex keys:
    if (needsV3) {
      // 1. If user linked Midea / NetHome account, fetch personal V3 keys automatically
      if (devId > 0L && accountEmail.isNotBlank() && accountPassword.isNotEmpty()) {
        val fetched = fetchMideaV3KeysFromAccount(devId, accountEmail, accountPassword)
        if (fetched != null && sendMidea8370OverTcp(ip, fetched.first, fetched.second, packet5a5a)) {
          mideaV3Keys[ip] = fetched
          mideaV3Keys[devId.toString()] = fetched
          return mapOf(
            "ok" to true,
            "token" to "${fetched.first}:${fetched.second}:$devId",
            "message" to "Aire Midea V3 vinculado automáticamente y controlado ($ip)"
          )
        }
      }
      return mapOf(
        "ok" to false,
        "token" to "NEEDS_MIDEA_ACCOUNT",
        "message" to "Este aire requiere iniciar sesión 1 sola vez con tu cuenta de Midea / NetHome Plus."
      )
    }

    return mapOf("ok" to false, "message" to "No se pudo controlar el aire en $ip")
  }

  // ============================================================================
  // Smart Life / Tuya Consumer QR Login & Device Sharing SDK (Zero Dev Keys!)
  // ============================================================================
  private val tuyaSharingClientId = "HA_3y9q4ak7g4ephrvke"
  private val tuyaSharingSchema = "haauthorize"
  private val tuyaLoginHost = "https://apigw.iotbing.com"
  private val tuyaNonceChars = "ABCDEFGHJKMNPQRSTWXYZabcdefhijkmnprstwxyz2345678"

  private fun randomTuyaGcmNonce12(): String {
    val rng = SecureRandom()
    val sb = StringBuilder(12)
    repeat(12) {
      sb.append(tuyaNonceChars[rng.nextInt(tuyaNonceChars.length)])
    }
    return sb.toString()
  }

  private fun tuyaSharingEncrypt(plainJson: String, secret16: String): String {
    val nonceBytes = randomTuyaGcmNonce12().toByteArray(Charsets.UTF_8)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(
      Cipher.ENCRYPT_MODE,
      SecretKeySpec(secret16.toByteArray(Charsets.UTF_8), "AES"),
      GCMParameterSpec(128, nonceBytes)
    )
    val encAndTag = cipher.doFinal(plainJson.toByteArray(Charsets.UTF_8))
    return Base64.encodeToString(nonceBytes, Base64.NO_WRAP) +
      Base64.encodeToString(encAndTag, Base64.NO_WRAP)
  }

  private fun tuyaSharingDecrypt(b64Payload: String, secret16: String): String {
    val raw = Base64.decode(b64Payload, Base64.DEFAULT)
    val nonce = raw.copyOfRange(0, 12)
    val cipherAndTag = raw.copyOfRange(12, raw.size)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(
      Cipher.DECRYPT_MODE,
      SecretKeySpec(secret16.toByteArray(Charsets.UTF_8), "AES"),
      GCMParameterSpec(128, nonce)
    )
    return String(cipher.doFinal(cipherAndTag), Charsets.UTF_8)
  }

  private fun tuyaSharingSignedCall(
    session: JSONObject,
    method: String,
    path: String,
    queryParams: JSONObject? = null,
    bodyParams: JSONObject? = null,
    allowRefresh: Boolean = true
  ): JSONObject {
    val now = System.currentTimeMillis()
    val exp = session.optLong("expiresAtMs", 0L)
    if (allowRefresh && exp > 0L && now >= exp - 60_000L) {
      val curRefresh = session.optString("refreshToken")
      if (curRefresh.isNotEmpty()) {
        try {
          val refResp = tuyaSharingSignedCall(
            session,
            "GET",
            "/v1.0/m/token/$curRefresh",
            null,
            null,
            allowRefresh = false
          )
          if (refResp.optBoolean("success")) {
            val r = refResp.optJSONObject("result")
            if (r != null) {
              val serverT = refResp.optLong("t", System.currentTimeMillis())
              val expSec = r.optLong("expireTime", 7200L)
              session.put("accessToken", r.optString("accessToken", session.optString("accessToken")))
              session.put("refreshToken", r.optString("refreshToken", curRefresh))
              session.put("uid", r.optString("uid", session.optString("uid")))
              session.put("expiresAtMs", serverT + expSec * 1000L)
            }
          }
        } catch (_: Exception) {}
      }
    }

    val endpoint = session.optString("endpoint").trimEnd('/')
    val refreshToken = session.optString("refreshToken")
    val accessToken = session.optString("accessToken")
    val rid = UUID.randomUUID().toString()
    val hashKey = md5Hex((rid + refreshToken).toByteArray(Charsets.UTF_8))
    val secret16 = hmacSha256(
      rid.toByteArray(Charsets.UTF_8),
      hashKey.toByteArray(Charsets.UTF_8)
    ).joinToString("") { "%02x".format(it) }.substring(0, 16)

    var queryEnc = ""
    var urlStr = endpoint + path
    if (queryParams != null && queryParams.length() > 0) {
      queryEnc = tuyaSharingEncrypt(queryParams.toString(), secret16)
      urlStr += "?encdata=${URLEncoder.encode(queryEnc, "UTF-8")}"
    }

    var bodyEnc = ""
    var wireBody = ""
    if (bodyParams != null && bodyParams.length() > 0) {
      bodyEnc = tuyaSharingEncrypt(bodyParams.toString(), secret16)
      wireBody = JSONObject().put("encdata", bodyEnc).toString()
    }

    val tStr = System.currentTimeMillis().toString()
    val headerPairs = mutableListOf(
      Pair("X-appKey", tuyaSharingClientId),
      Pair("X-requestId", rid),
      Pair("X-time", tStr)
    )
    if (accessToken.isNotEmpty()) {
      headerPairs.add(Pair("X-token", accessToken))
    }

    val signBase = headerPairs.joinToString("||") { "${it.first}=${it.second}" } + queryEnc + bodyEnc
    val xSign = hmacSha256(
      hashKey.toByteArray(Charsets.UTF_8),
      signBase.toByteArray(Charsets.UTF_8)
    ).joinToString("") { "%02x".format(it) }

    val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
      requestMethod = method
      connectTimeout = 6000
      readTimeout = 6000
      for ((hk, hv) in headerPairs) setRequestProperty(hk, hv)
      setRequestProperty("X-sid", "")
      setRequestProperty("X-sign", xSign)
      if (wireBody.isNotEmpty()) {
        doOutput = true
        setRequestProperty("Content-Type", "application/json; charset=utf-8")
        outputStream.use { it.write(wireBody.toByteArray(Charsets.UTF_8)) }
      }
    }

    val code = conn.responseCode
    val stream = if (code in 200..299) conn.inputStream else conn.errorStream
    val rawTxt = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
    conn.disconnect()

    val ret = JSONObject(rawTxt)
    if (ret.optBoolean("success") && ret.has("result")) {
      val encRes = ret.optString("result", "")
      if (encRes.isNotEmpty() && !encRes.startsWith("{") && !encRes.startsWith("[")) {
        val decTxt = tuyaSharingDecrypt(encRes, secret16).trim()
        when {
          decTxt.startsWith("{") -> ret.put("result", JSONObject(decTxt))
          decTxt.startsWith("[") -> ret.put("result", JSONArray(decTxt))
          else -> ret.put("result", decTxt)
        }
      }
    }
    return ret
  }

  private fun queryAllTuyaSharingDevices(session: JSONObject): JSONArray {
    val homesResp = tuyaSharingSignedCall(session, "GET", "/v1.0/m/life/users/homes")
    val homesArr = homesResp.optJSONArray("result") ?: JSONArray()
    val outDevices = JSONArray()
    val seen = HashSet<String>()

    for (hIdx in 0 until homesArr.length()) {
      val homeObj = homesArr.optJSONObject(hIdx) ?: continue
      val homeId = homeObj.opt("ownerId")?.toString() ?: continue
      val homeName = homeObj.optString("name", "")

      val devResp = tuyaSharingSignedCall(
        session,
        "GET",
        "/v1.0/m/life/ha/home/devices",
        JSONObject().put("homeId", homeId)
      )
      val devArr = devResp.optJSONArray("result") ?: continue
      for (dIdx in 0 until devArr.length()) {
        val d = devArr.optJSONObject(dIdx) ?: continue
        val id = d.optString("id")
        if (id.isEmpty() || !seen.add(id)) continue

        var isOn = false
        var switchCode = ""
        val statusArr = d.optJSONArray("status")
        if (statusArr != null) {
          for (sIdx in 0 until statusArr.length()) {
            val st = statusArr.optJSONObject(sIdx) ?: continue
            val code = st.optString("code")
            if (code in listOf("switch_led", "switch_1", "switch", "switch_main", "Power")) {
              if (switchCode.isEmpty()) switchCode = code
              if (st.optBoolean("value", false)) isOn = true
            }
          }
        }

        outDevices.put(
          JSONObject()
            .put("id", id)
            .put("name", d.optString("name", "Dispositivo Smart Life"))
            .put("localKey", d.optString("local_key", ""))
            .put("category", d.optString("category", ""))
            .put("productName", d.optString("product_name", ""))
            .put("online", d.optBoolean("online", true))
            .put("ip", d.optString("ip", ""))
            .put("sub", d.optBoolean("sub", false))
            .put("homeName", homeName)
            .put("isOn", isOn)
            .put("switchCode", switchCode)
        )
      }
    }
    return outDevices
  }

  private fun executeTuyaQrStart(rawUserCode: String): Map<String, Any> {
    val userCode = rawUserCode.trim()
    if (userCode.isEmpty()) {
      return mapOf(
        "ok" to false,
        "message" to "Ingresa tu Código de Usuario de Smart Life (Yo -> Ajustes -> Cuenta y seguridad -> Código de usuario)."
      )
    }
    return try {
      val encUser = URLEncoder.encode(userCode, "UTF-8")
      val url = "$tuyaLoginHost/v1.0/m/life/home-assistant/qrcode/tokens?clientid=$tuyaSharingClientId&usercode=$encUser&schema=$tuyaSharingSchema"
      val conn = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 5000
        readTimeout = 5000
        doOutput = true
      }
      conn.outputStream.use { it.write(ByteArray(0)) }
      val code = conn.responseCode
      val stream = if (code in 200..299) conn.inputStream else conn.errorStream
      val txt = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
      conn.disconnect()

      val obj = JSONObject(txt)
      val qrToken = obj.optJSONObject("result")?.optString("qrcode") ?: ""
      if (obj.optBoolean("success") && qrToken.isNotEmpty()) {
        mapOf(
          "ok" to true,
          "token" to qrToken,
          "response" to "tuyaSmart--qrLogin?token=$qrToken",
          "message" to "Escanea este código QR desde la app Smart Life para vincular tus equipos."
        )
      } else {
        mapOf(
          "ok" to false,
          "message" to "Smart Life rechazó el código (${obj.optString("msg", "verifica tu Código de Usuario")})."
        )
      }
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error conectando con Smart Life: ${e.message}")
    }
  }

  private fun executeTuyaQrPoll(rawUserCode: String, rawQrToken: String): Map<String, Any> {
    val userCode = rawUserCode.trim()
    val qrToken = rawQrToken.trim()
    if (userCode.isEmpty() || qrToken.isEmpty()) {
      return mapOf("ok" to false, "message" to "Sesión QR inválida.")
    }
    return try {
      val encUser = URLEncoder.encode(userCode, "UTF-8")
      val encTok = URLEncoder.encode(qrToken, "UTF-8")
      val url = "$tuyaLoginHost/v1.0/m/life/home-assistant/qrcode/tokens/$encTok?clientid=$tuyaSharingClientId&usercode=$encUser"
      val conn = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 5000
        readTimeout = 5000
      }
      val code = conn.responseCode
      val stream = if (code in 200..299) conn.inputStream else conn.errorStream
      val txt = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
      conn.disconnect()

      val obj = JSONObject(txt)
      if (!obj.optBoolean("success")) {
        return mapOf(
          "ok" to false,
          "token" to "PENDING",
          "message" to "Esperando confirmación del QR en la app Smart Life..."
        )
      }
      val res = obj.optJSONObject("result") ?: JSONObject()
      val accessTok = res.optString("access_token")
      if (accessTok.isEmpty()) {
        return mapOf(
          "ok" to false,
          "token" to "PENDING",
          "message" to "Esperando autorización en Smart Life..."
        )
      }

      val serverT = obj.optLong("t", System.currentTimeMillis())
      val expSec = res.optLong("expire_time", 7200L)
      val session = JSONObject()
        .put("userCode", userCode)
        .put("uid", res.optString("uid"))
        .put("username", res.optString("username"))
        .put("accessToken", accessTok)
        .put("refreshToken", res.optString("refresh_token"))
        .put("terminalId", res.optString("terminal_id"))
        .put("endpoint", res.optString("endpoint"))
        .put("expiresAtMs", serverT + expSec * 1000L)

      val devices = queryAllTuyaSharingDevices(session)
      mapOf(
        "ok" to true,
        "token" to session.toString(),
        "response" to devices.toString(),
        "message" to "¡Smart Life vinculado! Se importaron ${devices.length()} equipos listos para usar."
      )
    } catch (e: Exception) {
      mapOf("ok" to false, "token" to "PENDING", "message" to "Verificando QR: ${e.message}")
    }
  }

  private fun executeTuyaSharingSync(sessionJson: String): Map<String, Any> {
    if (sessionJson.isBlank()) {
      return mapOf("ok" to false, "message" to "No hay cuenta Smart Life vinculada.")
    }
    return try {
      val session = JSONObject(sessionJson)
      val devices = queryAllTuyaSharingDevices(session)
      mapOf(
        "ok" to true,
        "token" to session.toString(),
        "response" to devices.toString(),
        "message" to "Se sincronizaron ${devices.length()} equipos de Smart Life."
      )
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error sincronizando Smart Life: ${e.message}")
    }
  }

  private fun executeTuyaSharingCommand(
    sessionJson: String,
    deviceId: String,
    commandsJsonArray: String
  ): Map<String, Any> {
    if (sessionJson.isBlank() || deviceId.isBlank()) {
      return mapOf("ok" to false, "message" to "Falta vincular cuenta Smart Life.")
    }
    return try {
      val session = JSONObject(sessionJson)
      val body = JSONObject().put("commands", JSONArray(commandsJsonArray))
      val resp = tuyaSharingSignedCall(
        session,
        "POST",
        "/v1.1/m/thing/${deviceId.trim()}/commands",
        null,
        body
      )
      if (resp.optBoolean("success")) {
        mapOf(
          "ok" to true,
          "token" to session.toString(),
          "message" to "Orden ejecutada en Smart Life"
        )
      } else {
        mapOf(
          "ok" to false,
          "token" to session.toString(),
          "message" to "Smart Life: ${resp.optString("msg", "comando no soportado")}"
        )
      }
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error enviando comando Smart Life: ${e.message}")
    }
  }

  // ============================================================================
  // Xiaomi Mi Home Consumer Login (QR / Direct Link + Password) -> Local Tokens
  // ============================================================================
  private fun rc4CryptDrop1024(key: ByteArray, input: ByteArray): ByteArray {
    val s = IntArray(256) { it }
    var j = 0
    for (i in 0 until 256) {
      j = (j + s[i] + (key[i % key.size].toInt() and 0xFF)) and 0xFF
      val tmp = s[i]
      s[i] = s[j]
      s[j] = tmp
    }
    var x = 0
    var y = 0
    repeat(1024) {
      x = (x + 1) and 0xFF
      y = (y + s[x]) and 0xFF
      val tmp = s[x]
      s[x] = s[y]
      s[y] = tmp
    }
    val out = ByteArray(input.size)
    for (idx in input.indices) {
      x = (x + 1) and 0xFF
      y = (y + s[x]) and 0xFF
      val tmp = s[x]
      s[x] = s[y]
      s[y] = tmp
      val k = s[(s[x] + s[y]) and 0xFF]
      out[idx] = ((input[idx].toInt() and 0xFF) xor k).toByte()
    }
    return out
  }

  private fun parseXiaomiPrefixedJson(raw: String): JSONObject {
    val clean = raw.trim().removePrefix("&&&START&&&").trim()
    return JSONObject(clean)
  }

  private fun xiaomiEncryptedApiCall(
    region: String,
    path: String,
    dataJson: String,
    userId: String,
    ssecurityB64: String,
    serviceToken: String,
    userAgent: String
  ): JSONObject? {
    return try {
      val hostPrefix = if (region == "cn") "" else "$region."
      val fullUrl = "https://${hostPrefix}api.io.mi.com/app$path"

      val rand8 = ByteArray(8).also { SecureRandom().nextBytes(it) }
      val minCounter = ((System.currentTimeMillis() / 60000L).toInt())
      val nonceBytes = ByteBuffer.allocate(12).put(rand8).putInt(minCounter).array()
      val nonceB64 = Base64.encodeToString(nonceBytes, Base64.NO_WRAP)

      val ssecBytes = Base64.decode(ssecurityB64, Base64.DEFAULT)
      val signedNonceBytes = sha256Bytes(ssecBytes + nonceBytes)
      val signedNonceB64 = Base64.encodeToString(signedNonceBytes, Base64.NO_WRAP)

      fun encSig(map: Map<String, String>): String {
        val parts = mutableListOf("POST", path)
        for ((k, v) in map) parts.add("$k=$v")
        parts.add(signedNonceB64)
        val joined = parts.joinToString("&")
        return Base64.encodeToString(sha1Bytes(joined.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
      }

      val params = LinkedHashMap<String, String>()
      params["data"] = dataJson
      params["rc4_hash__"] = encSig(params)
      val encParams = LinkedHashMap<String, String>()
      for ((k, v) in params) {
        val c = rc4CryptDrop1024(signedNonceBytes, v.toByteArray(Charsets.UTF_8))
        encParams[k] = Base64.encodeToString(c, Base64.NO_WRAP)
      }
      encParams["signature"] = encSig(encParams)
      encParams["ssecurity"] = ssecurityB64
      encParams["_nonce"] = nonceB64

      val formBody = encParams.entries.joinToString("&") {
        "${URLEncoder.encode(it.key, "UTF-8")}=${URLEncoder.encode(it.value, "UTF-8")}"
      }
      val cookieHeader =
        "userId=$userId; yetAnotherServiceToken=$serviceToken; serviceToken=$serviceToken; locale=es_ES; channel=MI_APP_STORE"

      val conn = (URL(fullUrl).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 4500
        readTimeout = 4500
        doOutput = true
        setRequestProperty("User-Agent", userAgent)
        setRequestProperty("Accept-Encoding", "identity")
        setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        setRequestProperty("x-xiaomi-protocal-flag-cli", "PROTOCAL-HTTP2")
        setRequestProperty("MIOT-ENCRYPT-ALGORITHM", "ENCRYPT-RC4")
        setRequestProperty("Cookie", cookieHeader)
      }
      conn.outputStream.use { it.write(formBody.toByteArray(Charsets.UTF_8)) }
      val code = conn.responseCode
      if (code != 200) {
        conn.disconnect()
        return null
      }
      val respB64 = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }.trim()
      conn.disconnect()
      val decBytes = rc4CryptDrop1024(signedNonceBytes, Base64.decode(respB64, Base64.DEFAULT))
      JSONObject(String(decBytes, Charsets.UTF_8))
    } catch (_: Exception) {
      null
    }
  }

  private fun fetchAllXiaomiCloudDevices(
    userId: String,
    ssecurityB64: String,
    serviceToken: String,
    userAgent: String
  ): JSONArray {
    val out = JSONArray()
    val seen = HashSet<String>()
    for (region in listOf("us", "de", "cn", "sg", "i2", "ru")) {
      val homesResp = xiaomiEncryptedApiCall(
        region,
        "/v2/homeroom/gethome",
        """{"fg":true,"fetch_share":true,"fetch_share_dev":true,"limit":200,"app_ver":7}""",
        userId,
        ssecurityB64,
        serviceToken,
        userAgent
      )
      val homeIds = mutableListOf<Pair<String, String>>()
      val homeList = homesResp?.optJSONObject("result")?.optJSONArray("homelist")
      if (homeList != null) {
        for (i in 0 until homeList.length()) {
          val h = homeList.optJSONObject(i) ?: continue
          val hid = h.optString("id")
          if (hid.isNotEmpty()) homeIds.add(Pair(hid, userId))
        }
      }
      if (homeIds.isEmpty()) {
        homeIds.add(Pair("0", userId))
      }
      for ((hid, owner) in homeIds) {
        val devResp = xiaomiEncryptedApiCall(
          region,
          "/v2/home/home_device_list",
          """{"home_owner":$owner,"home_id":$hid,"limit":200,"get_split_device":true,"support_smart_home":true}""",
          userId,
          ssecurityB64,
          serviceToken,
          userAgent
        )
        val devArr = devResp?.optJSONObject("result")?.optJSONArray("device_info") ?: continue
        for (j in 0 until devArr.length()) {
          val d = devArr.optJSONObject(j) ?: continue
          val did = d.optString("did")
          val tok = d.optString("token")
          if (did.isEmpty() || did.startsWith("blt.") || !seen.add(did)) continue
          out.put(
            JSONObject()
              .put("did", did)
              .put("name", d.optString("name", "Equipo Xiaomi"))
              .put("token", tok)
              .put("ip", d.optString("localip", ""))
              .put("mac", d.optString("mac", ""))
              .put("model", d.optString("model", ""))
              .put("online", d.optBoolean("isOnline", true))
              .put("region", region)
          )
        }
      }
    }
    return out
  }

  private fun extractCookieValue(headers: Map<String?, List<String>>, name: String): String {
    for ((k, vals) in headers) {
      if (k != null && k.equals("Set-Cookie", ignoreCase = true)) {
        for (v in vals) {
          val prefix = "$name="
          val idx = v.indexOf(prefix)
          if (idx >= 0) {
            val sub = v.substring(idx + prefix.length).substringBefore(";").trim()
            if (sub.isNotEmpty() && sub != "EXPIRED") return sub
          }
        }
      }
    }
    return ""
  }

  private fun executeXiaomiQrStart(): Map<String, Any> {
    return try {
      val dc = System.currentTimeMillis().toString()
      val url =
        "https://account.xiaomi.com/longPolling/loginUrl?_qrsize=480&qs=%3Fsid%3Dxiaomiio%26_json%3Dtrue&callback=https%3A%2F%2Fsts.api.io.mi.com%2Fsts&_hasLogo=false&sid=xiaomiio&serviceParam=&_locale=es_ES&_dc=$dc"
      val ua = "Android-7.1.1-1.0.0-ONEPLUS A3010-136-AABBBCCCDDDEE APP/com.xiaomi.mihome APPV/10.5.201"
      val conn = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 5000
        readTimeout = 5000
        setRequestProperty("User-Agent", ua)
      }
      val txt = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
      conn.disconnect()
      val obj = parseXiaomiPrefixedJson(txt)
      val loginUrl = obj.optString("loginUrl")
      val lpUrl = obj.optString("lp")
      if (loginUrl.isNotEmpty() && lpUrl.isNotEmpty()) {
        val state = JSONObject().put("lp", lpUrl).put("ua", ua).toString()
        mapOf(
          "ok" to true,
          "token" to state,
          "response" to loginUrl,
          "message" to "Escanea el QR con Mi Home o toca 'Autorizar en Xiaomi'."
        )
      } else {
        mapOf("ok" to false, "message" to "Xiaomi Cloud no entregó URL de inicio de sesión.")
      }
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error conectando con Xiaomi Cloud: ${e.message}")
    }
  }

  private fun executeXiaomiQrPoll(stateJson: String): Map<String, Any> {
    return try {
      val st = JSONObject(stateJson)
      val lpUrl = st.optString("lp")
      val ua = st.optString("ua")
      val conn = (URL(lpUrl).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 3500
        readTimeout = 3500
        setRequestProperty("User-Agent", ua)
      }
      val code = conn.responseCode
      if (code != 200) {
        conn.disconnect()
        return mapOf("ok" to false, "token" to "PENDING", "message" to "Esperando autorización en Xiaomi...")
      }
      val txt = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
      conn.disconnect()
      val authObj = parseXiaomiPrefixedJson(txt)
      val userId = authObj.opt("userId")?.toString() ?: ""
      val ssecurity = authObj.optString("ssecurity")
      val location = authObj.optString("location")
      if (userId.isEmpty() || ssecurity.isEmpty() || location.isEmpty()) {
        return mapOf("ok" to false, "token" to "PENDING", "message" to "Esperando confirmación Xiaomi...")
      }

      val locConn = (URL(location).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        instanceFollowRedirects = false
        connectTimeout = 5000
        readTimeout = 5000
        setRequestProperty("User-Agent", ua)
      }
      locConn.responseCode
      val serviceToken = extractCookieValue(locConn.headerFields, "serviceToken")
      locConn.disconnect()
      if (serviceToken.isEmpty()) {
        return mapOf("ok" to false, "message" to "Xiaomi no devolvió serviceToken.")
      }

      val devices = fetchAllXiaomiCloudDevices(userId, ssecurity, serviceToken, ua)
      mapOf(
        "ok" to true,
        "response" to devices.toString(),
        "message" to "¡Cuenta Xiaomi vinculada! Se importaron ${devices.length()} equipos con control Wi-Fi local."
      )
    } catch (_: java.net.SocketTimeoutException) {
      mapOf("ok" to false, "token" to "PENDING", "message" to "Esperando que confirmes el acceso Xiaomi...")
    } catch (e: Exception) {
      mapOf("ok" to false, "token" to "PENDING", "message" to "Verificando acceso Xiaomi...")
    }
  }

  private fun executeXiaomiPasswordSync(rawEmail: String, rawPassword: String): Map<String, Any> {
    val email = rawEmail.trim()
    val password = rawPassword
    if (email.isEmpty() || password.isEmpty()) {
      return mapOf("ok" to false, "message" to "Ingresa tu email/ID y contraseña de Xiaomi Mi Home.")
    }
    return try {
      val ua = "Android-7.1.1-1.0.0-ONEPLUS A3010-136-AABBBCCCDDDEE APP/com.xiaomi.mihome APPV/10.5.201"
      val devId = UUID.randomUUID().toString().replace("-", "").substring(0, 8)
      val baseCookie = "sdkVersion=accountsdk-18.8.15; deviceId=$devId; userId=$email"

      val c1 = (URL("https://account.xiaomi.com/pass/serviceLogin?sid=xiaomiio&_json=true")
        .openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 5000
        readTimeout = 5000
        setRequestProperty("User-Agent", ua)
        setRequestProperty("Cookie", baseCookie)
      }
      val r1 = parseXiaomiPrefixedJson(c1.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() })
      c1.disconnect()
      val sign = r1.optString("_sign")

      val md5PassUpper = md5Hex(password.toByteArray(Charsets.UTF_8)).uppercase()
      val authQuery = listOf(
        "sid=xiaomiio",
        "hash=$md5PassUpper",
        "callback=${URLEncoder.encode("https://sts.api.io.mi.com/sts", "UTF-8")}",
        "qs=%253Fsid%253Dxiaomiio%2526_json%253Dtrue",
        "user=${URLEncoder.encode(email, "UTF-8")}",
        "_sign=${URLEncoder.encode(sign, "UTF-8")}",
        "_json=true"
      ).joinToString("&")

      val c2 = (URL("https://account.xiaomi.com/pass/serviceLoginAuth2?$authQuery")
        .openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        instanceFollowRedirects = false
        connectTimeout = 5000
        readTimeout = 5000
        doOutput = true
        setRequestProperty("User-Agent", ua)
        setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        setRequestProperty("Cookie", baseCookie)
      }
      c2.outputStream.use { it.write(ByteArray(0)) }
      val r2 = parseXiaomiPrefixedJson(c2.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() })
      c2.disconnect()

      if (r2.has("captchaUrl") && !r2.isNull("captchaUrl") || r2.has("notificationUrl") && !r2.isNull("notificationUrl")) {
        return mapOf(
          "ok" to false,
          "token" to "USE_QR",
          "message" to "Xiaomi pide verificación extra: toca 'Vincular con QR / Web Xiaomi' justo arriba para entrar directo sin códigos."
        )
      }

      val ssecurity = r2.optString("ssecurity")
      val userId = r2.opt("userId")?.toString() ?: ""
      val location = r2.optString("location")
      if (ssecurity.isEmpty() || location.isEmpty()) {
        return mapOf("ok" to false, "message" to "Usuario o contraseña de Xiaomi incorrectos.")
      }

      val c3 = (URL(location).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        instanceFollowRedirects = false
        connectTimeout = 5000
        readTimeout = 5000
        setRequestProperty("User-Agent", ua)
      }
      c3.responseCode
      val serviceToken = extractCookieValue(c3.headerFields, "serviceToken")
      c3.disconnect()
      if (serviceToken.isEmpty()) {
        return mapOf("ok" to false, "message" to "No se pudo obtener sesión de Xiaomi Cloud.")
      }

      val devices = fetchAllXiaomiCloudDevices(userId, ssecurity, serviceToken, ua)
      mapOf(
        "ok" to true,
        "response" to devices.toString(),
        "message" to "¡Xiaomi conectado! Se importaron ${devices.length()} equipos listos para control Wi-Fi."
      )
    } catch (e: Exception) {
      mapOf("ok" to false, "message" to "Error iniciando sesión en Xiaomi: ${e.message}")
    }
  }

  private fun openSmartLifeAppIfInstalled(): Map<String, Any> {
    val ctx = getContext()
    val pm = ctx.packageManager
    val mainHandler = Handler(Looper.getMainLooper())
    for (pkg in listOf("com.tuya.smartlife", "com.tuya.smart")) {
      val launch = pm.getLaunchIntentForPackage(pkg)?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      if (launch != null) {
        mainHandler.post {
          try { ctx.startActivity(launch) } catch (_: Exception) {}
        }
        return mapOf("ok" to true, "message" to "Abriendo Smart Life...")
      }
    }
    return mapOf("ok" to false, "message" to "No se detectó la app Smart Life instalada en este celular.")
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

    AsyncFunction("tuyaFetchCloudKeysAsync") { accessId: String, accessSecret: String, region: String ->
      executeTuyaFetchCloudKeys(accessId, accessSecret, region)
    }

    AsyncFunction("tuyaCloudCommandAsync") { accessId: String, accessSecret: String, region: String, deviceId: String, commandsJsonArray: String ->
      executeTuyaCloudCommand(accessId, accessSecret, region, deviceId, commandsJsonArray)
    }

    AsyncFunction("tapoCommandAsync") { ip: String, email: String, password: String, payloadJson: String ->
      executeTapoCommand(ip, email, password, payloadJson)
    }

    AsyncFunction("miioCommandAsync") { ip: String, tokenHex: String, method: String, paramsJsonArray: String ->
      executeMiioCommand(ip, tokenHex, method, paramsJsonArray)
    }

    AsyncFunction("mideaAcCommandAsync") { ip: String, deviceIdStr: String, tokenHex: String, keyHex: String, powerOn: Boolean, tempC: Int, modeInt: Int ->
      executeMideaAcCommand(ip, deviceIdStr, tokenHex, keyHex, powerOn, tempC, modeInt)
    }

    AsyncFunction("mideaAcSmartCommandAsync") { ip: String, paramsJson: String ->
      val p = JSONObject(paramsJson)
      executeMideaAcCommand(
        ip,
        p.optString("deviceId", ""),
        p.optString("token", ""),
        p.optString("key", ""),
        p.optBoolean("powerOn", true),
        p.optInt("tempC", 24),
        p.optInt("modeInt", 2),
        p.optString("email", ""),
        p.optString("password", "")
      )
    }

    AsyncFunction("mideaAccountSyncAsync") { email: String, password: String ->
      executeMideaAccountSync(email, password)
    }

    AsyncFunction("tuyaQrStartAsync") { userCode: String ->
      executeTuyaQrStart(userCode)
    }

    AsyncFunction("tuyaQrPollAsync") { userCode: String, qrToken: String ->
      executeTuyaQrPoll(userCode, qrToken)
    }

    AsyncFunction("tuyaSharingSyncAsync") { sessionJson: String ->
      executeTuyaSharingSync(sessionJson)
    }

    AsyncFunction("tuyaSharingCommandAsync") { sessionJson: String, deviceId: String, commandsJsonArray: String ->
      executeTuyaSharingCommand(sessionJson, deviceId, commandsJsonArray)
    }

    AsyncFunction("openSmartLifeAppAsync") {
      openSmartLifeAppIfInstalled()
    }

    AsyncFunction("xiaomiQrStartAsync") {
      executeXiaomiQrStart()
    }

    AsyncFunction("xiaomiQrPollAsync") { stateJson: String ->
      executeXiaomiQrPoll(stateJson)
    }

    AsyncFunction("xiaomiPasswordSyncAsync") { email: String, password: String ->
      executeXiaomiPasswordSync(email, password)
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
