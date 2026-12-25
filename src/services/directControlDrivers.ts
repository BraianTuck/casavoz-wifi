import LanScannerModule from '../../modules/lan-scanner';
import { DeviceCommand, SmartDevice } from '../types/devices';

export async function fetchWithTimeout(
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

const NAMED_COLORS_HEX: Record<string, string> = {
  calido: '#FFB74D',
  amarillo: '#FFD54F',
  blanco: '#FFF8E7',
  naranja: '#FFA726',
  azul: '#42A5F5',
  turquesa: '#26C6DA',
  verde: '#66BB6A',
  rojo: '#EF5350',
  violeta: '#AB47BC',
  rosa: '#EC407A',
};

export function resolveColorHex(input?: string): string {
  if (!input) return '#FFB74D';
  const clean = input.trim().toLowerCase();
  if (clean.startsWith('#') && (clean.length === 7 || clean.length === 4)) {
    return clean;
  }
  return NAMED_COLORS_HEX[clean] || '#FFB74D';
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [255, 183, 77];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHsv(r: number, g: number, b: number): { hDeg: number; sPct: number; vPct: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : Math.round((d / max) * 100);
  const v = Math.round(max * 100);
  return { hDeg: h, sPct: s, vPct: v };
}

function getBroadcastForIp(ip?: string): string {
  if (!ip) return '255.255.255.255';
  const parts = ip.split('.');
  if (parts.length === 4) {
    return `${parts[0]}.${parts[1]}.${parts[2]}.255`;
  }
  return '255.255.255.255';
}

export function resolveUpnpControlUrl(baseLocation: string, controlPath: string): string {
  if (!controlPath) return '';
  if (/^https?:\/\//i.test(controlPath)) return controlPath;
  const originMatch = baseLocation.match(/^(https?:\/\/[^/]+)/i);
  if (!originMatch) return '';
  const origin = originMatch[1];
  if (controlPath.startsWith('/')) return `${origin}${controlPath}`;
  const baseDir = baseLocation.replace(/\/[^/]*$/, '');
  return `${baseDir}/${controlPath}`;
}

export function extractUpnpServiceUrls(
  ssdpLocation: string,
  xml: string
): { renderingUrl?: string; avTransportUrl?: string } {
  let renderingUrl: string | undefined;
  let avTransportUrl: string | undefined;
  const serviceBlocks = xml.match(/<service>[\s\S]*?<\/service>/gi) || [];
  for (const block of serviceBlocks) {
    const typeMatch = block.match(/<serviceType[^>]*>([^<]+)<\/serviceType>/i);
    const urlMatch = block.match(/<controlURL[^>]*>([^<]+)<\/controlURL>/i);
    if (!typeMatch || !urlMatch) continue;
    const sType = typeMatch[1].trim();
    const resolved = resolveUpnpControlUrl(ssdpLocation, urlMatch[1].trim());
    if (!resolved) continue;
    if (sType.includes('RenderingControl')) {
      renderingUrl = resolved;
    } else if (sType.includes('AVTransport')) {
      avTransportUrl = resolved;
    }
  }
  return { renderingUrl, avTransportUrl };
}

async function sendUpnpSoapAction(
  controlUrl: string,
  serviceUrn: string,
  action: string,
  innerArgsXml: string
): Promise<boolean> {
  const body = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:${action} xmlns:u="${serviceUrn}">
      <InstanceID>0</InstanceID>
      ${innerArgsXml}
    </u:${action}>
  </s:Body>
</s:Envelope>`;

  const res = await fetchWithTimeout(controlUrl, 2800, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"${serviceUrn}#${action}"`,
    },
    body,
  });
  return Boolean(res && res.response.ok);
}

/**
 * Pairs with a local Philips Hue Bridge (user must press the physical link button on the bridge first)
 * and fetches all connected Hue bulbs/plugs on the local network.
 */
export async function pairPhilipsHueBridge(
  bridgeIp: string,
  existingToken?: string
): Promise<{ token: string; lights: SmartDevice[] }> {
  let token = existingToken?.trim() || '';

  if (!token) {
    const pairRes = await fetchWithTimeout(`http://${bridgeIp}/api`, 3500, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ devicetype: 'casavoz#phone' }),
    });
    if (!pairRes || !pairRes.response.ok) {
      throw new Error(`El puente Philips Hue en ${bridgeIp} no respondió.`);
    }
    const arr = await pairRes.response.json();
    const first = Array.isArray(arr) ? arr[0] : null;
    if (first?.error) {
      if (first.error.type === 101) {
        throw new Error(
          'Presiona primero el botón físico grande encima de tu puente Philips Hue y vuelve a tocar "Vincular Hue" dentro de 30 segundos.'
        );
      }
      throw new Error(`Hue Bridge: ${first.error.description || 'error de vinculación'}`);
    }
    token = first?.success?.username || '';
    if (!token) {
      throw new Error('No se recibió clave local del puente Philips Hue.');
    }
  }

  const lightsRes = await fetchWithTimeout(`http://${bridgeIp}/api/${token}/lights`, 3500);
  if (!lightsRes || !lightsRes.response.ok) {
    throw new Error(`No se pudieron leer las luces del puente Hue (${bridgeIp}).`);
  }

  const lightsObj = await lightsRes.response.json();
  const lights: SmartDevice[] = [];

  for (const [lightId, rawLight] of Object.entries<any>(lightsObj || {})) {
    if (!rawLight || typeof rawLight !== 'object') continue;
    const isPlug = String(rawLight.type || '').toLowerCase().includes('plug');
    const bri = typeof rawLight.state?.bri === 'number' ? Math.round((rawLight.state.bri / 254) * 100) : undefined;
    lights.push({
      id: `hue:${bridgeIp}:${lightId}`,
      name: rawLight.name || `Luz Hue ${lightId}`,
      room: 'Philips Hue',
      category: isPlug ? 'switch' : 'light',
      protocol: 'hue',
      ip: bridgeIp,
      bridgeIp,
      hueLightId: lightId,
      authToken: token,
      discoverySource: 'Puente Hue Local',
      manufacturer: rawLight.manufacturername || 'Philips Hue',
      model: rawLight.productname || rawLight.modelid || 'Hue Smart Light',
      online: rawLight.state?.reachable !== false,
      isOn: Boolean(rawLight.state?.on),
      brightness: bri,
      controllable: true,
    });
  }

  return { token, lights };
}

const ROKU_APP_IDS: Record<string, string> = {
  netflix: '12',
  youtube: '837',
  disney: '291097',
  'disney+': '291097',
  spotify: '22297',
  prime: '13',
  'prime video': '13',
};

const SAMSUNG_APP_IDS: Record<string, string[]> = {
  youtube: ['111299001912'],
  netflix: ['3201907018807', '11101200001'],
  disney: ['3201901017640'],
  'disney+': ['3201901017640'],
  prime: ['3201910019365'],
  'prime video': ['3201910019365'],
  spotify: ['3201606009684'],
};

const LG_WEBOS_APP_IDS: Record<string, string> = {
  youtube: 'youtube.leanback.v4',
  netflix: 'netflix',
  disney: 'com.disney.disneyplus-prod',
  'disney+': 'com.disney.disneyplus-prod',
  prime: 'amazon',
  'prime video': 'amazon',
  spotify: 'spotify-beehive',
};

const DIAL_APP_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  netflix: 'Netflix',
  spotify: 'Spotify',
  disney: 'DisneyPlus',
  'disney+': 'DisneyPlus',
  prime: 'PrimeVideo',
};

function computeTargetOnState(device: SmartDevice, cmd: DeviceCommand): boolean {
  if (cmd.command === 'turn_on') return true;
  if (cmd.command === 'turn_off') return false;
  return !device.isOn;
}

export async function triggerWakeOnLanForDevice(device: SmartDevice): Promise<string> {
  if (!device.mac) {
    throw new Error(
      `No se conoce la dirección MAC de ${device.name}. Toca el ícono de editar (lápiz) en la tarjeta para ingresar su MAC (ej. AA:BB:CC:DD:EE:FF).`
    );
  }
  if (!LanScannerModule) {
    throw new Error('Wake-on-LAN requiere instalar el APK nativo en tu celular Android.');
  }
  const res = await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(device.ip));
  if (!res.ok) {
    throw new Error(res.message);
  }
  return res.message;
}

export async function executeDirectLanDriverCommand(
  device: SmartDevice,
  cmd: DeviceCommand
): Promise<{ updatedPatch: Partial<SmartDevice>; summary: string; extraDevices?: SmartDevice[] }> {
  const ip = device.ip || device.bridgeIp;
  if (!ip && device.protocol !== 'custom_http') {
    throw new Error(`El dispositivo ${device.name} no tiene dirección IP local.`);
  }

  // Direct Wake-on-LAN request on any device
  if (cmd.command === 'wake_on_lan') {
    const msg = await triggerWakeOnLanForDevice(device);
    return {
      updatedPatch: { isOn: true },
      summary: `${device.name}: ${msg}`,
    };
  }

  // 1. Shelly Gen1 / Gen2 / Gen3 (Relays, Plugs, Dimmers, Bulbs)
  if (device.protocol === 'shelly') {
    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const bri = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      const g2Light = await fetchWithTimeout(
        `http://${ip}/rpc/Light.Set?id=0&on=true&brightness=${bri}`,
        3000
      );
      if (!g2Light || !g2Light.response.ok) {
        const g1Light = await fetchWithTimeout(
          `http://${ip}/light/0?turn=on&brightness=${bri}`,
          3000
        );
        if (!g1Light || !g1Light.response.ok) {
          throw new Error(`Este Shelly (${ip}) es un interruptor sin regulación de brillo.`);
        }
      }
      return {
        updatedPatch: { isOn: true, brightness: bri },
        summary: `${device.name}: brillo al ${bri}%`,
      };
    }

    const targetOn = computeTargetOnState(device, cmd);
    const gen2 = await fetchWithTimeout(`http://${ip}/rpc/Switch.Set?id=0&on=${targetOn}`, 2800);
    if (!gen2 || !gen2.response.ok) {
      const gen2Light = await fetchWithTimeout(
        `http://${ip}/rpc/Light.Set?id=0&on=${targetOn}`,
        2500
      );
      if (!gen2Light || !gen2Light.response.ok) {
        const gen1 = await fetchWithTimeout(
          `http://${ip}/relay/0?turn=${targetOn ? 'on' : 'off'}`,
          2800
        );
        if (!gen1 || !gen1.response.ok) {
          const gen1Light = await fetchWithTimeout(
            `http://${ip}/light/0?turn=${targetOn ? 'on' : 'off'}`,
            2500
          );
          if (!gen1Light || !gen1Light.response.ok) {
            throw new Error(`Shelly en ${ip} no respondió al comando Wi‑Fi.`);
          }
        }
      }
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 2. Sonoff / Tasmota HTTP
  if (device.protocol === 'tasmota') {
    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const bri = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      const res = await fetchWithTimeout(
        `http://${ip}/cm?cmnd=${encodeURIComponent(`Dimmer ${bri}`)}`,
        3000
      );
      if (!res || !res.response.ok) throw new Error(`Tasmota (${ip}) no respondió.`);
      return {
        updatedPatch: { isOn: true, brightness: bri },
        summary: `${device.name}: brillo al ${bri}%`,
      };
    }
    if (cmd.command === 'set_color') {
      const hex = resolveColorHex(cmd.textValue);
      const res = await fetchWithTimeout(
        `http://${ip}/cm?cmnd=${encodeURIComponent(`Color2 ${hex.replace('#', '')}`)}`,
        3000
      );
      if (!res || !res.response.ok) throw new Error(`Tasmota (${ip}) no aceptó color.`);
      return {
        updatedPatch: { isOn: true, colorHex: hex },
        summary: `${device.name}: color cambiado`,
      };
    }
    const targetOn = computeTargetOnState(device, cmd);
    const res = await fetchWithTimeout(
      `http://${ip}/cm?cmnd=${encodeURIComponent(`Power ${targetOn ? 'On' : 'Off'}`)}`,
      3000
    );
    if (!res || !res.response.ok) throw new Error(`Tasmota en ${ip} no respondió.`);
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 3. Sonoff eWeLink DIY Mode (:8081)
  if (device.protocol === 'sonoff_diy') {
    const targetOn = computeTargetOnState(device, cmd);
    const port = device.port || 8081;
    const res = await fetchWithTimeout(`http://${ip}:${port}/zeroconf/switch`, 3000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceid: '',
        data: { switch: targetOn ? 'on' : 'off' },
      }),
    });
    if (!res || !res.response.ok) {
      throw new Error(`Sonoff DIY en ${ip}:${port} no respondió.`);
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 4. WLED Smart LED Strip / Lamp (/json/state)
  if (device.protocol === 'wled') {
    const body: Record<string, any> = {};
    const patch: Partial<SmartDevice> = {};
    let label = '';

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      body.on = true;
      body.bri = Math.max(1, Math.round((pct / 100) * 255));
      patch.isOn = true;
      patch.brightness = pct;
      label = `brillo al ${pct}%`;
    } else if (cmd.command === 'set_color') {
      const hex = resolveColorHex(cmd.textValue);
      const [r, g, b] = hexToRgb(hex);
      body.on = true;
      body.seg = [{ col: [[r, g, b]] }];
      patch.isOn = true;
      patch.colorHex = hex;
      label = 'color actualizado';
    } else {
      const targetOn = computeTargetOnState(device, cmd);
      body.on = targetOn;
      patch.isOn = targetOn;
      label = targetOn ? 'encendida' : 'apagada';
    }

    const res = await fetchWithTimeout(`http://${ip}/json/state`, 3000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res || !res.response.ok) throw new Error(`WLED en ${ip} no respondió.`);
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label}`,
    };
  }

  // 5. ESPHome Local Web Server
  if (device.protocol === 'esphome') {
    const targetOn = computeTargetOnState(device, cmd);
    const slug = device.entityId || 'switch';
    const domain = device.category === 'light' ? 'light' : 'switch';
    const res = await fetchWithTimeout(
      `http://${ip}/${domain}/${slug}/${targetOn ? 'turn_on' : 'turn_off'}`,
      3000,
      { method: 'POST' }
    );
    if (!res || !res.response.ok) {
      throw new Error(
        `Nodo ESPHome (${ip}) no aceptó HTTP directo. Asegúrate de tener 'web_server:' activo en ESPHome o vincúlalo por Home Assistant.`
      );
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 6. TP-Link Kasa Local TCP :9999
  if (device.protocol === 'kasa_lan') {
    if (!LanScannerModule) {
      throw new Error('El control TCP directo de TP-Link Kasa requiere la app instalada en Android.');
    }

    if (device.category === 'light') {
      let lightState: Record<string, any> = {};
      const patch: Partial<SmartDevice> = {};
      let label = '';

      if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
        const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
        lightState = { on_off: 1, brightness: pct };
        patch.isOn = true;
        patch.brightness = pct;
        label = `brillo al ${pct}%`;
      } else if (cmd.command === 'set_color') {
        const hex = resolveColorHex(cmd.textValue);
        const [r, g, b] = hexToRgb(hex);
        const { hDeg, sPct } = rgbToHsv(r, g, b);
        lightState = { on_off: 1, color_temp: 0, hue: hDeg, saturation: sPct };
        patch.isOn = true;
        patch.colorHex = hex;
        label = 'color actualizado';
      } else {
        const targetOn = computeTargetOnState(device, cmd);
        lightState = { on_off: targetOn ? 1 : 0 };
        patch.isOn = targetOn;
        label = targetOn ? 'encendida' : 'apagada';
      }

      const payload = JSON.stringify({
        'smartlife.iot.smartbulb.lightingservice': {
          transition_light_state: lightState,
        },
      });
      const res = await LanScannerModule.kasaCommandAsync(ip!, payload);
      if (!res.ok) throw new Error(res.message);
      return {
        updatedPatch: patch,
        summary: `${device.name}: ${label}`,
      };
    }

    const targetOn = computeTargetOnState(device, cmd);
    const payload = JSON.stringify({
      system: { set_relay_state: { state: targetOn ? 1 : 0 } },
    });
    const res = await LanScannerModule.kasaCommandAsync(ip!, payload);
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 7. Philips Hue Bridge (1-tap Pairing) & Individual Philips Hue Lights
  if (device.protocol === 'hue_bridge') {
    const { token, lights } = await pairPhilipsHueBridge(ip!, device.authToken);
    return {
      updatedPatch: {
        authToken: token,
        needsPairing: false,
        controllable: true,
        pairingHint: `${lights.length} luces sincronizadas`,
      },
      extraDevices: lights,
      summary: `Puente Philips Hue vinculado: ${lights.length} luces listas para controlar.`,
    };
  }

  if (device.protocol === 'hue') {
    const bridge = device.bridgeIp || ip;
    const token = device.authToken;
    const lightId = device.hueLightId || '1';
    if (!bridge || !token) {
      throw new Error('Primero vincula tu puente Philips Hue presionando su botón físico.');
    }

    let body: Record<string, any> = {};
    const patch: Partial<SmartDevice> = {};
    let label = '';

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      body = { on: true, bri: Math.max(1, Math.min(254, Math.round((pct / 100) * 254))) };
      patch.isOn = true;
      patch.brightness = pct;
      label = `brillo al ${pct}%`;
    } else if (cmd.command === 'set_color') {
      const hex = resolveColorHex(cmd.textValue);
      const [r, g, b] = hexToRgb(hex);
      const { hDeg, sPct } = rgbToHsv(r, g, b);
      body = {
        on: true,
        hue: Math.round((hDeg / 360) * 65535),
        sat: Math.round((sPct / 100) * 254),
      };
      patch.isOn = true;
      patch.colorHex = hex;
      label = 'color actualizado';
    } else {
      const targetOn = computeTargetOnState(device, cmd);
      body = { on: targetOn };
      patch.isOn = targetOn;
      label = targetOn ? 'encendida' : 'apagada';
    }

    const res = await fetchWithTimeout(
      `http://${bridge}/api/${token}/lights/${lightId}/state`,
      3000,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    );
    if (!res || !res.response.ok) {
      throw new Error(`Puente Hue (${bridge}) no respondió.`);
    }
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label}`,
    };
  }

  // 8. Tuya / Smart Life Local TCP :6668 (AES-128)
  if (device.protocol === 'tuya_lan') {
    if (!device.tuyaDeviceId || !device.tuyaLocalKey || device.tuyaLocalKey.trim().length !== 16) {
      throw new Error(
        `Para controlar "${device.name}" por Wi‑Fi directo sin nube, toca el botón "Vincular / Configurar" en su tarjeta para ingresar su Device ID + Local Key (16 caracteres), o usa el botón "Pedir a Gemini" si ya lo tienes en Google Home.`
      );
    }
    if (!LanScannerModule) {
      throw new Error('El control TCP Tuya Local requiere la app instalada en tu celular Android.');
    }

    const dpId = device.tuyaDpId?.trim() || (device.category === 'light' ? '20' : '1');
    const targetOn = computeTargetOnState(device, cmd);
    const dps: Record<string, any> = {};

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      dps[dpId] = true;
      dps[dpId === '20' ? '22' : '2'] = dpId === '20' ? Math.round(pct * 10) : Math.round(pct * 2.55);
      const res = await LanScannerModule.tuyaLocalCommandAsync(
        ip!,
        device.tuyaDeviceId,
        device.tuyaLocalKey,
        JSON.stringify(dps),
        device.tuyaVersion || '3.3'
      );
      if (!res.ok) throw new Error(res.message);
      return {
        updatedPatch: { isOn: true, brightness: pct, needsPairing: false },
        summary: `${device.name}: brillo al ${pct}%`,
      };
    }

    dps[dpId] = targetOn;
    let res = await LanScannerModule.tuyaLocalCommandAsync(
      ip!,
      device.tuyaDeviceId,
      device.tuyaLocalKey,
      JSON.stringify(dps),
      device.tuyaVersion || '3.3'
    );
    // If default light DP '20' didn't work or user didn't specify, also send DP '1' for compatibility
    if (res.ok && !device.tuyaDpId && device.category === 'light') {
      await LanScannerModule.tuyaLocalCommandAsync(
        ip!,
        device.tuyaDeviceId,
        device.tuyaLocalKey,
        JSON.stringify({ '1': targetOn }),
        device.tuyaVersion || '3.3'
      );
    }
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: targetOn, needsPairing: false },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 9. Roku Smart TV & Streaming Stick (:8060 ECP)
  if (device.protocol === 'roku') {
    let endpoint = '/keypress/Home';
    let patch: Partial<SmartDevice> = {};
    let label = 'Comando enviado';

    switch (cmd.command) {
      case 'turn_on':
        if (device.mac && LanScannerModule) {
          await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
        }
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
        label = 'Silencio alternado';
        break;
      case 'media_play':
      case 'media_pause':
        endpoint = '/keypress/Play';
        label = 'Play/Pausa';
        break;
      case 'volume_up':
        endpoint = '/keypress/VolumeUp';
        patch = { volume: Math.min(100, (device.volume ?? 25) + 5) };
        label = 'Volumen +';
        break;
      case 'volume_down':
        endpoint = '/keypress/VolumeDown';
        patch = { volume: Math.max(0, (device.volume ?? 25) - 5) };
        label = 'Volumen -';
        break;
      case 'set_volume': {
        const current = device.volume ?? 25;
        const target = cmd.numericValue ?? current + 5;
        endpoint = target >= current ? '/keypress/VolumeUp' : '/keypress/VolumeDown';
        patch = { volume: target };
        label = 'Volumen ajustado';
        break;
      }
      case 'nav_up':
        endpoint = '/keypress/Up';
        label = 'Arriba';
        break;
      case 'nav_down':
        endpoint = '/keypress/Down';
        label = 'Abajo';
        break;
      case 'nav_left':
        endpoint = '/keypress/Left';
        label = 'Izquierda';
        break;
      case 'nav_right':
        endpoint = '/keypress/Right';
        label = 'Derecha';
        break;
      case 'nav_select':
        endpoint = '/keypress/Select';
        label = 'OK';
        break;
      case 'nav_back':
        endpoint = '/keypress/Back';
        label = 'Atrás';
        break;
      case 'nav_home':
        endpoint = '/keypress/Home';
        label = 'Inicio';
        break;
      case 'launch_app': {
        const appKey = (cmd.textValue || '').trim().toLowerCase();
        const appId = ROKU_APP_IDS[appKey];
        endpoint = appId ? `/launch/${appId}` : '/keypress/Home';
        patch = { isOn: true, appName: cmd.textValue || 'Home' };
        label = `Abriendo ${cmd.textValue || 'Home'}`;
        break;
      }
    }

    const res = await fetchWithTimeout(`http://${ip}:8060${endpoint}`, 3000, {
      method: 'POST',
    });
    if (!res || !res.response.ok) {
      throw new Error(`Roku TV en ${ip}:8060 no respondió.`);
    }
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label}`,
    };
  }

  // 10. Samsung Smart TV (Tizen WebSocket :8002 / :8001 + REST App Launch + Wake-on-LAN)
  if (device.protocol === 'samsung_tv') {
    if (!LanScannerModule) {
      throw new Error('El control de TV Samsung requiere instalar la app nativa en tu celular Android.');
    }

    if (cmd.command === 'pair') {
      const pairRes = await LanScannerModule.samsungTvCommandAsync(
        ip!,
        'PAIR_ONLY',
        device.authToken || ''
      );
      if (!pairRes.ok) throw new Error(pairRes.message);
      return {
        updatedPatch: {
          authToken: pairRes.token || device.authToken,
          needsPairing: false,
        },
        summary: `${device.name}: vinculada con éxito`,
      };
    }

    if (cmd.command === 'turn_on' || (cmd.command === 'toggle' && !device.isOn)) {
      if (device.mac) {
        await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
      }
      // Also attempt KEY_POWER in case TV is in soft standby with Wi-Fi active
      const wsRes = await LanScannerModule.samsungTvCommandAsync(
        ip!,
        'KEY_POWER',
        device.authToken || ''
      );
      if (!wsRes.ok && !device.mac) {
        throw new Error(wsRes.message);
      }
      return {
        updatedPatch: {
          isOn: true,
          ...(wsRes.token ? { authToken: wsRes.token, needsPairing: false } : {}),
        },
        summary: `${device.name}: señal de encendido enviada`,
      };
    }

    if (cmd.command === 'launch_app') {
      const appKey = (cmd.textValue || '').trim().toLowerCase();
      const candidateIds = SAMSUNG_APP_IDS[appKey] || [];
      for (const appId of candidateIds) {
        const rest = await fetchWithTimeout(`http://${ip}:8001/api/v2/applications/${appId}`, 2600, {
          method: 'POST',
        });
        if (rest && rest.response.ok) {
          return {
            updatedPatch: { isOn: true, appName: cmd.textValue },
            summary: `${device.name}: abriendo ${cmd.textValue}`,
          };
        }
      }
      // Fallback to Home key if specific app ID varies
      const homeRes = await LanScannerModule.samsungTvCommandAsync(
        ip!,
        'KEY_HOME',
        device.authToken || ''
      );
      if (!homeRes.ok) throw new Error(homeRes.message);
      return {
        updatedPatch: {
          isOn: true,
          ...(homeRes.token ? { authToken: homeRes.token, needsPairing: false } : {}),
        },
        summary: `${device.name}: menú Smart Hub abierto`,
      };
    }

    const keyMap: Partial<Record<DeviceCommand['command'], string>> = {
      turn_off: 'KEY_POWER',
      toggle: 'KEY_POWER',
      volume_up: 'KEY_VOLUP',
      volume_down: 'KEY_VOLDOWN',
      mute: 'KEY_MUTE',
      unmute: 'KEY_MUTE',
      media_play: 'KEY_PLAY',
      media_pause: 'KEY_PAUSE',
      nav_up: 'KEY_UP',
      nav_down: 'KEY_DOWN',
      nav_left: 'KEY_LEFT',
      nav_right: 'KEY_RIGHT',
      nav_select: 'KEY_ENTER',
      nav_back: 'KEY_RETURN',
      nav_home: 'KEY_HOME',
    };

    let samsungKey = keyMap[cmd.command] || 'KEY_ENTER';
    const patch: Partial<SmartDevice> = {};

    if (cmd.command === 'set_volume') {
      const cur = device.volume ?? 20;
      const target = cmd.numericValue ?? cur + 5;
      samsungKey = target >= cur ? 'KEY_VOLUP' : 'KEY_VOLDOWN';
      patch.volume = target;
    } else if (cmd.command === 'turn_off' || cmd.command === 'toggle') {
      patch.isOn = false;
    } else if (cmd.command === 'mute' || cmd.command === 'unmute') {
      patch.muted = !device.muted;
    }

    const res = await LanScannerModule.samsungTvCommandAsync(
      ip!,
      samsungKey,
      device.authToken || ''
    );
    if (!res.ok) throw new Error(res.message);
    if (res.token) {
      patch.authToken = res.token;
      patch.needsPairing = false;
    }
    return {
      updatedPatch: patch,
      summary: `${device.name}: comando ejecutado (${samsungKey.replace('KEY_', '')})`,
    };
  }

  // 11. LG WebOS Smart TV (SSAP WebSocket :3000 / :3001 + Wake-on-LAN)
  if (device.protocol === 'lg_webos') {
    if (!LanScannerModule) {
      throw new Error('El control de TV LG WebOS requiere instalar la app nativa en tu celular Android.');
    }

    if (cmd.command === 'pair') {
      const pairRes = await LanScannerModule.lgWebOsCommandAsync(
        ip!,
        'PAIR_ONLY',
        '',
        device.authToken || ''
      );
      if (!pairRes.ok) throw new Error(pairRes.message);
      return {
        updatedPatch: {
          authToken: pairRes.token || device.authToken,
          needsPairing: false,
        },
        summary: `${device.name}: TV LG vinculada con éxito`,
      };
    }

    if (cmd.command === 'turn_on' || (cmd.command === 'toggle' && !device.isOn)) {
      if (device.mac) {
        const wol = await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
        if (!wol.ok) throw new Error(wol.message);
        return {
          updatedPatch: { isOn: true },
          summary: `${device.name}: encendido enviado por Wake-on-LAN`,
        };
      }
      throw new Error(
        `Cuando una TV LG está apagada, se enciende por Wake-on-LAN. Toca el lápiz en la tarjeta para guardar su MAC Wi‑Fi (ej. en Ajustes de Red del TV) o enciéndela una vez con su control para vincularla.`
      );
    }

    let uri = 'ssap://system.notifications/createToast';
    let payload: Record<string, any> = { message: 'CasaVoz conectado' };
    const patch: Partial<SmartDevice> = {};
    let label = 'Comando enviado';

    switch (cmd.command) {
      case 'turn_off':
      case 'toggle':
        uri = 'ssap://system/turnOff';
        payload = {};
        patch.isOn = false;
        label = 'Apagada';
        break;
      case 'volume_up':
        uri = 'ssap://audio/volumeUp';
        payload = {};
        patch.volume = Math.min(100, (device.volume ?? 20) + 5);
        label = 'Volumen +';
        break;
      case 'volume_down':
        uri = 'ssap://audio/volumeDown';
        payload = {};
        patch.volume = Math.max(0, (device.volume ?? 20) - 5);
        label = 'Volumen -';
        break;
      case 'set_volume': {
        const vol = Math.max(0, Math.min(100, Math.round(cmd.numericValue ?? 25)));
        uri = 'ssap://audio/setVolume';
        payload = { volume: vol };
        patch.volume = vol;
        label = `Volumen al ${vol}%`;
        break;
      }
      case 'mute':
      case 'unmute': {
        const nextMute = cmd.command === 'mute' ? true : cmd.command === 'unmute' ? false : !device.muted;
        uri = 'ssap://audio/setMute';
        payload = { mute: nextMute };
        patch.muted = nextMute;
        label = nextMute ? 'Silenciada' : 'Sonido activado';
        break;
      }
      case 'media_play':
        uri = 'ssap://media.controls/play';
        payload = {};
        label = 'Reproducir';
        break;
      case 'media_pause':
        uri = 'ssap://media.controls/pause';
        payload = {};
        label = 'Pausa';
        break;
      case 'nav_home':
        uri = 'ssap://system.launcher/launch';
        payload = { id: 'com.webos.app.home' };
        label = 'Inicio';
        break;
      case 'launch_app': {
        const appKey = (cmd.textValue || '').trim().toLowerCase();
        const lgAppId = LG_WEBOS_APP_IDS[appKey] || 'youtube.leanback.v4';
        uri = 'ssap://system.launcher/launch';
        payload = { id: lgAppId };
        patch.isOn = true;
        patch.appName = cmd.textValue;
        label = `Abriendo ${cmd.textValue}`;
        break;
      }
      default:
        uri = 'ssap://media.controls/play';
        payload = {};
        break;
    }

    const res = await LanScannerModule.lgWebOsCommandAsync(
      ip!,
      uri,
      Object.keys(payload).length > 0 ? JSON.stringify(payload) : '',
      device.authToken || ''
    );
    if (!res.ok) throw new Error(res.message);
    if (res.token) {
      patch.authToken = res.token;
      patch.needsPairing = false;
    }
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label}`,
    };
  }

  // 12. Sony Bravia Smart TV (/sony/system & /sony/audio with PSK)
  if (device.protocol === 'sony_bravia') {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (device.authToken) {
      headers['X-Auth-PSK'] = device.authToken;
    }

    if (cmd.command === 'turn_on' || cmd.command === 'turn_off' || cmd.command === 'toggle') {
      const targetOn = computeTargetOnState(device, cmd);
      if (targetOn && device.mac && LanScannerModule) {
        await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
      }
      const res = await fetchWithTimeout(`http://${ip}/sony/system`, 3000, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          method: 'setPowerStatus',
          id: 55,
          params: [{ status: targetOn }],
          version: '1.0',
        }),
      });
      if (!res || !res.response.ok) {
        throw new Error(
          `TV Sony Bravia (${ip}) requiere clave PSK. Configura 'Clave Precompartida' en Ajustes de Red del TV e ingrésala tocando Editar en esta tarjeta.`
        );
      }
      return {
        updatedPatch: { isOn: targetOn, needsPairing: false },
        summary: `${device.name} ${targetOn ? 'encendida' : 'apagada'}`,
      };
    }

    if (
      cmd.command === 'set_volume' ||
      cmd.command === 'volume_up' ||
      cmd.command === 'volume_down'
    ) {
      const volVal =
        cmd.command === 'volume_up'
          ? '+5'
          : cmd.command === 'volume_down'
          ? '-5'
          : String(Math.max(0, Math.min(100, Math.round(cmd.numericValue ?? 25))));
      const res = await fetchWithTimeout(`http://${ip}/sony/audio`, 3000, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          method: 'setAudioVolume',
          id: 60,
          params: [{ target: 'speaker', volume: volVal }],
          version: '1.0',
        }),
      });
      if (!res || !res.response.ok) throw new Error(`Sony Bravia (${ip}) rechazó ajuste de volumen.`);
      return {
        updatedPatch:
          cmd.numericValue !== undefined ? { volume: Math.round(cmd.numericValue) } : {},
        summary: `${device.name}: volumen ajustado (${volVal})`,
      };
    }

    if (cmd.command === 'mute' || cmd.command === 'unmute') {
      const nextMute = cmd.command === 'mute' ? true : !device.muted;
      const res = await fetchWithTimeout(`http://${ip}/sony/audio`, 3000, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          method: 'setAudioMute',
          id: 61,
          params: [{ status: nextMute }],
          version: '1.0',
        }),
      });
      if (!res || !res.response.ok) throw new Error(`Sony Bravia (${ip}) no respondió.`);
      return {
        updatedPatch: { muted: nextMute },
        summary: `${device.name}: ${nextMute ? 'silenciada' : 'sonido activo'}`,
      };
    }
  }

  // 13. Chromecast / Google TV / Android TV (DIAL :8008 + UPnP fallback)
  if (device.protocol === 'chromecast') {
    if (cmd.command === 'launch_app' || cmd.command === 'turn_on') {
      const appKey = (cmd.textValue || 'youtube').trim().toLowerCase();
      const dialApp = DIAL_APP_NAMES[appKey] || 'YouTube';
      const res = await fetchWithTimeout(`http://${ip}:8008/apps/${dialApp}`, 3000, {
        method: 'POST',
      });
      if (res && (res.response.ok || res.response.status === 201)) {
        return {
          updatedPatch: { isOn: true, appName: cmd.textValue || dialApp },
          summary: `${device.name}: iniciando ${cmd.textValue || dialApp} (HDMI-CEC activo)`,
        };
      }
    }

    if (cmd.command === 'turn_off') {
      await fetchWithTimeout(`http://${ip}:8008/apps/YouTube/run`, 2000, { method: 'DELETE' });
      await fetchWithTimeout(`http://${ip}:8008/apps/Netflix/run`, 2000, { method: 'DELETE' });
      return {
        updatedPatch: { isOn: false, appName: undefined },
        summary: `${device.name}: reproducción detenida`,
      };
    }

    if (device.upnpRenderingUrl || device.upnpAvTransportUrl) {
      // Delegate volume/play/pause to UPnP handler below
    } else {
      throw new Error(
        `En Chromecast / Google TV (${ip}) puedes abrir YouTube/Netflix desde la tarjeta o usar el botón "Pedir a Gemini" para control de voz Google Cast.`
      );
    }
  }

  // 14. Universal UPnP / DLNA Smart TVs & Wi-Fi Speakers (Sonos, Bose, TCL, Hisense, Philips, DLNA)
  if (
    device.protocol === 'upnp_tv' ||
    device.protocol === 'upnp_speaker' ||
    device.upnpRenderingUrl ||
    device.upnpAvTransportUrl
  ) {
    if ((cmd.command === 'turn_on' || cmd.command === 'toggle') && !device.isOn && device.mac) {
      const msg = await triggerWakeOnLanForDevice(device);
      return {
        updatedPatch: { isOn: true },
        summary: `${device.name}: ${msg}`,
      };
    }

    if (
      (cmd.command === 'set_volume' ||
        cmd.command === 'volume_up' ||
        cmd.command === 'volume_down') &&
      device.upnpRenderingUrl
    ) {
      const cur = device.volume ?? 25;
      const nextVol =
        cmd.command === 'volume_up'
          ? Math.min(100, cur + 8)
          : cmd.command === 'volume_down'
          ? Math.max(0, cur - 8)
          : Math.max(0, Math.min(100, Math.round(cmd.numericValue ?? 30)));

      const ok = await sendUpnpSoapAction(
        device.upnpRenderingUrl,
        'urn:schemas-upnp-org:service:RenderingControl:1',
        'SetVolume',
        `<Channel>Master</Channel><DesiredVolume>${nextVol}</DesiredVolume>`
      );
      if (!ok) throw new Error(`${device.name} no aceptó control de volumen UPnP.`);
      return {
        updatedPatch: { volume: nextVol, isOn: true },
        summary: `${device.name}: volumen al ${nextVol}%`,
      };
    }

    if ((cmd.command === 'mute' || cmd.command === 'unmute') && device.upnpRenderingUrl) {
      const nextMute = cmd.command === 'mute' ? true : cmd.command === 'unmute' ? false : !device.muted;
      const ok = await sendUpnpSoapAction(
        device.upnpRenderingUrl,
        'urn:schemas-upnp-org:service:RenderingControl:1',
        'SetMute',
        `<Channel>Master</Channel><DesiredMute>${nextMute ? 1 : 0}</DesiredMute>`
      );
      if (!ok) throw new Error(`${device.name} no aceptó comando Mute UPnP.`);
      return {
        updatedPatch: { muted: nextMute },
        summary: `${device.name}: ${nextMute ? 'silenciado' : 'sonido activado'}`,
      };
    }

    if (
      (cmd.command === 'media_play' ||
        cmd.command === 'media_pause' ||
        cmd.command === 'turn_off') &&
      device.upnpAvTransportUrl
    ) {
      const soapCmd =
        cmd.command === 'media_play'
          ? 'Play'
          : cmd.command === 'media_pause'
          ? 'Pause'
          : 'Stop';
      const extraArgs = soapCmd === 'Play' ? '<Speed>1</Speed>' : '';
      const ok = await sendUpnpSoapAction(
        device.upnpAvTransportUrl,
        'urn:schemas-upnp-org:service:AVTransport:1',
        soapCmd,
        extraArgs
      );
      if (!ok) throw new Error(`${device.name} no aceptó ${soapCmd} UPnP.`);
      return {
        updatedPatch: cmd.command === 'turn_off' ? { isOn: false } : { isOn: true },
        summary: `${device.name}: ${soapCmd}`,
      };
    }

    throw new Error(
      `Este equipo UPnP (${device.name}) soporta control multimedia o Wake-on-LAN. Si es una TV Samsung, LG, Sony o Roku, toca Editar (lápiz) y elige su marca para activar el control remoto completo.`
    );
  }

  // 15. Wake-on-LAN Computer / Server
  if (device.protocol === 'wol_pc') {
    if (cmd.command === 'turn_off') {
      throw new Error(
        `Por seguridad, Windows/Mac no permiten apagar una PC sin agente remoto. Puedes encenderla por Wi‑Fi con Wake-on-LAN.`
      );
    }
    const msg = await triggerWakeOnLanForDevice(device);
    return {
      updatedPatch: { isOn: true },
      summary: `${device.name}: ${msg}`,
    };
  }

  // 16. Custom HTTP / Webhook Device (DIY ESP32, Arduino, IP Relays)
  if (device.protocol === 'custom_http') {
    const targetOn = computeTargetOnState(device, cmd);
    const targetUrl = targetOn ? device.customOnUrl : device.customOffUrl;
    if (!targetUrl) {
      throw new Error(
        `Configura las URLs HTTP de Encendido y Apagado tocando el botón Editar en ${device.name}.`
      );
    }
    const res = await fetchWithTimeout(targetUrl, 3500, {
      method: device.customMethod || 'GET',
    });
    if (!res || !res.response.ok) {
      throw new Error(`La URL ${targetUrl} no respondió correctamente.`);
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'} vía HTTP`,
    };
  }

  // 17. Tapo or Generic LAN Device -> Clear actionable guidance
  if (device.protocol === 'tapo_lan') {
    throw new Error(
      `TP-Link Tapo (${ip}) cifra su puerto local con tu cuenta TP-Link. Usa el botón "Pedir a Gemini" en la tarjeta para prenderlo/apagarlo vía Google Home, o vincúlalo en Home Assistant.`
    );
  }

  throw new Error(
    `Toca "Configurar" (lápiz) en "${device.name}" (${ip}) para elegir su marca/controlador (TV Samsung, LG, Roku, Sony, Kasa, Shelly, Tuya, WLED o Wake-on-LAN).`
  );
}
