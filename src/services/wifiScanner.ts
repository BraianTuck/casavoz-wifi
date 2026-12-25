import { Platform } from 'react-native';
import * as Network from 'expo-network';
import LanScannerModule, { NativeLanHost } from '../../modules/lan-scanner';
import { DeviceCategory, DeviceCommand, SmartDevice, WifiScanProgress } from '../types/devices';
import {
  executeDirectLanDriverCommand,
  extractUpnpServiceUrls,
  fetchWithTimeout,
} from './directControlDrivers';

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

export function parseManualNetworkInput(rawInput: string): ParsedManualInput {
  let clean = rawInput.trim();
  if (!clean) return { kind: 'ssid_or_invalid', raw: rawInput };

  clean = clean.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();

  const cidrMatch = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}\/\d{1,2}$/);
  if (cidrMatch) {
    return {
      kind: 'subnet',
      subnetPrefix: `${cidrMatch[1]}.${cidrMatch[2]}.${cidrMatch[3]}`,
    };
  }

  let customPort = 0;
  if (clean.includes(':')) {
    const [hostPart, portPart] = clean.split(':');
    clean = hostPart.trim();
    const parsedPort = parseInt(portPart, 10);
    if (!Number.isNaN(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
      customPort = parsedPort;
    }
  }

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

function extractXmlTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, 'i'));
  return match ? match[1].trim() : null;
}

function normalizeMac(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const hex = raw.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  if (hex.length !== 12 || hex === '000000000000') return undefined;
  return hex.match(/.{1,2}/g)?.join(':');
}

async function classifyNativeLanHost(host: NativeLanHost): Promise<SmartDevice> {
  const ip = host.ip;
  const ports = new Set<number>(host.openPorts || []);
  const mdns = (host.mdnsServices || []).map((s) => s.toLowerCase());
  const ssdpLower = `${host.ssdpServer || ''} ${host.ssdpLocation || ''}`.toLowerCase();
  const hostLabel = host.mdnsName || host.hostname || '';
  const baseMac = normalizeMac(host.mac);

  // Pre-fetch UPnP XML if SSDP location was reported (gives friendly names & DLNA control URLs for TVs/Speakers/Hue)
  let ssdpXml = '';
  let upnpUrls: { renderingUrl?: string; avTransportUrl?: string } = {};
  if (host.ssdpLocation) {
    const xmlRes = await fetchWithTimeout(host.ssdpLocation, 850);
    if (xmlRes && xmlRes.response.ok) {
      try {
        ssdpXml = await xmlRes.response.text();
        upnpUrls = extractUpnpServiceUrls(host.ssdpLocation, ssdpXml);
      } catch {
        // ignore
      }
    }
  }
  const ssdpFriendly = ssdpXml ? extractXmlTag(ssdpXml, 'friendlyName') : null;
  const ssdpManufacturer = ssdpXml ? extractXmlTag(ssdpXml, 'manufacturer') : null;
  const ssdpModel = ssdpXml ? extractXmlTag(ssdpXml, 'modelName') : null;
  const ssdpCombined = `${ssdpFriendly || ''} ${ssdpManufacturer || ''} ${ssdpModel || ''} ${ssdpLower}`.toLowerCase();

  // 1. Roku Smart TV & Stick (:8060)
  if (ports.has(8060) || ssdpCombined.includes('roku')) {
    const rokuRes = await fetchWithTimeout(`http://${ip}:8060/query/device-info`, 900);
    if (rokuRes && rokuRes.response.ok) {
      try {
        const xml = await rokuRes.response.text();
        const friendly =
          extractXmlTag(xml, 'user-device-name') ||
          extractXmlTag(xml, 'friendly-device-name') ||
          ssdpFriendly ||
          hostLabel ||
          `Roku TV (${ip})`;
        const model = extractXmlTag(xml, 'model-name') || 'Roku Smart TV';
        const powerMode = extractXmlTag(xml, 'power-mode') || 'PowerOn';
        const rokuMac =
          normalizeMac(extractXmlTag(xml, 'wifi-mac')) ||
          normalizeMac(extractXmlTag(xml, 'ethernet-mac')) ||
          baseMac;
        return {
          id: `roku:${ip}`,
          name: friendly,
          room: 'TV y Audio',
          category: 'tv',
          protocol: 'roku',
          ip,
          port: 8060,
          mac: rokuMac,
          openPorts: Array.from(ports),
          hostname: host.hostname,
          discoverySource: 'Roku Wi‑Fi Directo',
          manufacturer: extractXmlTag(xml, 'vendor-name') || 'Roku',
          model,
          online: true,
          isOn: powerMode.toLowerCase() !== 'displayoff' && powerMode.toLowerCase() !== 'headless',
          sources: ['Netflix', 'YouTube', 'Disney+', 'Prime', 'Spotify'],
          latencyMs: host.latencyMs || rokuRes.latencyMs,
          controllable: true,
        };
      } catch {
        // fall through
      }
    }
  }

  // 2. Samsung Smart TV (Tizen :8001 / :8002 or SSDP Samsung)
  if (
    ports.has(8001) ||
    ports.has(8002) ||
    ports.has(55000) ||
    (ssdpCombined.includes('samsung') &&
      (ssdpCombined.includes('tv') || ssdpCombined.includes('tizen') || Boolean(upnpUrls.renderingUrl)))
  ) {
    let tvName = ssdpFriendly || hostLabel || `Samsung Smart TV (${ip})`;
    let tvModel = ssdpModel || 'Samsung Tizen TV';
    let tvMac = baseMac;
    let tvOn = true;

    const samRes = await fetchWithTimeout(`http://${ip}:8001/api/v2/`, 850);
    if (samRes && samRes.response.ok) {
      try {
        const info = await samRes.response.json();
        const dev = info?.device || info;
        if (dev?.name) tvName = dev.name;
        if (dev?.modelName) tvModel = dev.modelName;
        if (dev?.WifiMac) tvMac = normalizeMac(dev.WifiMac) || tvMac;
        if (typeof dev?.PowerState === 'string') {
          tvOn = dev.PowerState.toLowerCase() === 'on';
        }
      } catch {
        // ignore
      }
    }

    return {
      id: `samsung_tv:${ip}`,
      name: tvName,
      room: 'TV y Audio',
      category: 'tv',
      protocol: 'samsung_tv',
      ip,
      port: ports.has(8002) ? 8002 : 8001,
      mac: tvMac,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'Samsung Smart TV Wi‑Fi',
      manufacturer: 'Samsung',
      model: tvModel,
      online: true,
      isOn: tvOn,
      needsPairing: true,
      pairingHint: 'Al primer comando, acepta "Permitir" en la pantalla del TV',
      upnpRenderingUrl: upnpUrls.renderingUrl,
      upnpAvTransportUrl: upnpUrls.avTransportUrl,
      sources: ['YouTube', 'Netflix', 'Disney+', 'Prime', 'Spotify'],
      latencyMs: host.latencyMs,
      controllable: true,
    };
  }

  // 3. LG WebOS Smart TV (:3000 / :3001 or SSDP WebOS / LG)
  if (
    ports.has(3000) ||
    ports.has(3001) ||
    ssdpCombined.includes('webos') ||
    (ssdpCombined.includes('lg') && (ssdpCombined.includes('tv') || Boolean(upnpUrls.renderingUrl)))
  ) {
    return {
      id: `lg_webos:${ip}`,
      name: ssdpFriendly || hostLabel || `LG WebOS TV (${ip})`,
      room: 'TV y Audio',
      category: 'tv',
      protocol: 'lg_webos',
      ip,
      port: ports.has(3001) ? 3001 : 3000,
      mac: baseMac,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'LG WebOS Wi‑Fi',
      manufacturer: 'LG Electronics',
      model: ssdpModel || 'LG WebOS Smart TV',
      online: true,
      isOn: true,
      needsPairing: true,
      pairingHint: 'Al primer comando, acepta la vinculación en la pantalla de tu TV LG',
      upnpRenderingUrl: upnpUrls.renderingUrl,
      upnpAvTransportUrl: upnpUrls.avTransportUrl,
      sources: ['YouTube', 'Netflix', 'Disney+', 'Prime', 'Spotify'],
      latencyMs: host.latencyMs,
      controllable: true,
    };
  }

  // 4. TP-Link Kasa Smart Plug / Bulb (:9999 TCP local XOR)
  if (ports.has(9999)) {
    if (LanScannerModule) {
      try {
        const kasaRes = await LanScannerModule.kasaCommandAsync(
          ip,
          '{"system":{"get_sysinfo":{}}}'
        );
        if (kasaRes.ok && kasaRes.response) {
          const parsed = JSON.parse(kasaRes.response);
          const sys = parsed?.system?.get_sysinfo;
          if (sys) {
            const isBulb =
              String(sys.mic_type || sys.type || '').toUpperCase().includes('SMARTBULB') ||
              Boolean(sys.light_state);
            const isOn = isBulb
              ? Boolean(sys.light_state?.on_off)
              : Boolean(sys.relay_state);
            return {
              id: `kasa:${ip}`,
              name: sys.alias || hostLabel || `TP-Link Kasa (${ip})`,
              room: 'Luces y Enchufes',
              category: isBulb ? 'light' : 'switch',
              protocol: 'kasa_lan',
              ip,
              port: 9999,
              mac: normalizeMac(sys.mac || sys.mic_mac) || baseMac,
              openPorts: Array.from(ports),
              hostname: host.hostname,
              discoverySource: 'TP-Link Kasa Local',
              manufacturer: 'TP-Link',
              model: sys.model || 'Kasa Smart Wi‑Fi',
              online: true,
              isOn,
              brightness: sys.light_state?.brightness,
              latencyMs: host.latencyMs,
              controllable: true,
            };
          }
        }
      } catch {
        // fall through to generic Kasa entry
      }
    }

    return {
      id: `kasa:${ip}`,
      name: hostLabel || `TP-Link Kasa (${ip})`,
      room: 'Luces y Enchufes',
      category: 'switch',
      protocol: 'kasa_lan',
      ip,
      port: 9999,
      mac: baseMac,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'TCP Kasa :9999',
      manufacturer: 'TP-Link',
      model: 'Kasa Smart Wi‑Fi',
      online: true,
      isOn: false,
      latencyMs: host.latencyMs,
      controllable: true,
    };
  }

  // 5. Sonoff eWeLink DIY Mode (:8081)
  if (ports.has(8081)) {
    const diyRes = await fetchWithTimeout(`http://${ip}:8081/zeroconf/info`, 700, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceid: '', data: {} }),
    });
    if (diyRes && diyRes.response.ok) {
      try {
        const info = await diyRes.response.json();
        const isOn = info?.data?.switch === 'on';
        return {
          id: `sonoff_diy:${ip}`,
          name: hostLabel || `Sonoff Wi‑Fi (${ip})`,
          room: 'Luces y Enchufes',
          category: 'switch',
          protocol: 'sonoff_diy',
          ip,
          port: 8081,
          mac: baseMac,
          openPorts: Array.from(ports),
          hostname: host.hostname,
          discoverySource: 'Sonoff DIY :8081',
          manufacturer: 'Sonoff',
          model: 'Interruptor Wi‑Fi DIY',
          online: true,
          isOn,
          latencyMs: host.latencyMs,
          controllable: true,
        };
      } catch {
        // fall through
      }
    }
  }

  // 6. Port 80 Smart Home Probes: Shelly (Gen2/3 & Gen1), WLED, Tasmota, Philips Hue Bridge, Sony Bravia
  const isLikelyRouter = ports.has(53) && (ip.endsWith('.1') || ip.endsWith('.254'));
  if (
    !isLikelyRouter &&
    (ports.has(80) ||
      mdns.some(
        (s) => s.includes('shelly') || s.includes('wled') || s.includes('hue')
      ))
  ) {
    const [shellyG2, shellyG1, wledRes, tasmotaRes, hueCfgRes, sonyRes] = await Promise.all([
      fetchWithTimeout(`http://${ip}/rpc/Shelly.GetDeviceInfo`, 700),
      fetchWithTimeout(`http://${ip}/shelly`, 700),
      fetchWithTimeout(`http://${ip}/json/info`, 700),
      fetchWithTimeout(`http://${ip}/cm?cmnd=Status%200`, 750),
      mdns.some((s) => s.includes('hue')) || ssdpCombined.includes('hue') || ssdpCombined.includes('ipbridge')
        ? fetchWithTimeout(`http://${ip}/api/config`, 750)
        : Promise.resolve(null),
      fetchWithTimeout(`http://${ip}/sony/system`, 700, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'getPowerStatus',
          id: 50,
          params: [],
          version: '1.0',
        }),
      }),
    ]);

    // 6a. Shelly Gen2 / Gen3
    if (shellyG2 && shellyG2.response.ok) {
      try {
        const info = await shellyG2.response.json();
        if (info && (info.app || info.model || info.id)) {
          const isLight = String(info.app || info.model || '').toLowerCase().includes('light') ||
            String(info.app || '').toLowerCase().includes('dimmer') ||
            String(info.app || '').toLowerCase().includes('bulb');
          const st = await fetchWithTimeout(
            `http://${ip}/rpc/${isLight ? 'Light' : 'Switch'}.GetStatus?id=0`,
            550
          );
          const stJson = st && st.response.ok ? await st.response.json() : null;
          return {
            id: `shelly:${ip}`,
            name: info.name || hostLabel || `Shelly (${ip})`,
            room: 'Luces y Enchufes',
            category: isLight ? 'light' : 'switch',
            protocol: 'shelly',
            ip,
            port: 80,
            mac: normalizeMac(info.mac) || baseMac,
            openPorts: Array.from(ports),
            hostname: host.hostname,
            discoverySource: 'Shelly Wi‑Fi Directo',
            manufacturer: 'Shelly',
            model: info.model || info.app || 'Shelly Smart Wi‑Fi',
            online: true,
            isOn: Boolean(stJson?.output),
            brightness: typeof stJson?.brightness === 'number' ? stJson.brightness : undefined,
            powerWatts: typeof stJson?.apower === 'number' ? Math.round(stJson.apower) : undefined,
            latencyMs: host.latencyMs || shellyG2.latencyMs,
            controllable: true,
          };
        }
      } catch {
        // continue
      }
    }

    // 6b. Shelly Gen1
    if (shellyG1 && shellyG1.response.ok) {
      try {
        const info = await shellyG1.response.json();
        if (info && info.type && info.mac) {
          const isLight = String(info.type).toLowerCase().includes('bulb') ||
            String(info.type).toLowerCase().includes('duo') ||
            String(info.type).toLowerCase().includes('dimmer') ||
            String(info.type).toLowerCase().includes('rgbw');
          return {
            id: `shelly:${ip}`,
            name: hostLabel || `Shelly ${info.type} (${ip})`,
            room: 'Luces y Enchufes',
            category: isLight ? 'light' : 'switch',
            protocol: 'shelly',
            ip,
            port: 80,
            mac: normalizeMac(info.mac) || baseMac,
            openPorts: Array.from(ports),
            hostname: host.hostname,
            discoverySource: 'Shelly Gen1 Wi‑Fi',
            manufacturer: 'Shelly',
            model: info.type,
            online: true,
            isOn: false,
            latencyMs: host.latencyMs || shellyG1.latencyMs,
            controllable: true,
          };
        }
      } catch {
        // continue
      }
    }

    // 6c. WLED Smart Lights / Strips
    if (wledRes && wledRes.response.ok) {
      try {
        const info = await wledRes.response.json();
        if (info && (info.brand === 'WLED' || info.ver && info.leds)) {
          const st = await fetchWithTimeout(`http://${ip}/json/state`, 500);
          const stJson = st && st.response.ok ? await st.response.json() : null;
          return {
            id: `wled:${ip}`,
            name: info.name || hostLabel || `Luz WLED (${ip})`,
            room: 'Luces y Enchufes',
            category: 'light',
            protocol: 'wled',
            ip,
            port: 80,
            mac: normalizeMac(info.mac) || baseMac,
            openPorts: Array.from(ports),
            hostname: host.hostname,
            discoverySource: 'WLED Wi‑Fi Directo',
            manufacturer: 'WLED',
            model: `WLED ${info.ver || ''}`.trim(),
            online: true,
            isOn: Boolean(stJson?.on),
            brightness:
              typeof stJson?.bri === 'number' ? Math.round((stJson.bri / 255) * 100) : 80,
            latencyMs: host.latencyMs || wledRes.latencyMs,
            controllable: true,
          };
        }
      } catch {
        // continue
      }
    }

    // 6d. Sonoff / Tasmota
    if (tasmotaRes && tasmotaRes.response.ok) {
      try {
        const info = await tasmotaRes.response.json();
        if (info?.Status || info?.StatusSTS) {
          const friendly =
            info.Status?.FriendlyName?.[0] ||
            info.Status?.DeviceName ||
            hostLabel ||
            `Tasmota (${ip})`;
          const powerStr = String(info.StatusSTS?.POWER || info.StatusSTS?.POWER1 || 'OFF');
          return {
            id: `tasmota:${ip}`,
            name: friendly,
            room: 'Luces y Enchufes',
            category: info.StatusSTS?.Dimmer !== undefined ? 'light' : 'switch',
            protocol: 'tasmota',
            ip,
            port: 80,
            mac: normalizeMac(info.StatusNET?.Mac) || baseMac,
            openPorts: Array.from(ports),
            hostname: host.hostname,
            discoverySource: 'Tasmota HTTP Directo',
            manufacturer: 'Tasmota / Sonoff',
            model: info.StatusFWR?.Hardware || 'Smart Wi‑Fi',
            online: true,
            isOn: powerStr.toUpperCase() === 'ON',
            brightness: info.StatusSTS?.Dimmer,
            latencyMs: host.latencyMs || tasmotaRes.latencyMs,
            controllable: true,
          };
        }
      } catch {
        // continue
      }
    }

    // 6e. Philips Hue Bridge
    if (hueCfgRes && hueCfgRes.response.ok) {
      try {
        const cfg = await hueCfgRes.response.json();
        if (cfg?.bridgeid || String(cfg?.modelid || '').startsWith('BSB')) {
          return {
            id: `hue_bridge:${ip}`,
            name: cfg.name || ssdpFriendly || `Philips Hue Bridge (${ip})`,
            room: 'Luces y Enchufes',
            category: 'light',
            protocol: 'hue_bridge',
            ip,
            port: 80,
            mac: normalizeMac(cfg.mac) || baseMac,
            openPorts: Array.from(ports),
            hostname: host.hostname,
            discoverySource: 'Philips Hue Local',
            manufacturer: 'Signify / Philips Hue',
            model: cfg.modelid || 'Hue Bridge',
            online: true,
            isOn: true,
            needsPairing: true,
            pairingHint: 'Presiona el botón físico del puente Hue y toca "Vincular Hue"',
            latencyMs: host.latencyMs || hueCfgRes.latencyMs,
            controllable: true,
          };
        }
      } catch {
        // continue
      }
    }

    // 6f. Sony Bravia Smart TV
    if (sonyRes && sonyRes.response.ok) {
      try {
        const sonyJson = await sonyRes.response.json();
        if (Array.isArray(sonyJson?.result) && sonyJson.result[0]?.status) {
          const isActive = sonyJson.result[0].status === 'active';
          return {
            id: `sony_bravia:${ip}`,
            name: ssdpFriendly || hostLabel || `Sony Bravia TV (${ip})`,
            room: 'TV y Audio',
            category: 'tv',
            protocol: 'sony_bravia',
            ip,
            port: 80,
            mac: baseMac,
            openPorts: Array.from(ports),
            hostname: host.hostname,
            discoverySource: 'Sony Bravia IP Control',
            manufacturer: 'Sony',
            model: ssdpModel || 'Bravia Smart TV',
            online: true,
            isOn: isActive,
            needsPairing: true,
            pairingHint: 'Configura la clave PSK (ej. 0000) en Editar para encender/apagar',
            upnpRenderingUrl: upnpUrls.renderingUrl,
            upnpAvTransportUrl: upnpUrls.avTransportUrl,
            latencyMs: host.latencyMs || sonyRes.latencyMs,
            controllable: true,
          };
        }
      } catch {
        // continue
      }
    }
  }

  // 7. Chromecast / Google Nest / Google TV / Android TV (:8008, :8009, _googlecast._tcp.)
  if (ports.has(8008) || ports.has(8009) || mdns.some((s) => s.includes('googlecast'))) {
    let castName = host.mdnsName || ssdpFriendly || host.hostname || `Google Cast (${ip})`;
    let castModel = ssdpModel || 'Chromecast / Google TV';
    let castMac = baseMac;
    const castRes = await fetchWithTimeout(`http://${ip}:8008/setup/eureka_info`, 750);
    if (castRes && castRes.response.ok) {
      try {
        const info = await castRes.response.json();
        if (info?.name) castName = info.name;
        if (info?.model_name) castModel = info.model_name;
        if (info?.mac_address) castMac = normalizeMac(info.mac_address) || castMac;
      } catch {
        // ignore
      }
    }
    const lowerM = `${castName} ${castModel}`.toLowerCase();
    const isSpeaker =
      lowerM.includes('nest') ||
      lowerM.includes('home') ||
      lowerM.includes('mini') ||
      lowerM.includes('audio');
    return {
      id: `cast:${ip}`,
      name: castName,
      room: 'TV y Audio',
      category: isSpeaker ? 'speaker' : 'tv',
      protocol: isSpeaker && upnpUrls.renderingUrl ? 'upnp_speaker' : 'chromecast',
      ip,
      port: 8008,
      mac: castMac,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'Google Cast / DIAL',
      manufacturer: 'Google',
      model: castModel,
      online: true,
      isOn: true,
      upnpRenderingUrl: upnpUrls.renderingUrl,
      upnpAvTransportUrl: upnpUrls.avTransportUrl,
      sources: isSpeaker ? undefined : ['YouTube', 'Netflix', 'Spotify'],
      latencyMs: host.latencyMs,
      controllable: !isSpeaker || Boolean(upnpUrls.renderingUrl),
      pairingHint: isSpeaker
        ? 'Usa el botón Gemini para controlar tu parlante Google Nest por voz'
        : undefined,
    };
  }

  // 8. Home Assistant Hub (:8123 or _home-assistant._tcp.)
  if (ports.has(8123) || mdns.some((s) => s.includes('home-assistant'))) {
    return {
      id: `ha_hub:${ip}`,
      name: hostLabel || `Home Assistant Hub (${ip})`,
      room: 'Red Wi‑Fi',
      category: 'network',
      protocol: 'lan_http',
      ip,
      port: 8123,
      mac: baseMac,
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

  // 9. Tuya / Smart Life Local Wi-Fi Device (:6668 / :6669)
  if (ports.has(6668) || ports.has(6669)) {
    return {
      id: `tuya:${ip}`,
      name: hostLabel || `Tuya / Smart Life (${ip})`,
      room: 'Luces y Enchufes',
      category: 'switch',
      protocol: 'tuya_lan',
      ip,
      port: 6668,
      mac: baseMac,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'Tuya Wi‑Fi :6668',
      manufacturer: 'Tuya / Smart Life',
      model: 'Enchufe o Luz Smart Wi‑Fi',
      online: true,
      isOn: false,
      needsPairing: true,
      pairingHint: 'Configura su Local Key en Editar o contrólalo vía Gemini / Google Home',
      latencyMs: host.latencyMs,
      controllable: true,
    };
  }

  // 10. TP-Link Tapo (:20002)
  if (ports.has(20002)) {
    return {
      id: `tapo:${ip}`,
      name: hostLabel || `TP-Link Tapo (${ip})`,
      room: 'Luces y Enchufes',
      category: 'switch',
      protocol: 'tapo_lan',
      ip,
      port: 20002,
      mac: baseMac,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'TP-Link Tapo Wi‑Fi',
      manufacturer: 'TP-Link',
      model: 'Tapo Smart Wi‑Fi',
      online: true,
      isOn: true,
      pairingHint: 'Contrólalo con el botón Gemini / Google Home o vía Home Assistant',
      latencyMs: host.latencyMs,
      controllable: false,
    };
  }

  // 11. SSDP / UPnP MediaRenderer & Hue Bridge fallback (Hisense, TCL, Philips, Xiaomi TV, Sonos, Bose, DLNA)
  if (ssdpXml) {
    const manufacturer = ssdpManufacturer || 'UPnP Wi‑Fi';
    const modelName = ssdpModel || host.ssdpServer || 'UPnP';
    if (ssdpCombined.includes('philips hue') || ssdpCombined.includes('ipbridge')) {
      return {
        id: `hue_bridge:${ip}`,
        name: ssdpFriendly || `Philips Hue Bridge (${ip})`,
        room: 'Luces y Enchufes',
        category: 'light',
        protocol: 'hue_bridge',
        ip,
        port: 80,
        mac: baseMac,
        openPorts: Array.from(ports),
        hostname: host.hostname,
        discoverySource: 'SSDP Hue Bridge',
        manufacturer: 'Philips Hue',
        model: modelName,
        online: true,
        isOn: true,
        needsPairing: true,
        pairingHint: 'Presiona el botón físico del puente Hue y toca "Vincular Hue"',
        latencyMs: host.latencyMs,
        controllable: true,
      };
    }

    const isTv =
      ssdpCombined.includes('tv') ||
      ssdpCombined.includes('mediarenderer') && ssdpCombined.includes('display') ||
      ssdpCombined.includes('bravia') ||
      ssdpCombined.includes('hisense') ||
      ssdpCombined.includes('tcl') ||
      ssdpCombined.includes('philips');
    const isSpeaker =
      ports.has(1400) ||
      ssdpCombined.includes('sonos') ||
      ssdpCombined.includes('speaker') ||
      ssdpCombined.includes('bose') ||
      ssdpCombined.includes('denon') ||
      Boolean(upnpUrls.renderingUrl && !isTv);

    const hasUpnpControl = Boolean(upnpUrls.renderingUrl || upnpUrls.avTransportUrl);

    return {
      id: `upnp:${ip}`,
      name: ssdpFriendly || hostLabel || `${manufacturer} (${ip})`,
      room: isTv || isSpeaker ? 'TV y Audio' : 'Red Wi‑Fi',
      category: isTv ? 'tv' : isSpeaker ? 'speaker' : 'network',
      protocol: isTv ? 'upnp_tv' : isSpeaker ? 'upnp_speaker' : 'lan_host',
      ip,
      mac: baseMac,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: hasUpnpControl ? 'UPnP / DLNA Control' : 'SSDP / UPnP',
      manufacturer,
      model: modelName,
      online: true,
      isOn: true,
      upnpRenderingUrl: upnpUrls.renderingUrl,
      upnpAvTransportUrl: upnpUrls.avTransportUrl,
      latencyMs: host.latencyMs,
      controllable: hasUpnpControl,
    };
  }

  // 12. ESPHome, Sonos (:1400), Matter/HomeKit, PCs (:445 -> Wake-on-LAN), Routers, Cameras, Apple
  if (mdns.some((s) => s.includes('esphome'))) {
    return {
      id: `esphome:${ip}`,
      name: hostLabel || `ESPHome (${ip})`,
      room: 'Luces y Enchufes',
      category: 'switch',
      protocol: 'esphome',
      ip,
      port: 80,
      mac: baseMac,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'mDNS ESPHome',
      manufacturer: 'ESPHome',
      model: 'Nodo Domótico Wi‑Fi',
      online: true,
      isOn: false,
      latencyMs: host.latencyMs,
      controllable: true,
    };
  }

  if (ports.has(445) || ports.has(139)) {
    return {
      id: `pc:${ip}`,
      name: hostLabel || `Computadora (${ip})`,
      room: 'Red Wi‑Fi',
      category: 'switch',
      protocol: 'wol_pc',
      ip,
      mac: baseMac,
      openPorts: Array.from(ports),
      hostname: host.hostname,
      discoverySource: 'PC en Red (Wake-on-LAN)',
      manufacturer: 'PC / Laptop',
      model: baseMac ? `Wake-on-LAN (${baseMac})` : 'Configura MAC para encender por Wi‑Fi',
      online: true,
      isOn: true,
      needsPairing: !baseMac,
      pairingHint: !baseMac ? 'Ingresa su MAC en Editar para encenderla con Wake-on-LAN' : undefined,
      latencyMs: host.latencyMs,
      controllable: true,
    };
  }

  let category: DeviceCategory = 'network';
  let manufacturer = 'Dispositivo en Wi‑Fi';
  let model = ports.size > 0 ? `Puertos: ${Array.from(ports).join(', ')}` : 'Activo en LAN';
  let friendlyName = hostLabel || `Dispositivo Wi‑Fi (${ip})`;

  if (ports.has(53) || ip.endsWith('.1') || ip.endsWith('.254')) {
    manufacturer = 'Router / Gateway Wi‑Fi';
    model = ports.size > 0 ? `Gateway (${Array.from(ports).join(', ')})` : 'Gateway Local';
    friendlyName = hostLabel || `Router Wi‑Fi (${ip})`;
  } else if (ports.has(1400) || mdns.some((s) => s.includes('spotify'))) {
    category = 'speaker';
    manufacturer = 'Parlante Smart Wi‑Fi';
    friendlyName = hostLabel || `Parlante Wi‑Fi (${ip})`;
  } else if (mdns.some((s) => s.includes('matter') || s.includes('hap'))) {
    category = 'switch';
    manufacturer = 'Matter / HomeKit';
    friendlyName = hostLabel || `Accesorio Smart (${ip})`;
  } else if (ports.has(554)) {
    manufacturer = 'Cámara IP Wi‑Fi';
    model = 'Stream RTSP :554';
    friendlyName = hostLabel || `Cámara Wi‑Fi (${ip})`;
  } else if (ports.has(62078) || mdns.some((s) => s.includes('airplay'))) {
    manufacturer = 'Apple';
    model = 'iPhone / iPad / Apple TV';
    friendlyName = hostLabel || `Dispositivo Apple (${ip})`;
  }

  return {
    id: `lan:${ip}`,
    name: friendlyName,
    room: 'Red Wi‑Fi',
    category,
    protocol: 'lan_host',
    ip,
    mac: baseMac,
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
 * Merges newly scanned Wi-Fi devices with previously saved devices so user customizations
 * (custom names, rooms, paired Samsung/LG/Hue tokens, Tuya local keys, MAC addresses, and Hue bulbs)
 * are never lost on re-scan!
 */
export function mergeScannedWithSavedDevices(
  saved: SmartDevice[],
  scanned: SmartDevice[]
): SmartDevice[] {
  const savedById = new Map<string, SmartDevice>();
  const savedByIp = new Map<string, SmartDevice>();

  for (const s of saved) {
    savedById.set(s.id, s);
    if (s.ip && s.protocol !== 'hue') {
      savedByIp.set(s.ip, s);
    }
  }

  const mergedMap = new Map<string, SmartDevice>();

  for (const fresh of scanned) {
    const prev = savedById.get(fresh.id) || (fresh.ip ? savedByIp.get(fresh.ip) : undefined);
    if (!prev) {
      mergedMap.set(fresh.id, fresh);
      continue;
    }

    const authToken = prev.authToken || fresh.authToken;
    const tuyaLocalKey = prev.tuyaLocalKey || fresh.tuyaLocalKey;
    const tuyaDeviceId = prev.tuyaDeviceId || fresh.tuyaDeviceId;
    const mac = prev.mac || fresh.mac;
    const hasValidAuth =
      Boolean(authToken) ||
      Boolean(tuyaDeviceId && tuyaLocalKey && tuyaLocalKey.length === 16) ||
      (fresh.protocol === 'wol_pc' && Boolean(mac));

    const merged: SmartDevice = {
      ...fresh,
      id: prev.userCustomized ? prev.id : fresh.id,
      name: prev.userCustomized ? prev.name : fresh.name,
      room: prev.userCustomized ? prev.room : fresh.room,
      category: prev.userCustomized ? prev.category : fresh.category,
      protocol: prev.userCustomized ? prev.protocol : fresh.protocol,
      controllable: prev.userCustomized ? prev.controllable : fresh.controllable,
      mac,
      authToken,
      tuyaDeviceId,
      tuyaLocalKey,
      tuyaVersion: prev.tuyaVersion || fresh.tuyaVersion,
      tuyaDpId: prev.tuyaDpId || fresh.tuyaDpId,
      customOnUrl: prev.customOnUrl || fresh.customOnUrl,
      customOffUrl: prev.customOffUrl || fresh.customOffUrl,
      customMethod: prev.customMethod || fresh.customMethod,
      userCustomized: prev.userCustomized,
      needsPairing: hasValidAuth ? false : fresh.needsPairing,
    };

    mergedMap.set(merged.id, merged);
  }

  // Keep paired individual Philips Hue lights & user-customized manual devices
  for (const prev of saved) {
    if (prev.protocol === 'hue' || prev.id.startsWith('manual_') || prev.userCustomized) {
      const alreadyByIp =
        prev.protocol !== 'hue' &&
        prev.ip &&
        Array.from(mergedMap.values()).some((m) => m.ip === prev.ip && m.protocol !== 'hue');
      if (!mergedMap.has(prev.id) && !alreadyByIp) {
        mergedMap.set(prev.id, prev);
      }
    }
  }

  return Array.from(mergedMap.values());
}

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
    fetchWithTimeout(`http://${cleanIp}:8001/api/v2/`, timeoutMs),
    fetchWithTimeout(`http://${cleanIp}:8123/manifest.json`, timeoutMs),
    fetchWithTimeout(`http://${cleanIp}/`, timeoutMs),
    customPort > 0
      ? fetchWithTimeout(`http://${cleanIp}:${customPort}/`, timeoutMs)
      : Promise.resolve(null),
  ];

  const [shellyRes, rokuRes, castRes, samsungRes, haRes, port80Res, customRes] =
    await Promise.all(probes);

  if (shellyRes) host.openPorts.push(80);
  if (rokuRes) host.openPorts.push(8060);
  if (castRes) host.openPorts.push(8008);
  if (samsungRes) host.openPorts.push(8001);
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
    samsungRes?.latencyMs ||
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
    const discoveredByIp = new Map<string, SmartDevice>();
    const lastKeyByIp = new Map<string, string>();
    const pendingClassification: Promise<void>[] = [];

    const classifyIfUpdated = (rawHost: NativeLanHost) => {
      const signature = `${rawHost.ip}|${(rawHost.openPorts || []).join(',')}|${(
        rawHost.mdnsServices || []
      ).join(',')}|${rawHost.ssdpLocation || ''}`;
      if (lastKeyByIp.get(rawHost.ip) === signature) return;
      lastKeyByIp.set(rawHost.ip, signature);

      const task = classifyNativeLanHost(rawHost).then((device) => {
        discoveredByIp.set(rawHost.ip, device);
        onProgress?.(
          {
            scanning: true,
            scannedCount: 0,
            totalCount: 254,
            foundCount: discoveredByIp.size,
            localIp: netInfo.ip,
            gatewayIp: netInfo.gateway,
            subnetPrefix: cleanPrefix,
            nativeEngine: true,
          },
          [device]
        );
      });
      pendingClassification.push(task);
    };

    const hostSub = LanScannerModule.addListener('onHostFound', (rawHost: NativeLanHost) => {
      if (abortSignal?.aborted) return;
      classifyIfUpdated(rawHost);
    });

    const progSub = LanScannerModule.addListener('onScanProgress', (ev) => {
      if (abortSignal?.aborted) return;
      onProgress?.(
        {
          scanning: ev.scanned < ev.total,
          scannedCount: ev.scanned,
          totalCount: ev.total,
          foundCount: Math.max(ev.found, discoveredByIp.size),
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
        const existing = discoveredByIp.get(h.ip);
        if (!existing || (existing.protocol === 'lan_host' && (h.openPorts?.length || 0) > (existing.openPorts?.length || 0))) {
          const dev = await classifyNativeLanHost(h);
          discoveredByIp.set(h.ip, dev);
        }
      }
    } finally {
      hostSub.remove();
      progSub.remove();
    }

    const finalDevices = Array.from(discoveredByIp.values());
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

export async function executeDirectWifiCommand(
  device: SmartDevice,
  cmd: DeviceCommand
): Promise<{ updatedPatch: Partial<SmartDevice>; summary: string; extraDevices?: SmartDevice[] }> {
  return executeDirectLanDriverCommand(device, cmd);
}
