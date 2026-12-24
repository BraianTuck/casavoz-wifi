import { Platform } from 'react-native';
import * as Network from 'expo-network';
import LanScannerModule, { NativeLanHost } from '../../modules/lan-scanner';
import { DeviceCategory, DeviceCommand, SmartDevice, WifiScanProgress } from '../types/devices';

export interface LocalNetworkInfo {
  ip: string;
  gateway: string;
  subnetPrefix: string;
  isWifi: boolean;
  nativeEngine: boolean;
}

export type ParsedManualInput =
  | { kind: 'host'; ip: string; port: number }
  | { kind: 'subnet'; subnetPrefix: string }
  | { kind: 'ssid_or_invalid'; raw: string };

/**
 * Parses user input from the "+ IP" modal:
 * - Full URLs like "http://192.168.1.50:8123/" -> host 192.168.1.50, port 8123
 * - Single IPs like "192.168.1.1" -> host 192.168.1.1, port 0
 * - Subnets like "192.168.1", "192.168.1.", "192.168.1.0", "192.168.0.0/24" -> subnet 192.168.x
 * - Non-IP text (like a Wi-Fi SSID name "MiWifi") -> ssid_or_invalid
 */
export function parseManualNetworkInput(rawInput: string): ParsedManualInput {
  let clean = rawInput.trim();
  if (!clean) return { kind: 'ssid_or_invalid', raw: rawInput };

  clean = clean.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();

  // Check CIDR e.g. 192.168.1.0/24
  const cidrMatch = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}\/\d{1,2}$/);
  if (cidrMatch) {
    return {
      kind: 'subnet',
      subnetPrefix: `${cidrMatch[1]}.${cidrMatch[2]}.${cidrMatch[3]}`,
    };
  }

  // Extract optional :port
  let customPort = 0;
  if (clean.includes(':')) {
    const [hostPart, portPart] = clean.split(':');
    clean = hostPart.trim();
    const parsedPort = parseInt(portPart, 10);
    if (!Number.isNaN(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
      customPort = parsedPort;
    }
  }

  // 3-octet subnet prefix like "192.168.1" or "192.168.1."
  const threeOctet = clean.replace(/\.$/, '').match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (threeOctet) {
    const nums = [threeOctet[1], threeOctet[2], threeOctet[3]].map(Number);
    if (nums.every((n) => n >= 0 && n <= 255)) {
      return {
        kind: 'subnet',
        subnetPrefix: `${nums[0]}.${nums[1]}.${nums[2]}`,
      };
    }
  }

  // 4-octet IPv4
  const fourOctet = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (fourOctet) {
    const nums = [fourOctet[1], fourOctet[2], fourOctet[3], fourOctet[4]].map(Number);
    if (nums.every((n) => n >= 0 && n <= 255)) {
      if (nums[3] === 0 || nums[3] === 255) {
        return {
          kind: 'subnet',
          subnetPrefix: `${nums[0]}.${nums[1]}.${nums[2]}`,
        };
      }
      return {
        kind: 'host',
        ip: `${nums[0]}.${nums[1]}.${nums[2]}.${nums[3]}`,
        port: customPort,
      };
    }
  }

  return { kind: 'ssid_or_invalid', raw: rawInput.trim() };
}

export async function detectLocalNetworkInfo(): Promise<LocalNetworkInfo> {
  if (LanScannerModule) {
    try {
      const nativeInfo = await LanScannerModule.getWifiInfoAsync();
      if (nativeInfo && nativeInfo.ip && nativeInfo.ip !== '0.0.0.0') {
        return {
          ip: nativeInfo.ip,
          gateway: nativeInfo.gateway || `${nativeInfo.subnetPrefix}.1`,
          subnetPrefix: nativeInfo.subnetPrefix || '192.168.1',
          isWifi: nativeInfo.isWifi,
          nativeEngine: true,
        };
      }
    } catch {
      // fall back to expo-network
    }
  }

  try {
    const [ip, state] = await Promise.all([
      Network.getIpAddressAsync(),
      Network.getNetworkStateAsync(),
    ]);

    const isPrivateIpv4 = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(ip || '');
    const subnetPrefix = isPrivateIpv4 ? ip.split('.').slice(0, 3).join('.') : '192.168.1';

    return {
      ip: isPrivateIpv4
        ? ip
        : Platform.OS === 'web'
        ? 'Vista previa web en la nube'
        : ip || '0.0.0.0',
      gateway: `${subnetPrefix}.1`,
      subnetPrefix,
      isWifi: state.type === Network.NetworkStateType.WIFI,
      nativeEngine: Boolean(LanScannerModule),
    };
  } catch {
    return {
      ip: '0.0.0.0',
      gateway: '192.168.1.1',
      subnetPrefix: '192.168.1',
      isWifi: false,
      nativeEngine: Boolean(LanScannerModule),
    };
  }
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  options?: RequestInit
): Promise<{ response: Response; latencyMs: number } | null> {
  const controller = new AbortController();
  const started = Date.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return { response, latencyMs: Date.now() - started };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function extractXmlTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, 'i'));
  return match ? match[1].trim() : null;
}

async function classifyNativeLanHost(host: NativeLanHost): Promise<SmartDevice> {
  const ip = host.ip;
  const ports = new Set<number>(host.openPorts || []);
  const mdns = (host.mdnsServices || []).map((s) => s.toLowerCase());
  const ssdpLower = `${host.ssdpServer || ''} ${host.ssdpLocation || ''}`.toLowerCase();
  const hostLabel = host.mdnsName || host.hostname || '';

  // 1. Roku Smart TV (:8060)
  if (ports.has(8060) || ssdpLower.includes('roku')) {
    const rokuRes = await fetchWithTimeout(`http://${ip}:8060/query/device-info`, 900);
    if (rokuRes && rokuRes.response.ok) {
      try {
        const xml = await rokuRes.response.text();
        const friendly =
          extractXmlTag(xml, 'user-device-name') ||
          extractXmlTag(xml, 'friendly-device-name') ||
          hostLabel ||
          `Roku TV (${ip})`;
        const model = extractXmlTag(xml, 'model-name') || 'Roku Smart TV';
        const powerMode = extractXmlTag(xml, 'power-mode') || 'PowerOn';
        return {
          id: `roku:${ip}`,
          name: friendly,
          room: 'Wi‑Fi Directo',
          category: 'tv',
          protocol: 'roku',
          ip,
          port: 8060,
          openPorts: Array.from(ports),
          hostname: host.hostname,
          discoverySource: 'Nativo TCP/SSDP :8060',
          manufacturer: extractXmlTag(xml, 'vendor-name') || 'Roku',
          model,
          online: true,
          isOn: powerMode.toLowerCase() !== 'displayoff' && powerMode.toLowerCase() !== 'headless',
          sources: ['Home', 'Netflix', 'YouTube', 'Disney+', 'Spotify'],
          latencyMs: host.latencyMs || rokuRes.latencyMs,
          controllable: true,
        };
      } catch {
        // fall through
      }
    }
  }

  // 2. Shelly Smart Plug / Relay (:80 or _shelly._tcp.)
  if (mdns.some((s) => s.includes('shelly')) || ports.has(80)) {
    const shellyRes = await fetchWithTimeout(`http://${ip}/rpc/Shelly.GetDeviceInfo`, 700);
    if (shellyRes && shellyRes.response.ok) {
      try {
        const info = await shellyRes.response.json();
        if (info && (info.app || info.model || info.id)) {
          const st = await fetchWithTimeout(`http://${ip}/rpc/Switch.GetStatus?id=0`, 600);
          const stJson = st && st.response.ok ? await st.response.json() : null;
          return {
            id: `shelly:${ip}`,
            name: info.name || hostLabel || `Shelly (${ip})`,
            room: 'Wi‑Fi Directo',
            category: 'switch',
            protocol: 'shelly',
            ip,
            port: 80,
            openPorts: Array.from(ports),
            hostname: host.hostname,
            discoverySource: 'mDNS / HTTP Shelly',
            manufacturer: 'Shelly',
            model: info.model || info.app || 'Shelly Wi‑Fi',
            online: true,
            isOn: Boolean(stJson?.output),
            powerWatts: typeof stJson?.apower === 'number' ? Math.round(stJson.apower) : undefined,
            latencyMs: host.latencyMs || shellyRes.latencyMs,
            controllable: true,
          };
        }
      } catch {
        // fall through
      }
    }
  }

  // 3. Chromecast / Google Nest / Android TV (:8008, :8009, _googlecast._tcp.)
  if (ports.has(8008) || ports.has(8009) || mdns.some((s) => s.includes('googlecast'))) {
    let castName = host.mdnsName || host.hostname || `Google Cast (${ip})`;
    let castModel = 'Chromecast / Google Nest';
    const castRes = await fetchWithTimeout(`http://${ip}:8008/setup/eureka_info`, 750);
    if (castRes && castRes.response.ok) {
      try {
        const info = await castRes.response.json();
        if (info?.name) castName = info.name;
        if (info?.model_name) castModel = info.model_name;
      } catch {
        // ignore
      }
    }
    const lowerM = `${castName} ${castModel}`.toLowerCase();
    const isSpeaker =
      lowerM.includes('nest') || lowerM.includes('home') || lowerM.includes('mini') || lowerM.includes('audio');
    return {
      id: `cast:${ip}`,
      name: castName,
      room: 'Wi‑Fi Real',
      category: isSpeaker ? 'speaker' : 'tv',
      protocol: 'chromecast',
      ip,
      port: 8009,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'mDNS Google Cast',
      manufacturer: 'Google',
      model: castModel,
      online: true,
      isOn: true,
      latencyMs: host.latencyMs,
      controllable: false,
    };
  }

  // 4. Home Assistant Hub (:8123 or _home-assistant._tcp.)
  if (ports.has(8123) || mdns.some((s) => s.includes('home-assistant'))) {
    return {
      id: `ha_hub:${ip}`,
      name: hostLabel || `Home Assistant Hub (${ip})`,
      room: 'Red Wi‑Fi',
      category: 'network',
      protocol: 'lan_http',
      ip,
      port: 8123,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'mDNS / TCP :8123',
      manufacturer: 'Home Assistant',
      model: 'Hub Domótico Local',
      online: true,
      isOn: true,
      latencyMs: host.latencyMs,
      controllable: false,
    };
  }

  // 5. Tuya / Smart Life Local Wi-Fi Device (:6668 / :6669)
  if (ports.has(6668) || ports.has(6669)) {
    return {
      id: `tuya:${ip}`,
      name: hostLabel || `Dispositivo Tuya / Smart Life (${ip})`,
      room: 'Wi‑Fi Real',
      category: 'light',
      protocol: 'tuya_lan',
      ip,
      port: 6668,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'TCP Tuya :6668',
      manufacturer: 'Tuya / Smart Life',
      model: 'IoT Wi‑Fi (Vincúlalo vía Home Assistant)',
      online: true,
      isOn: true,
      latencyMs: host.latencyMs,
      controllable: false,
    };
  }

  // 6. TP-Link Tapo / Kasa Smart Bulb or Plug (:9999 / :20002)
  if (ports.has(9999) || ports.has(20002)) {
    return {
      id: `tapo:${ip}`,
      name: hostLabel || `TP-Link Tapo / Kasa (${ip})`,
      room: 'Wi‑Fi Real',
      category: 'switch',
      protocol: 'tapo_lan',
      ip,
      port: ports.has(9999) ? 9999 : 20002,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'TCP Tapo/Kasa',
      manufacturer: 'TP-Link',
      model: 'Tapo / Kasa Smart Wi‑Fi',
      online: true,
      isOn: true,
      latencyMs: host.latencyMs,
      controllable: false,
    };
  }

  // 7. SSDP / UPnP XML Description (Samsung TV, LG WebOS TV, Sony Bravia, Hue Bridge, Routers, DLNA)
  if (host.ssdpLocation) {
    const xmlRes = await fetchWithTimeout(host.ssdpLocation, 900);
    if (xmlRes && xmlRes.response.ok) {
      try {
        const xml = await xmlRes.response.text();
        const friendly = extractXmlTag(xml, 'friendlyName');
        const manufacturer = extractXmlTag(xml, 'manufacturer') || 'UPnP Wi‑Fi';
        const modelName = extractXmlTag(xml, 'modelName') || host.ssdpServer || 'UPnP';
        const combined = `${friendly || ''} ${manufacturer} ${modelName}`.toLowerCase();
        const isTv =
          combined.includes('tv') ||
          combined.includes('samsung') ||
          combined.includes('lg') ||
          combined.includes('webos') ||
          combined.includes('bravia') ||
          combined.includes('philips');
        const isSpeaker =
          combined.includes('sonos') || combined.includes('speaker') || combined.includes('audio');

        return {
          id: `upnp:${ip}`,
          name: friendly || hostLabel || `${manufacturer} (${ip})`,
          room: 'Wi‑Fi Real',
          category: isTv ? 'tv' : isSpeaker ? 'speaker' : 'network',
          protocol: isTv ? 'upnp_tv' : 'lan_host',
          ip,
          openPorts: Array.from(ports),
          hostname: host.hostname,
          discoverySource: 'SSDP / UPnP',
          manufacturer,
          model: modelName,
          online: true,
          isOn: true,
          latencyMs: host.latencyMs,
          controllable: false,
        };
      } catch {
        // fall through
      }
    }
  }

  // 8. Routers (:53 DNS or .1/.254), Sonos (:1400), Matter/HomeKit, ESPHome, Cameras (:554), Apple (:62078), PCs (:445)
  let category: DeviceCategory = 'network';
  let manufacturer = 'Dispositivo en Wi‑Fi';
  let model = ports.size > 0 ? `Puertos: ${Array.from(ports).join(', ')}` : 'Activo en LAN';
  let friendlyName = hostLabel || `Dispositivo Wi‑Fi (${ip})`;

  if (ports.has(53) || ip.endsWith('.1') || ip.endsWith('.254')) {
    manufacturer = 'Router / Gateway Wi‑Fi';
    model = ports.size > 0 ? `DNS/Admin (${Array.from(ports).join(', ')})` : 'Gateway Local';
    friendlyName = hostLabel || `Router Wi‑Fi (${ip})`;
  } else if (ports.has(1400) || mdns.some((s) => s.includes('spotify'))) {
    category = 'speaker';
    manufacturer = 'Parlante Smart Wi‑Fi';
    friendlyName = hostLabel || `Parlante Wi‑Fi (${ip})`;
  } else if (mdns.some((s) => s.includes('matter') || s.includes('hap'))) {
    category = 'switch';
    manufacturer = 'Matter / HomeKit';
    friendlyName = hostLabel || `Accesorio Smart (${ip})`;
  } else if (mdns.some((s) => s.includes('esphome'))) {
    category = 'switch';
    manufacturer = 'ESPHome';
    friendlyName = hostLabel || `Nodo ESPHome (${ip})`;
  } else if (ports.has(554)) {
    manufacturer = 'Cámara IP Wi‑Fi';
    model = 'Stream RTSP :554';
    friendlyName = hostLabel || `Cámara Wi‑Fi (${ip})`;
  } else if (ports.has(62078) || mdns.some((s) => s.includes('airplay'))) {
    manufacturer = 'Apple';
    model = 'iPhone / iPad / Apple TV';
    friendlyName = hostLabel || `Dispositivo Apple (${ip})`;
  } else if (ports.has(445) || ports.has(139)) {
    manufacturer = 'PC / Laptop';
    model = 'Windows / Mac SMB';
    friendlyName = hostLabel || `Computadora (${ip})`;
  }

  return {
    id: `lan:${ip}`,
    name: friendlyName,
    room: 'Wi‑Fi Real',
    category,
    protocol: 'lan_host',
    ip,
    openPorts: Array.from(ports),
    hostname: host.hostname,
    discoverySource: mdns.length > 0 ? 'mDNS + TCP' : 'TCP / Ping Nativo',
    manufacturer,
    model,
    online: true,
    isOn: true,
    latencyMs: host.latencyMs,
    controllable: false,
  };
}

/**
 * Probes a single IP address using:
 * 1. Native Kotlin/Swift `probeIpAsync` (tests 20 TCP ports including DNS :53, HTTPS :443, Tuya :6668, Tapo :9999 + ICMP ping)
 * 2. Fallback HTTP probe when running in Expo Go / Web
 */
export async function probeHostIp(
  cleanIp: string,
  timeoutMs = 950,
  customPort = 0
): Promise<SmartDevice[]> {
  if (LanScannerModule) {
    try {
      const nativeHost = await LanScannerModule.probeIpAsync(cleanIp, customPort);
      if (nativeHost) {
        const dev = await classifyNativeLanHost(nativeHost);
        return [dev];
      }
    } catch {
      // fall back to HTTP probe
    }
  }

  const host: NativeLanHost = {
    ip: cleanIp,
    hostname: '',
    openPorts: [],
    mdnsServices: [],
    mdnsName: '',
    ssdpServer: '',
    ssdpLocation: '',
    latencyMs: 0,
  };

  const probes = [
    fetchWithTimeout(`http://${cleanIp}/rpc/Shelly.GetDeviceInfo`, timeoutMs),
    fetchWithTimeout(`http://${cleanIp}:8060/query/device-info`, timeoutMs),
    fetchWithTimeout(`http://${cleanIp}:8008/setup/eureka_info`, timeoutMs),
    fetchWithTimeout(`http://${cleanIp}:8123/manifest.json`, timeoutMs),
    fetchWithTimeout(`http://${cleanIp}/`, timeoutMs),
    customPort > 0 ? fetchWithTimeout(`http://${cleanIp}:${customPort}/`, timeoutMs) : Promise.resolve(null),
  ];

  const [shellyRes, rokuRes, castRes, haRes, port80Res, customRes] = await Promise.all(probes);

  if (shellyRes) host.openPorts.push(80);
  if (rokuRes) host.openPorts.push(8060);
  if (castRes) host.openPorts.push(8008);
  if (haRes) host.openPorts.push(8123);
  if (port80Res && !host.openPorts.includes(80)) host.openPorts.push(80);
  if (customRes && customPort > 0 && !host.openPorts.includes(customPort)) {
    host.openPorts.push(customPort);
  }

  if (host.openPorts.length === 0) {
    return [];
  }

  host.latencyMs =
    shellyRes?.latencyMs ||
    rokuRes?.latencyMs ||
    castRes?.latencyMs ||
    haRes?.latencyMs ||
    port80Res?.latencyMs ||
    customRes?.latencyMs ||
    20;

  const classified = await classifyNativeLanHost(host);
  return [classified];
}

export async function scanLocalWifiSubnet(
  subnetPrefix: string,
  onProgress?: (progress: WifiScanProgress, newlyFound: SmartDevice[]) => void,
  abortSignal?: AbortSignal
): Promise<SmartDevice[]> {
  const netInfo = await detectLocalNetworkInfo();
  const cleanPrefix = (subnetPrefix || netInfo.subnetPrefix || '192.168.1')
    .trim()
    .replace(/\.$/, '');

  if (LanScannerModule) {
    const discoveredMap = new Map<string, SmartDevice>();
    const pendingClassification: Promise<void>[] = [];

    const hostSub = LanScannerModule.addListener('onHostFound', (rawHost: NativeLanHost) => {
      if (abortSignal?.aborted) return;
      const task = classifyNativeLanHost(rawHost).then((device) => {
        discoveredMap.set(device.id, device);
        onProgress?.(
          {
            scanning: true,
            scannedCount: 0,
            totalCount: 254,
            foundCount: discoveredMap.size,
            localIp: netInfo.ip,
            gatewayIp: netInfo.gateway,
            subnetPrefix: cleanPrefix,
            nativeEngine: true,
          },
          [device]
        );
      });
      pendingClassification.push(task);
    });

    const progSub = LanScannerModule.addListener('onScanProgress', (ev) => {
      if (abortSignal?.aborted) return;
      onProgress?.(
        {
          scanning: ev.scanned < ev.total,
          scannedCount: ev.scanned,
          totalCount: ev.total,
          foundCount: Math.max(ev.found, discoveredMap.size),
          localIp: netInfo.ip,
          gatewayIp: netInfo.gateway,
          subnetPrefix: cleanPrefix,
          nativeEngine: true,
        },
        []
      );
    });

    try {
      const finalHosts = await LanScannerModule.scanLanAsync(cleanPrefix);
      await Promise.allSettled(pendingClassification);
      for (const h of finalHosts) {
        const hasAny = Array.from(discoveredMap.values()).some((d) => d.ip === h.ip);
        if (!hasAny) {
          const dev = await classifyNativeLanHost(h);
          discoveredMap.set(dev.id, dev);
        }
      }
    } finally {
      hostSub.remove();
      progSub.remove();
    }

    const finalDevices = Array.from(discoveredMap.values());
    onProgress?.(
      {
        scanning: false,
        scannedCount: 254,
        totalCount: 254,
        foundCount: finalDevices.length,
        localIp: netInfo.ip,
        gatewayIp: netInfo.gateway,
        subnetPrefix: cleanPrefix,
        nativeEngine: true,
      },
      finalDevices
    );
    return finalDevices;
  }

  // Fallback HTTP Probe Sweep (Web / Expo Go)
  const hosts: string[] = [`${cleanPrefix}.1`, `${cleanPrefix}.254`];
  for (let i = 2; i <= 253; i++) {
    hosts.push(`${cleanPrefix}.${i}`);
  }

  const allFound: SmartDevice[] = [];
  const batchSize = 24;
  let scannedCount = 0;

  for (let i = 0; i < hosts.length; i += batchSize) {
    if (abortSignal?.aborted) break;
    const slice = hosts.slice(i, i + batchSize);
    const results = await Promise.all(slice.map((ip) => probeHostIp(ip, 500)));
    const batchFound = results.flat();
    if (batchFound.length > 0) {
      allFound.push(...batchFound);
    }
    scannedCount += slice.length;
    onProgress?.(
      {
        scanning: scannedCount < hosts.length,
        scannedCount,
        totalCount: hosts.length,
        foundCount: allFound.length,
        localIp: netInfo.ip,
        gatewayIp: netInfo.gateway,
        subnetPrefix: cleanPrefix,
        nativeEngine: false,
      },
      batchFound
    );
  }

  return allFound;
}

const ROKU_APP_IDS: Record<string, string> = {
  netflix: '12',
  youtube: '837',
  disney: '291097',
  'disney+': '291097',
  spotify: '22297',
  prime: '13',
};

export async function executeDirectWifiCommand(
  device: SmartDevice,
  cmd: DeviceCommand
): Promise<{ updatedPatch: Partial<SmartDevice>; summary: string }> {
  if (!device.ip) {
    throw new Error(`El dispositivo ${device.name} no tiene dirección IP configurada.`);
  }

  if (device.protocol === 'shelly') {
    const targetOn =
      cmd.command === 'turn_on'
        ? true
        : cmd.command === 'turn_off'
        ? false
        : !device.isOn;

    const gen2 = await fetchWithTimeout(
      `http://${device.ip}/rpc/Switch.Set?id=0&on=${targetOn}`,
      3000
    );
    if (!gen2 || !gen2.response.ok) {
      const gen1 = await fetchWithTimeout(
        `http://${device.ip}/relay/0?turn=${targetOn ? 'on' : 'off'}`,
        3000
      );
      if (!gen1 || !gen1.response.ok) {
        throw new Error(`Shelly en ${device.ip} no respondió al comando.`);
      }
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} (${device.ip}) ${targetOn ? 'encendido' : 'apagado'} vía Wi‑Fi directo`,
    };
  }

  if (device.protocol === 'roku') {
    let endpoint = '/keypress/Home';
    let patch: Partial<SmartDevice> = {};
    let label = 'Comando enviado';

    switch (cmd.command) {
      case 'turn_on':
        endpoint = '/keypress/PowerOn';
        patch = { isOn: true };
        label = 'Encendido';
        break;
      case 'turn_off':
        endpoint = '/keypress/PowerOff';
        patch = { isOn: false };
        label = 'Apagado';
        break;
      case 'toggle':
        endpoint = device.isOn ? '/keypress/PowerOff' : '/keypress/PowerOn';
        patch = { isOn: !device.isOn };
        label = device.isOn ? 'Apagado' : 'Encendido';
        break;
      case 'mute':
      case 'unmute':
        endpoint = '/keypress/VolumeMute';
        patch = { muted: !device.muted };
        label = 'Mute alternado';
        break;
      case 'media_play':
      case 'media_pause':
        endpoint = '/keypress/Play';
        label = 'Play/Pausa';
        break;
      case 'set_volume': {
        const current = device.volume ?? 25;
        const target = cmd.numericValue ?? current + 5;
        endpoint = target >= current ? '/keypress/VolumeUp' : '/keypress/VolumeDown';
        patch = { volume: target };
        label = 'Volumen ajustado';
        break;
      }
      case 'launch_app': {
        const appKey = (cmd.textValue || '').trim().toLowerCase();
        const appId = ROKU_APP_IDS[appKey];
        endpoint = appId ? `/launch/${appId}` : '/keypress/Home';
        patch = { isOn: true, appName: cmd.textValue || 'Home' };
        label = `Abriendo ${cmd.textValue || 'Home'}`;
        break;
      }
    }

    const res = await fetchWithTimeout(`http://${device.ip}:8060${endpoint}`, 3000, {
      method: 'POST',
    });
    if (!res || !res.response.ok) {
      throw new Error(`Roku TV en ${device.ip}:8060 no respondió.`);
    }
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label}`,
    };
  }

  throw new Error(
    `${device.name} (${device.ip}) fue detectado en tu Wi‑Fi (${device.manufacturer || 'LAN'}). Para controlarlo por voz, vincúlalo en tu Home Assistant.`
  );
}
