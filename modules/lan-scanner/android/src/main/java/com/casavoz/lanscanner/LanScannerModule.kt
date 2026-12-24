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
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.util.Collections
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentSkipListSet
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class LanScannerModule : Module() {

  private class HostAccumulator(val ip: String) {
    @Volatile var hostname: String = ""
    @Volatile var mdnsName: String = ""
    @Volatile var ssdpServer: String = ""
    @Volatile var ssdpLocation: String = ""
    @Volatile var latencyMs: Int = 0
    val openPorts = ConcurrentSkipListSet<Int>()
    val mdnsServices = ConcurrentSkipListSet<String>()

    fun toMap(): Map<String, Any> = mapOf(
      "ip" to ip,
      "hostname" to hostname,
      "openPorts" to openPorts.toList(),
      "mdnsServices" to mdnsServices.toList(),
      "mdnsName" to mdnsName,
      "ssdpServer" to ssdpServer,
      "ssdpLocation" to ssdpLocation,
      "latencyMs" to latencyMs
    )
  }

  companion object {
    private const val GEMINI_PACKAGE = "com.google.android.apps.bard"

    // Includes 53 (DNS on Wi-Fi routers), 80/443/8080/8443 (HTTP/HTTPS routers & hubs),
    // 8123 (Home Assistant), 6668/6669 (Tuya/Smart Life), 9999/20002 (Tapo/Kasa),
    // 8008/8009 (Chromecast/Nest), 8060 (Roku), 1400 (Sonos), 1883 (MQTT), 554 (Cameras),
    // 22 (SSH), 445 (PC/Mac), 62078 (iPhone/iPad)
    private val SCAN_PORTS = intArrayOf(
      53, 80, 443, 8080, 8123, 6668, 9999, 20002, 8008, 8009, 8060, 1400, 1883, 554, 445, 62078
    )

    private val SINGLE_IP_PORTS = intArrayOf(
      53, 80, 443, 8080, 8443, 8123, 6668, 6669, 9999, 20002, 8008, 8009, 8060, 1400, 1883, 554, 22, 139, 445, 62078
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
      "_spotify-connect._tcp.",
      "_airplay._tcp.",
      "_ipp._tcp."
    )
  }

  private fun getContext(): Context {
    return appContext.reactContext ?: throw IllegalStateException("React context unavailable")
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
      val queries = listOf("ssdp:all", "upnp:rootdevice")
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
      if (addr.isReachable(220)) {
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
        sock.connect(InetSocketAddress(ip, port), 130)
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

    val pool = Executors.newFixedThreadPool(22)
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

    val acc = HostAccumulator(ip)
    acc.hostname = hostname
    acc.openPorts.addAll(openPorts)
    acc.latencyMs = if (bestLatency < 9999) bestLatency else 18
    return acc.toMap()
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
          runSsdpDiscovery(hosts, 2200L)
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

        pool.invokeAll(tasks, 25, TimeUnit.SECONDS)
        try {
          ssdpFuture.get(1, TimeUnit.SECONDS)
        } catch (_: Exception) {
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
