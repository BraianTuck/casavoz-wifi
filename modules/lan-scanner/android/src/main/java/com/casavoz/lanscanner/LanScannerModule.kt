package com.casavoz.lanscanner

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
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
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.Collections
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentSkipListSet
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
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
      "latencyMs" to latencyMs
    )
  }

  /**
   * Lightweight RFC 6455 WebSocket client for local LAN Smart TVs (Samsung Tizen :8001/:8002 & LG WebOS :3000/:3001).
   * Supports self-signed TV TLS certificates strictly restricted to private RFC1918 LAN addresses.
   */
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
        val hdr = ByteArray(2)
        val b0 = input.read()
        if (b0 < 0) return null
        val b1 = input.read()
        if (b1 < 0) return null
        hdr[0] = b0.toByte()
        hdr[1] = b1.toByte()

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
          0x8 -> return null // Close
          0x9 -> sendFrame(0xA, data) // Ping -> Pong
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

    // Covers DNS (:53), HTTP/HTTPS/Shelly/Hue/WLED/Tasmota (:80,:443,:8080),
    // LG WebOS TV (:3000,:3001), Samsung Tizen TV (:8001,:8002),
    // Home Assistant (:8123), Tuya/Smart Life (:6668), TP-Link Kasa/Tapo (:9999,:20002),
    // Chromecast/Android TV (:8008,:8009), Roku (:8060), Sonoff DIY (:8081),
    // Sonos/UPnP (:1400), MQTT (:1883), Cameras (:554), PC/SMB (:445), Apple (:62078)
    private val SCAN_PORTS = intArrayOf(
      53, 80, 443, 3000, 3001, 6668, 8001, 8002, 8008, 8009, 8060, 8080, 8081, 8123, 9999, 20002, 1400, 1883, 554, 445, 62078
    )

    private val SINGLE_IP_PORTS = intArrayOf(
      53, 80, 443, 3000, 3001, 55000, 6668, 6669, 8001, 8002, 8008, 8009, 8060, 8080, 8081, 8443, 8123, 9999, 20002, 1400, 1883, 554, 22, 139, 445, 62078
    )

    private val MDNS_SERVICE_TYPES = listOf(
      "_googlecast._tcp.",
      "_home-assistant._tcp.",
      "_hap._tcp.",
      "_matter._tcp.",
      "_shelly._tcp.",
      "_http._tcp.",
      "_esphomelib._tcp.",
      "_hue._tcp.",
      "_wled._tcp.",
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

  private fun connectLanWebSocket(
    ip: String,
    port: Int,
    pathAndQuery: String,
    useTls: Boolean,
    connectTimeoutMs: Int = 2200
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

    // Read HTTP upgrade headers byte-by-byte until \r\n\r\n without consuming WebSocket frames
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

    try {
      val ctx = getContext().applicationContext
      val wifiManager = ctx.getSystemService(Context.WIFI_SERVICE) as? WifiManager
      val dhcp = wifiManager?.dhcpInfo
      if (dhcp != null && dhcp.ipAddress != 0) {
        localIp = formatDhcpIp(dhcp.ipAddress)
        gatewayIp = formatDhcpIp(dhcp.gateway)
        isWifi = true
      }
    } catch (_: Exception) {
    }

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

  private fun runSsdpDiscovery(hosts: ConcurrentHashMap<String, HostAccumulator>, durationMs: Long) {
    var socket: DatagramSocket? = null
    try {
      socket = DatagramSocket()
      socket.broadcast = true
      socket.soTimeout = 350

      val group = InetAddress.getByName("239.255.255.250")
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
        val packet = DatagramPacket(payload, payload.size, group, 1900)
        socket.send(packet)
      }

      val deadline = System.currentTimeMillis() + durationMs
      val buf = ByteArray(4096)
      while (System.currentTimeMillis() < deadline) {
        try {
          val recv = DatagramPacket(buf, buf.size)
          socket.receive(recv)
          val senderIp = recv.address?.hostAddress ?: continue
          val text = String(recv.data, 0, recv.length, Charsets.UTF_8)
          val acc = hosts.getOrPut(senderIp) { HostAccumulator(senderIp) }
          if (acc.latencyMs == 0) acc.latencyMs = 12

          for (line in text.split("\r\n", "\n")) {
            val lower = line.lowercase()
            if (lower.startsWith("server:") && acc.ssdpServer.isEmpty()) {
              acc.ssdpServer = line.substringAfter(":").trim()
            } else if (lower.startsWith("location:") && acc.ssdpLocation.isEmpty()) {
              acc.ssdpLocation = line.substringAfter(":").trim()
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

  private fun startMdnsDiscovery(
    ctx: Context,
    hosts: ConcurrentHashMap<String, HostAccumulator>
  ): List<Pair<NsdManager, NsdManager.DiscoveryListener>> {
    val nsdManager = ctx.getSystemService(Context.NSD_SERVICE) as? NsdManager ?: return emptyList()
    val active = mutableListOf<Pair<NsdManager, NsdManager.DiscoveryListener>>()

    for (serviceType in MDNS_SERVICE_TYPES) {
      val listener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(regType: String) {}
        override fun onServiceLost(service: NsdServiceInfo) {}
        override fun onDiscoveryStopped(serviceType: String) {}
        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}

        override fun onServiceFound(serviceInfo: NsdServiceInfo) {
          try {
            nsdManager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
              override fun onResolveFailed(si: NsdServiceInfo, errorCode: Int) {}
              override fun onServiceResolved(resolved: NsdServiceInfo) {
                val hostAddr = resolved.host?.hostAddress ?: return
                if (hostAddr.contains(":")) return
                val acc = hosts.getOrPut(hostAddr) { HostAccumulator(hostAddr) }
                acc.mdnsServices.add(serviceType)
                if (resolved.port > 0) acc.openPorts.add(resolved.port)
                if (!resolved.serviceName.isNullOrBlank() && acc.mdnsName.isEmpty()) {
                  acc.mdnsName = resolved.serviceName
                }
                if (acc.latencyMs == 0) acc.latencyMs = 10
                sendEvent("onHostFound", acc.toMap())
              }
            })
          } catch (_: Exception) {
          }
        }
      }

      try {
        nsdManager.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, listener)
        active.add(Pair(nsdManager, listener))
      } catch (_: Exception) {
      }
    }

    return active
  }

  private fun probeSingleHostInSweep(ip: String, hosts: ConcurrentHashMap<String, HostAccumulator>) {
    val startMs = System.currentTimeMillis()
    var reachable = false
    var firstLatency = 0
    val open = mutableListOf<Int>()

    try {
      val addr = InetAddress.getByName(ip)
      if (addr.isReachable(200)) {
        reachable = true
        firstLatency = (System.currentTimeMillis() - startMs).toInt().coerceAtLeast(1)
      }
    } catch (_: Exception) {
    }

    for (port in SCAN_PORTS) {
      var sock: Socket? = null
      try {
        val pStart = System.currentTimeMillis()
        sock = Socket()
        sock.connect(InetSocketAddress(ip, port), 115)
        open.add(port)
        reachable = true
        if (firstLatency == 0) {
          firstLatency = (System.currentTimeMillis() - pStart).toInt().coerceAtLeast(1)
        }
      } catch (_: Exception) {
      } finally {
        try {
          sock?.close()
        } catch (_: Exception) {
        }
      }
    }

    if (reachable || hosts.containsKey(ip)) {
      val acc = hosts.getOrPut(ip) { HostAccumulator(ip) }
      acc.openPorts.addAll(open)
      if (acc.latencyMs == 0) {
        acc.latencyMs = if (firstLatency > 0) firstLatency else 15
      }

      try {
        val canonical = InetAddress.getByName(ip).canonicalHostName
        if (!canonical.isNullOrBlank() && canonical != ip) {
          acc.hostname = canonical
        }
      } catch (_: Exception) {
      }

      sendEvent("onHostFound", acc.toMap())
    }
  }

  private fun deepProbeSingleIp(ip: String, customPort: Int): Map<String, Any>? {
    val portsToTest = LinkedHashSet<Int>()
    if (customPort in 1..65535) {
      portsToTest.add(customPort)
    }
    for (p in SINGLE_IP_PORTS) {
      portsToTest.add(p)
    }

    val pool = Executors.newFixedThreadPool(26)
    val openPorts = ConcurrentSkipListSet<Int>()
    var bestLatency = 9999
    var reachable = false

    try {
      val icmpFuture = pool.submit(Callable {
        val t0 = System.currentTimeMillis()
        try {
          if (InetAddress.getByName(ip).isReachable(900)) {
            return@Callable (System.currentTimeMillis() - t0).toInt().coerceAtLeast(1)
          }
        } catch (_: Exception) {
        }
        -1
      })

      val portTasks = portsToTest.map { port ->
        Callable {
          var sock: Socket? = null
          try {
            val t0 = System.currentTimeMillis()
            sock = Socket()
            sock.connect(InetSocketAddress(ip, port), 850)
            openPorts.add(port)
            (System.currentTimeMillis() - t0).toInt().coerceAtLeast(1)
          } catch (_: Exception) {
            -1
          } finally {
            try {
              sock?.close()
            } catch (_: Exception) {
            }
          }
        }
      }

      val results = pool.invokeAll(portTasks, 2, TimeUnit.SECONDS)
      for (f in results) {
        try {
          val lat = f.get()
          if (lat > 0) {
            reachable = true
            if (lat < bestLatency) bestLatency = lat
          }
        } catch (_: Exception) {
        }
      }

      try {
        val icmpLat = icmpFuture.get(300, TimeUnit.MILLISECONDS)
        if (icmpLat > 0) {
          reachable = true
          if (icmpLat < bestLatency) bestLatency = icmpLat
        }
      } catch (_: Exception) {
      }
    } finally {
      pool.shutdownNow()
    }

    if (!reachable && openPorts.isEmpty()) {
      return null
    }

    var hostname = ""
    try {
      val canonical = InetAddress.getByName(ip).canonicalHostName
      if (!canonical.isNullOrBlank() && canonical != ip) {
        hostname = canonical
      }
    } catch (_: Exception) {
    }

    val arpMap = readArpMacMap()
    val acc = HostAccumulator(ip)
    acc.hostname = hostname
    acc.mac = arpMap[ip] ?: ""
    acc.openPorts.addAll(openPorts)
    acc.latencyMs = if (bestLatency < 9999) bestLatency else 18
    return acc.toMap()
  }

  private fun executeWakeOnLan(rawMac: String, broadcastIp: String): Map<String, Any> {
    val hex = rawMac.replace(Regex("[^0-9A-Fa-f]"), "")
    if (hex.length != 12) {
      return mapOf(
        "ok" to false,
        "message" to "Dirección MAC inválida ($rawMac). Formato esperado: AA:BB:CC:DD:EE:FF"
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
        "message" to "Señal de encendido Wake-on-LAN enviada a $rawMac"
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

      val plain = payloadJson.toByteArray(Charsets.UTF_8)
      val outBuf = ByteBuffer.allocate(4 + plain.size)
      outBuf.putInt(plain.size)
      var key = 171
      for (b in plain) {
        val enc = (b.toInt() and 0xFF) xor key
        key = enc
        outBuf.put(enc.toByte())
      }

      val out = sock.getOutputStream()
      out.write(outBuf.array())
      out.flush()

      val din = DataInputStream(sock.getInputStream())
      val respLen = din.readInt()
      if (respLen <= 0 || respLen > 65536) {
        return mapOf("ok" to false, "message" to "Respuesta inesperada de TP-Link Kasa ($respLen bytes)")
      }
      val encResp = ByteArray(respLen)
      din.readFully(encResp)

      val decResp = ByteArray(respLen)
      var rKey = 171
      for (i in 0 until respLen) {
        val c = encResp[i].toInt() and 0xFF
        decResp[i] = (c xor rKey).toByte()
        rKey = c
      }
      val jsonStr = String(decResp, Charsets.UTF_8)
      mapOf(
        "ok" to true,
        "response" to jsonStr,
        "message" to "Comando TP-Link ejecutado en $ip"
      )
    } catch (e: Exception) {
      mapOf(
        "ok" to false,
        "message" to "TP-Link ($ip:9999) no respondió: ${e.message ?: "timeout"}"
      )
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
            "message" to "Mira la pantalla de tu TV Samsung y selecciona 'Permitir' con el control remoto."
          )
        }
      }

      if (!connected) {
        return mapOf(
          "ok" to false,
          "message" to "Tu TV Samsung ($ip) pidió autorización o está apagada. Acepta 'Permitir' en la pantalla del TV."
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
        "message" to if (keyCmd == "PAIR_ONLY") "TV Samsung vinculada correctamente" else "Comando enviado a TV Samsung"
      )
    } catch (e: Exception) {
      mapOf(
        "ok" to false,
        "message" to "No se pudo conectar a la TV Samsung ($ip): ${e.message ?: "en espera / apagada"}"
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
      put("appVersion", "1.2")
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
          val errText = obj.optString("error", "Permiso denegado")
          return mapOf(
            "ok" to false,
            "message" to "TV LG ($ip): $errText. Acepta el permiso en la pantalla del TV."
          )
        }
      }

      if (!registered) {
        return mapOf(
          "ok" to false,
          "message" to "Mira la pantalla de tu TV LG y acepta el aviso de vinculación con tu control remoto."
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
        "message" to if (uri == "PAIR_ONLY") "TV LG WebOS vinculada correctamente" else "Comando enviado a TV LG"
      )
    } catch (e: Exception) {
      mapOf(
        "ok" to false,
        "message" to "No se pudo conectar a la TV LG ($ip): ${e.message ?: "en espera / apagada"}"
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
        "message" to "Para control local Tuya se requiere Device ID y Local Key de exactamente 16 caracteres."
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
        // Tuya v3.3 CONTROL prefix: "3.3" + 12 zero bytes + AES ciphertext
        val out = ByteArrayOutputStream()
        out.write("3.3".toByteArray(Charsets.UTF_8))
        out.write(ByteArray(12))
        out.write(encrypted)
        out.toByteArray()
      } else {
        encrypted
      }

      val totalBodyLen = payloadBytes.size + 8 // CRC32 (4) + Suffix 0x0000AA55 (4)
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

      var decodedResp = ""
      try {
        val din = DataInputStream(sock.getInputStream())
        val prefix = din.readInt()
        if (prefix == 0x000055AA) {
          din.readInt() // seq
          din.readInt() // cmd
          val len = din.readInt()
          if (len in 12..16384) {
            val body = ByteArray(len - 8)
            din.readFully(body)
            // Skip 4-byte retcode + optional 15-byte "3.3" header
            var sliceStart = if (body.size >= 4) 4 else 0
            if (body.size >= sliceStart + 15 &&
              body[sliceStart] == '3'.code.toByte() &&
              body[sliceStart + 1] == '.'.code.toByte()
            ) {
              sliceStart += 15
            }
            val encSlice = body.copyOfRange(sliceStart, body.size)
            if (encSlice.isNotEmpty() && encSlice.size % 16 == 0) {
              val decCipher = Cipher.getInstance("AES/ECB/PKCS5Padding")
              decCipher.init(Cipher.DECRYPT_MODE, keySpec)
              decodedResp = String(decCipher.doFinal(encSlice), Charsets.UTF_8)
            }
          }
        }
      } catch (_: Exception) {
        // Many Tuya v3.3 switches execute the relay change and close without payload
      }

      mapOf(
        "ok" to true,
        "response" to decodedResp,
        "message" to "Comando enviado a Tuya ($ip)"
      )
    } catch (e: Exception) {
      mapOf(
        "ok" to false,
        "message" to "Error al controlar Tuya ($ip:6668): ${e.message ?: "conexión rechazada"}"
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
      val prefix = rawPrefix.trim().trimEnd('.').ifEmpty {
        (wifiInfo["subnetPrefix"] as? String) ?: "192.168.1"
      }

      val wifiManager = ctx.getSystemService(Context.WIFI_SERVICE) as? WifiManager
      val multicastLock = wifiManager?.createMulticastLock("casavoz_wifi_discovery")?.apply {
        setReferenceCounted(false)
        try {
          acquire()
        } catch (_: Exception) {
        }
      }

      val hosts = ConcurrentHashMap<String, HostAccumulator>()
      val mdnsListeners = startMdnsDiscovery(ctx, hosts)
      val pool = Executors.newFixedThreadPool(64)

      try {
        val ssdpFuture = pool.submit {
          runSsdpDiscovery(hosts, 2400L)
        }

        val total = 254
        val scanned = AtomicInteger(0)
        val tasks = (1..254).map { octet ->
          Callable {
            val ip = "$prefix.$octet"
            probeSingleHostInSweep(ip, hosts)
            val done = scanned.incrementAndGet()
            if (done % 10 == 0 || done == total) {
              sendEvent(
                "onScanProgress",
                mapOf(
                  "scanned" to done,
                  "total" to total,
                  "found" to hosts.size
                )
              )
            }
          }
        }

        pool.invokeAll(tasks, 28, TimeUnit.SECONDS)
        try {
          ssdpFuture.get(1, TimeUnit.SECONDS)
        } catch (_: Exception) {
        }

        val arpMap = readArpMacMap()
        for ((ip, acc) in hosts) {
          val arpMac = arpMap[ip]
          if (!arpMac.isNullOrBlank() && acc.mac.isEmpty()) {
            acc.mac = arpMac
          }
        }
      } finally {
        for ((mgr, listener) in mdnsListeners) {
          try {
            mgr.stopServiceDiscovery(listener)
          } catch (_: Exception) {
          }
        }
        try {
          if (multicastLock?.isHeld == true) {
            multicastLock.release()
          }
        } catch (_: Exception) {
        }
        pool.shutdownNow()
      }

      hosts.values
        .sortedBy { it.ip.substringAfterLast('.').toIntOrNull() ?: 999 }
        .map { it.toMap() }
    }

    AsyncFunction("sendWakeOnLanAsync") { macAddress: String, broadcastIp: String ->
      executeWakeOnLan(macAddress, broadcastIp)
    }

    AsyncFunction("kasaCommandAsync") { ip: String, payloadJson: String ->
      executeKasaCommand(ip, payloadJson)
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
          "launched" to true,
          "method" to "gemini_launch_clipboard",
          "message" to "App de Gemini abierta (inventario Wi-Fi copiado al portapapeles listo para pegar)."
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
        "launched" to true,
        "method" to "share_chooser",
        "message" to "Selecciona la app de Gemini en el menú para compartir."
      )
    }
  }
}
