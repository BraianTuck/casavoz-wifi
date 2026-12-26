import ExpoModulesCore
import Foundation
import Darwin
import UIKit

public class LanScannerModule: Module {

  private static let probePorts: [UInt16] = [
    53, 80, 443, 3000, 3001, 6668, 8001, 8002, 8008, 8009, 8060, 8080, 8081, 8443, 8123, 9999, 20002, 1400, 1883, 554, 22, 445, 62078
  ]

  private func detectWifiInfo() -> [String: Any] {
    var localIp = ""
    var isWifi = false
    var ifaddr: UnsafeMutablePointer<ifaddrs>?

    if getifaddrs(&ifaddr) == 0, let firstAddr = ifaddr {
      var ptr: UnsafeMutablePointer<ifaddrs>? = firstAddr
      while let current = ptr {
        let interface = current.pointee
        let addrFamily = interface.ifa_addr.pointee.sa_family
        if addrFamily == UInt8(AF_INET) {
          let name = String(cString: interface.ifa_name)
          var hostname = [CChar](repeating: 0, count: Int(NI_MAXHOST))
          getnameinfo(
            interface.ifa_addr,
            socklen_t(interface.ifa_addr.pointee.sa_len),
            &hostname,
            socklen_t(hostname.count),
            nil,
            socklen_t(0),
            NI_NUMERICHOST
          )
          let address = String(cString: hostname)
          if name == "en0" && !address.hasPrefix("169.254.") {
            localIp = address
            isWifi = true
            break
          } else if localIp.isEmpty && (address.hasPrefix("192.168.") || address.hasPrefix("10.") || address.hasPrefix("172.")) {
            localIp = address
          }
        }
        ptr = interface.ifa_next
      }
      freeifaddrs(firstAddr)
    }

    let parts = localIp.split(separator: ".")
    let prefix = parts.count == 4 ? "\(parts[0]).\(parts[1]).\(parts[2])" : "192.168.1"
    return [
      "ip": localIp.isEmpty ? "0.0.0.0" : localIp,
      "subnetPrefix": prefix,
      "gateway": "\(prefix).1",
      "isWifi": isWifi
    ]
  }

  private func tcpConnectProbe(ip: String, port: UInt16, timeoutMs: Int32) -> Bool {
    let sock = socket(AF_INET, SOCK_STREAM, 0)
    if sock < 0 { return false }
    defer { close(sock) }

    let flags = fcntl(sock, F_GETFL, 0)
    _ = fcntl(sock, F_SETFL, flags | O_NONBLOCK)

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    guard inet_pton(AF_INET, ip, &addr.sin_addr) == 1 else { return false }

    let res = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        connect(sock, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }

    if res == 0 { return true }
    if errno != EINPROGRESS { return false }

    var pfd = pollfd(fd: sock, events: Int16(POLLOUT), revents: 0)
    let pollRes = poll(&pfd, 1, timeoutMs)
    if pollRes <= 0 { return false }

    var soError: Int32 = 0
    var len = socklen_t(MemoryLayout<Int32>.size)
    getsockopt(sock, SOL_SOCKET, SO_ERROR, &soError, &len)
    return soError == 0
  }

  private func reverseDns(ip: String) -> String {
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    guard inet_pton(AF_INET, ip, &addr.sin_addr) == 1 else { return "" }

    var hostBuffer = [CChar](repeating: 0, count: Int(NI_MAXHOST))
    let result = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        getnameinfo($0, socklen_t(MemoryLayout<sockaddr_in>.size), &hostBuffer, socklen_t(hostBuffer.count), nil, 0, 0)
      }
    }
    if result == 0 {
      let resolved = String(cString: hostBuffer)
      if resolved != ip { return resolved }
    }
    return ""
  }

  private func sendWakeOnLan(rawMac: String, broadcastIp: String) -> [String: Any] {
    let hex = rawMac.filter { $0.isHexDigit }
    guard hex.count == 12 else {
      return ["ok": false, "message": "MAC inválida: \(rawMac)"]
    }
    var macBytes = [UInt8]()
    var idx = hex.startIndex
    for _ in 0..<6 {
      let next = hex.index(idx, offsetBy: 2)
      if let b = UInt8(hex[idx..<next], radix: 16) {
        macBytes.append(b)
      }
      idx = next
    }
    guard macBytes.count == 6 else {
      return ["ok": false, "message": "MAC inválida"]
    }
    var packet = [UInt8](repeating: 0xFF, count: 6)
    for _ in 0..<16 {
      packet.append(contentsOf: macBytes)
    }

    let sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
    if sock < 0 {
      return ["ok": false, "message": "No se pudo abrir socket UDP"]
    }
    defer { close(sock) }
    var yes: Int32 = 1
    setsockopt(sock, SOL_SOCKET, SO_BROADCAST, &yes, socklen_t(MemoryLayout<Int32>.size))

    let targetIp = broadcastIp.isEmpty ? "255.255.255.255" : broadcastIp
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = UInt16(9).bigEndian
    _ = inet_pton(AF_INET, targetIp, &addr.sin_addr)

    let sent = packet.withUnsafeBytes { bufPtr in
      withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
          sendto(sock, bufPtr.baseAddress, packet.count, 0, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
      }
    }
    return [
      "ok": sent > 0,
      "message": sent > 0 ? "Wake-on-LAN enviado a \(rawMac)" : "Error enviando paquete UDP"
    ]
  }

  public func definition() -> ModuleDefinition {
    Name("LanScanner")

    Events("onHostFound", "onScanProgress")

    AsyncFunction("getWifiInfoAsync") { () -> [String: Any] in
      return self.detectWifiInfo()
    }

    AsyncFunction("probeIpAsync") { (rawIp: String, customPort: Int) -> [String: Any]? in
      let ip = rawIp.trimmingCharacters(in: .whitespacesAndNewlines)
      var ports = Self.probePorts
      if customPort > 0 && customPort <= 65535 {
        let cp = UInt16(customPort)
        if !ports.contains(cp) {
          ports.insert(cp, at: 0)
        }
      }
      let started = Date()
      var openPorts: [Int] = []
      for port in ports {
        if self.tcpConnectProbe(ip: ip, port: port, timeoutMs: 650) {
          openPorts.append(Int(port))
        }
      }
      if openPorts.isEmpty {
        return nil
      }
      let latency = max(1, Int(Date().timeIntervalSince(started) * 1000) / max(1, openPorts.count))
      return [
        "ip": ip,
        "hostname": self.reverseDns(ip: ip),
        "mac": "",
        "openPorts": openPorts,
        "mdnsServices": [String](),
        "mdnsName": "",
        "ssdpServer": "",
        "ssdpLocation": "",
        "latencyMs": latency
      ]
    }

    AsyncFunction("scanLanAsync") { (rawPrefix: String) -> [[String: Any]] in
      let wifi = self.detectWifiInfo()
      let cleanPrefix = rawPrefix.trimmingCharacters(in: CharacterSet(charactersIn: ". "))
      let prefix = cleanPrefix.isEmpty ? (wifi["subnetPrefix"] as? String ?? "192.168.1") : cleanPrefix

      let lock = NSLock()
      var foundHosts: [String: [String: Any]] = [:]
      var scannedCount = 0
      let total = 254
      let batchSize = 24

      for batchStart in stride(from: 1, through: total, by: batchSize) {
        let batchEnd = min(total, batchStart + batchSize - 1)
        let count = batchEnd - batchStart + 1

        DispatchQueue.concurrentPerform(iterations: count) { idx in
          let octet = batchStart + idx
          let ip = "\(prefix).\(octet)"
          let started = Date()
          var openPorts: [Int] = []

          for port in Self.probePorts {
            if self.tcpConnectProbe(ip: ip, port: port, timeoutMs: 130) {
              openPorts.append(Int(port))
            }
          }

          lock.lock()
          scannedCount += 1
          let currentScanned = scannedCount
          lock.unlock()

          if !openPorts.isEmpty {
            let latency = max(1, Int(Date().timeIntervalSince(started) * 1000) / max(1, openPorts.count))
            let hostname = self.reverseDns(ip: ip)
            let entry: [String: Any] = [
              "ip": ip,
              "hostname": hostname,
              "mac": "",
              "openPorts": openPorts,
              "mdnsServices": [String](),
              "mdnsName": "",
              "ssdpServer": "",
              "ssdpLocation": "",
              "latencyMs": latency
            ]
            lock.lock()
            foundHosts[ip] = entry
            lock.unlock()
            self.sendEvent("onHostFound", entry)
          }

          if currentScanned % 12 == 0 || currentScanned == total {
            lock.lock()
            let foundNow = foundHosts.count
            lock.unlock()
            self.sendEvent("onScanProgress", [
              "scanned": currentScanned,
              "total": total,
              "found": foundNow
            ])
          }
        }
      }

      return foundHosts.values.sorted {
        let a = Int(($0["ip"] as? String ?? "").split(separator: ".").last ?? "999") ?? 999
        let b = Int(($1["ip"] as? String ?? "").split(separator: ".").last ?? "999") ?? 999
        return a < b
      }
    }

    AsyncFunction("sendWakeOnLanAsync") { (macAddress: String, broadcastIp: String) -> [String: Any] in
      return self.sendWakeOnLan(rawMac: macAddress, broadcastIp: broadcastIp)
    }

    AsyncFunction("kasaCommandAsync") { (_: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control TCP Kasa requiere motor Android."]
    }

    AsyncFunction("wizCommandAsync") { (_: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control UDP WiZ disponible en Android."]
    }

    AsyncFunction("greeAcCommandAsync") { (_: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control UDP Aire Acondicionado disponible en Android."]
    }

    AsyncFunction("yeelightCommandAsync") { (_: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control TCP Yeelight disponible en Android."]
    }

    AsyncFunction("sonySimpleIpCommandAsync") { (_: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control TCP Sony disponible en Android."]
    }

    AsyncFunction("goveeCommandAsync") { (_: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control UDP Govee disponible en Android."]
    }

    AsyncFunction("lifxCommandAsync") { (_: String, _: Bool, _: Int) -> [String: Any] in
      return ["ok": false, "message": "Control UDP LIFX disponible en Android."]
    }

    AsyncFunction("samsungTvCommandAsync") { (_: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control TLS Samsung requiere Android o WebSocket ws://:8001."]
    }

    AsyncFunction("lgWebOsCommandAsync") { (_: String, _: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control TLS LG WebOS requiere Android o WebSocket ws://:3000."]
    }

    AsyncFunction("tuyaLocalCommandAsync") { (_: String, _: String, _: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control Tuya TCP local disponible en Android."]
    }

    AsyncFunction("tuyaFetchCloudKeysAsync") { (_: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Sincronización Tuya disponible en Android."]
    }

    AsyncFunction("tuyaCloudCommandAsync") { (_: String, _: String, _: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control Tuya disponible en Android."]
    }

    AsyncFunction("tapoCommandAsync") { (_: String, _: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control local Tapo KLAP disponible en Android."]
    }

    AsyncFunction("miioCommandAsync") { (_: String, _: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control UDP Xiaomi miIO disponible en Android."]
    }

    AsyncFunction("mideaAcCommandAsync") { (_: String, _: String, _: String, _: String, _: Bool, _: Int, _: Int) -> [String: Any] in
      return ["ok": false, "message": "Control TCP Midea disponible en Android."]
    }

    AsyncFunction("mideaAcSmartCommandAsync") { (_: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control TCP Midea disponible en Android."]
    }

    AsyncFunction("mideaAccountSyncAsync") { (_: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Sincronización Midea disponible en Android."]
    }

    AsyncFunction("tuyaQrStartAsync") { (_: String) -> [String: Any] in
      return ["ok": false, "message": "Vinculación QR Smart Life disponible en Android."]
    }

    AsyncFunction("tuyaQrPollAsync") { (_: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Vinculación QR Smart Life disponible en Android."]
    }

    AsyncFunction("tuyaSharingSyncAsync") { (_: String) -> [String: Any] in
      return ["ok": false, "message": "Sincronización Smart Life disponible en Android."]
    }

    AsyncFunction("tuyaSharingCommandAsync") { (_: String, _: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Control Smart Life disponible en Android."]
    }

    AsyncFunction("openSmartLifeAppAsync") { () -> [String: Any] in
      return ["ok": false, "message": "Disponible en Android."]
    }

    AsyncFunction("xiaomiQrStartAsync") { () -> [String: Any] in
      return ["ok": false, "message": "Vinculación Xiaomi disponible en Android."]
    }

    AsyncFunction("xiaomiQrPollAsync") { (_: String) -> [String: Any] in
      return ["ok": false, "message": "Vinculación Xiaomi disponible en Android."]
    }

    AsyncFunction("xiaomiPasswordSyncAsync") { (_: String, _: String) -> [String: Any] in
      return ["ok": false, "message": "Vinculación Xiaomi disponible en Android."]
    }

    AsyncFunction("isGeminiAppInstalledAsync") { () -> Bool in
      var installed = false
      DispatchQueue.main.sync {
        if let url = URL(string: "googlelegion://") ?? URL(string: "googleapp://") {
          installed = UIApplication.shared.canOpenURL(url)
        }
      }
      return installed
    }

    AsyncFunction("openGeminiVoiceOverlayAsync") { () -> [String: Any] in
      DispatchQueue.main.async {
        if let url = URL(string: "https://gemini.google.com/app") {
          UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
      }
      return [
        "launched": true,
        "method": "ios_gemini_universal_link",
        "message": "Abriendo tu app de Gemini."
      ]
    }

    AsyncFunction("sendToGeminiAppAsync") { (prompt: String) -> [String: Any] in
      DispatchQueue.main.async {
        UIPasteboard.general.string = prompt
        if let url = URL(string: "https://gemini.google.com/app") {
          UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
      }
      return [
        "launched": true,
        "method": "ios_gemini_pasteboard",
        "message": "App de Gemini abierta (inventario Wi-Fi copiado al portapapeles listo para pegar)."
      ]
    }
  }
}
