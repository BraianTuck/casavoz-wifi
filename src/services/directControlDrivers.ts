import LanScannerModule from '../../modules/lan-scanner';
import { DeviceCommand, SmartDevice } from '../types/devices';
import { sendDirectOrderToGeminiApp } from './geminiAppBridge';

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

export function rgbToHsv(
  r: number,
  g: number,
  b: number
): { hDeg: number; sPct: number; vPct: number } {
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
          'Toca una sola vez el botón redondo encima de tu puente Philips Hue y vuelve a presionar aquí.'
        );
      }
      throw new Error(`Hue Bridge: ${first.error.description || 'error de conexión'}`);
    }
    token = first?.success?.username || '';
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
    const bri =
      typeof rawLight.state?.bri === 'number'
        ? Math.round((rawLight.state.bri / 254) * 100)
        : undefined;
    lights.push({
      id: `hue:${bridgeIp}:${lightId}`,
      name: rawLight.name || `Luz Hue ${lightId}`,
      room: 'Luces y Enchufes',
      category: isPlug ? 'switch' : 'light',
      protocol: 'hue',
      ip: bridgeIp,
      bridgeIp,
      hueLightId: lightId,
      authToken: token,
      discoverySource: 'Philips Hue Wi‑Fi',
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

/**
 * Zero-Key Bridge for cloud-encrypted ecosystems (Smart Life / Tuya, TP-Link Tapo, Midea AC, Xiaomi Mi Home):
 * Sends the natural-language Google Home command directly to the phone's installed Gemini app
 * so the user NEVER has to hunt for cryptographic developer keys!
 */
async function bridgeZeroKeyCommandViaGemini(
  device: SmartDevice,
  cmd: DeviceCommand
): Promise<{ updatedPatch: Partial<SmartDevice>; summary: string }> {
  // Clean IP suffix from display name so Google Home matches the device cleanly
  const cleanName = device.name.replace(/\s*\(\d+\.\d+\.\d+\.\d+\)\s*/g, '').trim() || device.name;
  let phrase = `@Google Home Enciende ${cleanName}`;
  const patch: Partial<SmartDevice> = {};

  switch (cmd.command) {
    case 'turn_on':
      phrase = `@Google Home Enciende ${cleanName}`;
      patch.isOn = true;
      break;
    case 'turn_off':
      phrase = `@Google Home Apaga ${cleanName}`;
      patch.isOn = false;
      break;
    case 'toggle':
      phrase = `@Google Home ${device.isOn ? 'Apaga' : 'Enciende'} ${cleanName}`;
      patch.isOn = !device.isOn;
      break;
    case 'set_brightness': {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue ?? 75)));
      phrase = `@Google Home Pon el brillo de ${cleanName} al ${pct} por ciento`;
      patch.isOn = true;
      patch.brightness = pct;
      break;
    }
    case 'set_color':
      phrase = `@Google Home Pon ${cleanName} en color ${cmd.textValue || 'cálido'}`;
      patch.isOn = true;
      patch.colorHex = resolveColorHex(cmd.textValue);
      break;
    case 'set_temperature': {
      const temp = Math.max(16, Math.min(30, Math.round(cmd.numericValue ?? 23)));
      phrase = `@Google Home Pon ${cleanName} a ${temp} grados`;
      patch.isOn = true;
      patch.temperature = temp;
      break;
    }
    case 'set_hvac_mode': {
      if (cmd.textValue === 'off') {
        phrase = `@Google Home Apaga ${cleanName}`;
        patch.isOn = false;
        patch.hvacMode = 'off';
      } else {
        const modeEs = cmd.textValue === 'heat' ? 'calor' : cmd.textValue === 'cool' ? 'frío' : 'automático';
        phrase = `@Google Home Pon ${cleanName} en modo ${modeEs}`;
        patch.isOn = true;
        patch.hvacMode = (cmd.textValue as SmartDevice['hvacMode']) || 'cool';
      }
      break;
    }
    default:
      phrase = `@Google Home ${device.isOn ? 'Apaga' : 'Enciende'} ${cleanName}`;
      patch.isOn = !device.isOn;
      break;
  }

  if (patch.isOn && device.mac && LanScannerModule) {
    await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(device.ip));
  }

  await sendDirectOrderToGeminiApp(phrase);
  return {
    updatedPatch: patch,
    summary: `Enviado sin llaves a tu App Gemini: "${phrase}" (tip: ponle en Editar el mismo nombre que tiene en Smart Life / Google Home)`,
  };
}

export async function triggerWakeOnLanForDevice(device: SmartDevice): Promise<string> {
  if (!device.mac) {
    throw new Error(`Aún no se detectó la MAC de ${device.name}.`);
  }
  if (!LanScannerModule) {
    throw new Error('Wake-on-LAN requiere la app instalada en Android.');
  }
  const res = await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(device.ip));
  if (!res.ok) throw new Error(res.message);
  return res.message;
}

export async function executeDirectLanDriverCommand(
  device: SmartDevice,
  cmd: DeviceCommand
): Promise<{ updatedPatch: Partial<SmartDevice>; summary: string; extraDevices?: SmartDevice[] }> {
  const ip = device.ip || device.bridgeIp;

  if (cmd.command === 'wake_on_lan') {
    const msg = await triggerWakeOnLanForDevice(device);
    return {
      updatedPatch: { isOn: true },
      summary: `${device.name}: ${msg}`,
    };
  }

  // 1. Philips WiZ Smart Bulbs & Plugs (UDP :38899 — 100% Zero Key!)
  if (device.protocol === 'wiz_lan') {
    if (!LanScannerModule || !ip) {
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }

    let params: Record<string, any> = {};
    const patch: Partial<SmartDevice> = {};
    let label = '';

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(10, Math.min(100, Math.round(cmd.numericValue)));
      params = { state: true, dimming: pct };
      patch.isOn = true;
      patch.brightness = pct;
      label = `brillo al ${pct}%`;
    } else if (cmd.command === 'set_color') {
      const hex = resolveColorHex(cmd.textValue);
      const [r, g, b] = hexToRgb(hex);
      params = { state: true, r, g, b };
      patch.isOn = true;
      patch.colorHex = hex;
      label = 'color actualizado';
    } else {
      const targetOn = computeTargetOnState(device, cmd);
      params = { state: targetOn };
      patch.isOn = targetOn;
      label = targetOn ? 'encendido' : 'apagado';
    }

    const res = await LanScannerModule.wizCommandAsync(
      ip,
      JSON.stringify({ id: 1, method: 'setPilot', params })
    );
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label} vía Wi‑Fi directo`,
    };
  }

  // 2. Panavox / Gree / EWPE Smart Air Conditioner (UDP :7000 — Auto-Bind, 100% Zero User Key!)
  if (device.protocol === 'gree_ac') {
    if (!LanScannerModule || !ip) {
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }

    let cols: string[] = ['Pow'];
    let dat: number[] = [1];
    const patch: Partial<SmartDevice> = {};
    let label = '';

    if (cmd.command === 'set_temperature') {
      const temp = Math.max(16, Math.min(30, Math.round(cmd.numericValue ?? 23)));
      cols = ['Pow', 'SetTem', 'TemUn'];
      dat = [1, temp, 0];
      patch.isOn = true;
      patch.temperature = temp;
      if (!device.hvacMode || device.hvacMode === 'off') patch.hvacMode = 'cool';
      label = `encendido a ${temp} °C`;
    } else if (cmd.command === 'set_hvac_mode') {
      if (cmd.textValue === 'off') {
        cols = ['Pow'];
        dat = [0];
        patch.isOn = false;
        patch.hvacMode = 'off';
        label = 'apagado';
      } else {
        const modeMap: Record<string, number> = {
          auto: 0,
          cool: 1,
          fan_only: 3,
          heat: 4,
        };
        const mInt = modeMap[cmd.textValue || 'cool'] ?? 1;
        cols = ['Pow', 'Mod'];
        dat = [1, mInt];
        patch.isOn = true;
        patch.hvacMode = (cmd.textValue as SmartDevice['hvacMode']) || 'cool';
        label = `modo ${cmd.textValue === 'heat' ? 'Calor' : cmd.textValue === 'cool' ? 'Frío' : 'Auto'}`;
      }
    } else {
      const targetOn = computeTargetOnState(device, cmd);
      cols = ['Pow'];
      dat = [targetOn ? 1 : 0];
      patch.isOn = targetOn;
      label = targetOn ? 'encendido' : 'apagado';
    }

    const res = await LanScannerModule.greeAcCommandAsync(
      ip,
      JSON.stringify(cols),
      JSON.stringify(dat)
    );
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label} vía Wi‑Fi directo`,
    };
  }

  // 3. Xiaomi / Yeelight Wi-Fi Bulbs & Lamps (TCP :55443 — Zero Key!)
  if (device.protocol === 'yeelight') {
    if (!LanScannerModule || !ip) {
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      await LanScannerModule.yeelightCommandAsync(
        ip,
        'set_power',
        JSON.stringify(['on', 'smooth', 200])
      );
      const res = await LanScannerModule.yeelightCommandAsync(
        ip,
        'set_bright',
        JSON.stringify([pct, 'smooth', 250])
      );
      if (!res.ok) return bridgeZeroKeyCommandViaGemini(device, cmd);
      return {
        updatedPatch: { isOn: true, brightness: pct },
        summary: `${device.name}: brillo al ${pct}%`,
      };
    }

    if (cmd.command === 'set_color') {
      const hex = resolveColorHex(cmd.textValue);
      const [r, g, b] = hexToRgb(hex);
      const rgbInt = (r << 16) + (g << 8) + b;
      await LanScannerModule.yeelightCommandAsync(
        ip,
        'set_power',
        JSON.stringify(['on', 'smooth', 200])
      );
      const res = await LanScannerModule.yeelightCommandAsync(
        ip,
        'set_rgb',
        JSON.stringify([rgbInt, 'smooth', 250])
      );
      if (!res.ok) return bridgeZeroKeyCommandViaGemini(device, cmd);
      return {
        updatedPatch: { isOn: true, colorHex: hex },
        summary: `${device.name}: color actualizado`,
      };
    }

    const targetOn = computeTargetOnState(device, cmd);
    const res = await LanScannerModule.yeelightCommandAsync(
      ip,
      'set_power',
      JSON.stringify([targetOn ? 'on' : 'off', 'smooth', 250])
    );
    if (!res.ok) return bridgeZeroKeyCommandViaGemini(device, cmd);
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendida' : 'apagada'} vía Wi‑Fi directo`,
    };
  }

  // 4. Govee Wi-Fi Lights (UDP :4003 — Zero Key!)
  if (device.protocol === 'govee_lan' && LanScannerModule && ip) {
    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      const res = await LanScannerModule.goveeCommandAsync(
        ip,
        JSON.stringify({ msg: { cmd: 'brightness', data: { value: pct } } })
      );
      if (!res.ok) throw new Error(res.message);
      return {
        updatedPatch: { isOn: true, brightness: pct },
        summary: `${device.name}: brillo al ${pct}%`,
      };
    }
    if (cmd.command === 'set_color') {
      const hex = resolveColorHex(cmd.textValue);
      const [r, g, b] = hexToRgb(hex);
      const res = await LanScannerModule.goveeCommandAsync(
        ip,
        JSON.stringify({
          msg: { cmd: 'colorwc', data: { color: { r, g, b }, colorTemInKelvin: 0 } },
        })
      );
      if (!res.ok) throw new Error(res.message);
      return {
        updatedPatch: { isOn: true, colorHex: hex },
        summary: `${device.name}: color actualizado`,
      };
    }
    const targetOn = computeTargetOnState(device, cmd);
    const res = await LanScannerModule.goveeCommandAsync(
      ip,
      JSON.stringify({ msg: { cmd: 'turn', data: { value: targetOn ? 1 : 0 } } })
    );
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendida' : 'apagada'} vía Wi‑Fi directo`,
    };
  }

  // 5. LIFX Wi-Fi Bulbs (UDP :56700 — Zero Key!)
  if (device.protocol === 'lifx_lan' && LanScannerModule && ip) {
    const targetOn =
      cmd.command === 'set_brightness' ? true : computeTargetOnState(device, cmd);
    const bri =
      cmd.command === 'set_brightness' && cmd.numericValue !== undefined
        ? Math.max(1, Math.min(100, Math.round(cmd.numericValue)))
        : device.brightness ?? 100;
    const res = await LanScannerModule.lifxCommandAsync(ip, targetOn, bri);
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: targetOn, brightness: bri },
      summary: res.message,
    };
  }

  // 6. Shelly Gen1 / Gen2 / Gen3 (HTTP :80 — Zero Key!)
  if (device.protocol === 'shelly' && ip) {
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
          throw new Error(`Este Shelly (${ip}) es un interruptor de encendido/apagado.`);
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
            throw new Error(`Shelly en ${ip} no respondió.`);
          }
        }
      }
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'} vía Wi‑Fi directo`,
    };
  }

  // 7. Sonoff / Tasmota HTTP (:80 — Zero Key!)
  if (device.protocol === 'tasmota' && ip) {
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
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'} vía Wi‑Fi directo`,
    };
  }

  // 8. Sonoff eWeLink DIY (:8081 — Zero Key!)
  if (device.protocol === 'sonoff_diy' && ip) {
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
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'} vía Wi‑Fi directo`,
    };
  }

  // 9. WLED Smart LED Strip / Lamp (:80 — Zero Key!)
  if (device.protocol === 'wled' && ip) {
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

  // 10. ESPHome Local Web Server
  if (device.protocol === 'esphome' && ip) {
    const targetOn = computeTargetOnState(device, cmd);
    const slug = device.entityId || 'switch';
    const domain = device.category === 'light' ? 'light' : 'switch';
    const res = await fetchWithTimeout(
      `http://${ip}/${domain}/${slug}/${targetOn ? 'turn_on' : 'turn_off'}`,
      2600,
      { method: 'POST' }
    );
    if (!res || !res.response.ok) {
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 11. TP-Link Kasa Local TCP/UDP :9999 (Zero Key!)
  if (device.protocol === 'kasa_lan' && ip) {
    if (!LanScannerModule) {
      return bridgeZeroKeyCommandViaGemini(device, cmd);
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
      const res = await LanScannerModule.kasaCommandAsync(ip, payload);
      if (!res.ok) return bridgeZeroKeyCommandViaGemini(device, cmd);
      return {
        updatedPatch: patch,
        summary: `${device.name}: ${label} vía Wi‑Fi directo`,
      };
    }

    const targetOn = computeTargetOnState(device, cmd);
    const payload = JSON.stringify({
      system: { set_relay_state: { state: targetOn ? 1 : 0 } },
    });
    const res = await LanScannerModule.kasaCommandAsync(ip, payload);
    if (!res.ok) return bridgeZeroKeyCommandViaGemini(device, cmd);
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'} vía Wi‑Fi directo`,
    };
  }

  // 12. Philips Hue Bridge (1-tap physical button) & Individual Hue Bulbs
  if (device.protocol === 'hue_bridge' && ip) {
    const { token, lights } = await pairPhilipsHueBridge(ip, device.authToken);
    return {
      updatedPatch: {
        authToken: token,
        needsPairing: false,
        controllable: true,
      },
      extraDevices: lights,
      summary: `Puente Philips Hue conectado: ${lights.length} luces importadas.`,
    };
  }

  if (device.protocol === 'hue') {
    const bridge = device.bridgeIp || ip;
    const token = device.authToken;
    const lightId = device.hueLightId || '1';
    if (!bridge || !token) {
      return bridgeZeroKeyCommandViaGemini(device, cmd);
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
    if (!res || !res.response.ok) throw new Error(`Puente Hue (${bridge}) no respondió.`);
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label}`,
    };
  }

  // 13. Tuya / Smart Life: Zero-Key automatic bridge to Gemini (@Google Home), or local TCP if key exists
  if (device.protocol === 'tuya_lan') {
    if (
      LanScannerModule &&
      ip &&
      device.tuyaDeviceId &&
      device.tuyaLocalKey &&
      device.tuyaLocalKey.trim().length === 16
    ) {
      const dpId = device.tuyaDpId?.trim() || (device.category === 'light' ? '20' : '1');
      const targetOn = computeTargetOnState(device, cmd);
      const res = await LanScannerModule.tuyaLocalCommandAsync(
        ip,
        device.tuyaDeviceId,
        device.tuyaLocalKey,
        JSON.stringify({ [dpId]: targetOn }),
        device.tuyaVersion || '3.3'
      );
      if (res.ok) {
        return {
          updatedPatch: { isOn: targetOn },
          summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'} vía Wi‑Fi local`,
        };
      }
    }
    return bridgeZeroKeyCommandViaGemini(device, cmd);
  }

  // 14. Roku Smart TV & Stick (:8060 ECP — Zero Key!)
  if (device.protocol === 'roku' && ip) {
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

  // 15. Samsung Smart TV (:8001/:8002 + Wake-on-LAN — Zero manual key!)
  if (device.protocol === 'samsung_tv' && ip) {
    if (!LanScannerModule) {
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }

    if (cmd.command === 'turn_on' || (cmd.command === 'toggle' && !device.isOn)) {
      if (device.mac) {
        await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
      }
      const wsRes = await LanScannerModule.samsungTvCommandAsync(
        ip,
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
        summary: `${device.name}: encendido enviado`,
      };
    }

    if (cmd.command === 'launch_app') {
      const appKey = (cmd.textValue || '').trim().toLowerCase();
      const candidateIds = SAMSUNG_APP_IDS[appKey] || [];
      for (const appId of candidateIds) {
        const rest = await fetchWithTimeout(
          `http://${ip}:8001/api/v2/applications/${appId}`,
          2600,
          { method: 'POST' }
        );
        if (rest && rest.response.ok) {
          return {
            updatedPatch: { isOn: true, appName: cmd.textValue },
            summary: `${device.name}: abriendo ${cmd.textValue}`,
          };
        }
      }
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
      ip,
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
      summary: `${device.name}: orden ejecutada`,
    };
  }

  // 16. LG WebOS Smart TV (:3000/:3001 + Wake-on-LAN — Zero manual key!)
  if (device.protocol === 'lg_webos' && ip) {
    if (!LanScannerModule) {
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }

    if (cmd.command === 'turn_on' || (cmd.command === 'toggle' && !device.isOn)) {
      if (device.mac) {
        await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
        return {
          updatedPatch: { isOn: true },
          summary: `${device.name}: encendido enviado por Wi‑Fi (Wake-on-LAN)`,
        };
      }
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }

    let uri = 'ssap://system/turnOff';
    let payload: Record<string, any> = {};
    const patch: Partial<SmartDevice> = {};
    let label = 'Comando enviado';

    switch (cmd.command) {
      case 'turn_off':
      case 'toggle':
        uri = 'ssap://system/turnOff';
        patch.isOn = false;
        label = 'Apagada';
        break;
      case 'volume_up':
        uri = 'ssap://audio/volumeUp';
        patch.volume = Math.min(100, (device.volume ?? 20) + 5);
        label = 'Volumen +';
        break;
      case 'volume_down':
        uri = 'ssap://audio/volumeDown';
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
        const nextMute =
          cmd.command === 'mute' ? true : cmd.command === 'unmute' ? false : !device.muted;
        uri = 'ssap://audio/setMute';
        payload = { mute: nextMute };
        patch.muted = nextMute;
        label = nextMute ? 'Silenciada' : 'Sonido activado';
        break;
      }
      case 'media_play':
        uri = 'ssap://media.controls/play';
        label = 'Reproducir';
        break;
      case 'media_pause':
        uri = 'ssap://media.controls/pause';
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
    }

    const res = await LanScannerModule.lgWebOsCommandAsync(
      ip,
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

  // 17. Sony Bravia Smart TV (Tries Zero-Key Simple IP TCP :20060 + default PSKs + UPnP)
  if (device.protocol === 'sony_bravia' && ip) {
    if (cmd.command === 'turn_on' || cmd.command === 'turn_off' || cmd.command === 'toggle') {
      const targetOn = computeTargetOnState(device, cmd);
      if (targetOn && device.mac && LanScannerModule) {
        await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
      }
      if (LanScannerModule) {
        const simple = await LanScannerModule.sonySimpleIpCommandAsync(
          ip,
          targetOn ? '*SCPOWR0000000000000001' : '*SCPOWR0000000000000000'
        );
        if (simple.ok) {
          return {
            updatedPatch: { isOn: targetOn },
            summary: `${device.name} ${targetOn ? 'encendida' : 'apagada'} vía Wi‑Fi directo`,
          };
        }
      }

      for (const candidatePsk of [device.authToken || '', '0000', '1111']) {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (candidatePsk) headers['X-Auth-PSK'] = candidatePsk;
        const res = await fetchWithTimeout(`http://${ip}/sony/system`, 1800, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            method: 'setPowerStatus',
            id: 55,
            params: [{ status: targetOn }],
            version: '1.0',
          }),
        });
        if (res && res.response.ok) {
          return {
            updatedPatch: { isOn: targetOn, authToken: candidatePsk || undefined },
            summary: `${device.name} ${targetOn ? 'encendida' : 'apagada'}`,
          };
        }
      }
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }
  }

  // 18. Chromecast / Google TV / Android TV / Panavox Google TV (:8008 DIAL + UPnP)
  if (device.protocol === 'chromecast' && ip) {
    if (cmd.command === 'launch_app' || cmd.command === 'turn_on' || (cmd.command === 'toggle' && !device.isOn)) {
      if (device.mac && LanScannerModule) {
        await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
      }
      const appKey = (cmd.textValue || 'youtube').trim().toLowerCase();
      const dialApp = DIAL_APP_NAMES[appKey] || 'YouTube';
      const res = await fetchWithTimeout(`http://${ip}:8008/apps/${dialApp}`, 2800, {
        method: 'POST',
      });
      if (res && (res.response.ok || res.response.status === 201)) {
        return {
          updatedPatch: { isOn: true, appName: cmd.textValue || dialApp },
          summary: `${device.name}: encendido / abriendo ${cmd.textValue || dialApp}`,
        };
      }
      return bridgeZeroKeyCommandViaGemini(device, cmd);
    }

    if (cmd.command === 'turn_off' || (cmd.command === 'toggle' && device.isOn)) {
      await fetchWithTimeout(`http://${ip}:8008/apps/YouTube/run`, 1800, { method: 'DELETE' });
      await fetchWithTimeout(`http://${ip}:8008/apps/Netflix/run`, 1800, { method: 'DELETE' });
      return {
        updatedPatch: { isOn: false, appName: undefined },
        summary: `${device.name}: reproducción detenida`,
      };
    }
  }

  // 19. Universal UPnP / DLNA Smart TVs (Panavox, Hisense, TCL, Philips) & Speakers (Sonos, Bose)
  if (
    device.protocol === 'upnp_tv' ||
    device.protocol === 'upnp_speaker' ||
    device.upnpRenderingUrl ||
    device.upnpAvTransportUrl
  ) {
    if ((cmd.command === 'turn_on' || (cmd.command === 'toggle' && !device.isOn)) && device.mac && LanScannerModule) {
      await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
      return {
        updatedPatch: { isOn: true },
        summary: `${device.name}: encendido enviado por Wi‑Fi`,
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
      if (ok) {
        return {
          updatedPatch: { volume: nextVol, isOn: true },
          summary: `${device.name}: volumen al ${nextVol}%`,
        };
      }
    }

    if ((cmd.command === 'mute' || cmd.command === 'unmute') && device.upnpRenderingUrl) {
      const nextMute =
        cmd.command === 'mute' ? true : cmd.command === 'unmute' ? false : !device.muted;
      const ok = await sendUpnpSoapAction(
        device.upnpRenderingUrl,
        'urn:schemas-upnp-org:service:RenderingControl:1',
        'SetMute',
        `<Channel>Master</Channel><DesiredMute>${nextMute ? 1 : 0}</DesiredMute>`
      );
      if (ok) {
        return {
          updatedPatch: { muted: nextMute },
          summary: `${device.name}: ${nextMute ? 'silenciado' : 'sonido activado'}`,
        };
      }
    }

    if (
      (cmd.command === 'media_play' ||
        cmd.command === 'media_pause' ||
        cmd.command === 'turn_off' ||
        (cmd.command === 'toggle' && device.isOn)) &&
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
      if (ok) {
        return {
          updatedPatch:
            cmd.command === 'turn_off' || cmd.command === 'toggle'
              ? { isOn: false }
              : { isOn: true },
          summary: `${device.name}: ${soapCmd === 'Stop' ? 'detenido' : soapCmd}`,
        };
      }
    }
  }

  // 20. Wake-on-LAN PC
  if (device.protocol === 'wol_pc' && device.mac && LanScannerModule) {
    const res = await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
    if (res.ok) {
      return {
        updatedPatch: { isOn: true },
        summary: `${device.name}: encendido enviado por red (Wake-on-LAN)`,
      };
    }
  }

  // 21. Custom HTTP
  if (device.protocol === 'custom_http') {
    const targetOn = computeTargetOnState(device, cmd);
    const targetUrl = targetOn ? device.customOnUrl : device.customOffUrl;
    if (targetUrl) {
      const res = await fetchWithTimeout(targetUrl, 3500, {
        method: device.customMethod || 'GET',
      });
      if (res && res.response.ok) {
        return {
          updatedPatch: { isOn: targetOn },
          summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'} vía HTTP`,
        };
      }
    }
  }

  // 22. Universal Zero-Key Fallback (Tapo, Midea AC, Xiaomi miIO, Broadlink, Smart Life, or any Wi-Fi appliance):
  // Directly bridges the exact action to the user's installed Gemini app (@Google Home) with zero keys!
  return bridgeZeroKeyCommandViaGemini(device, cmd);
}
