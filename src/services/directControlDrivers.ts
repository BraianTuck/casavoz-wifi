import LanScannerModule from '../../modules/lan-scanner';
import { AccountBrandType, AppSettings, DeviceCategory, DeviceCommand, SmartDevice } from '../types/devices';

export class MissingDeviceKeyError extends Error {
  readonly needsKeyModal = true;
  readonly needsAccountBrand?: AccountBrandType;
  constructor(message: string, accountBrand?: AccountBrandType) {
    super(message);
    this.name = 'MissingDeviceKeyError';
    this.needsAccountBrand = accountBrand;
  }
}

export function encodeBasicAuthHeader(user?: string, pass?: string): Record<string, string> {
  if (!user && !pass) return {};
  const raw = `${user || ''}:${pass || ''}`;
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  let output = '';
  for (let block = 0, charCode: number, i = 0, map = chars;
    raw.charAt(i | 0) || ((map = '='), i % 1);
    output += map.charAt(63 & (block >> (8 - (i % 1) * 8)))
  ) {
    charCode = raw.charCodeAt((i += 3 / 4));
    block = (block << 8) | (charCode & 0xff);
  }
  return { Authorization: `Basic ${output}` };
}

export function deviceRequiredBrandAccount(
  device: SmartDevice,
  settings?: AppSettings
): AccountBrandType | null {
  switch (device.protocol) {
    case 'tapo_lan': {
      const email = (device.tapoEmail || settings?.tapoEmail || '').trim();
      const pass = device.tapoPassword || settings?.tapoPassword || '';
      return email && pass ? null : 'tapo';
    }
    case 'tuya_lan': {
      const devId = (device.tuyaDeviceId || '').trim();
      const hasLocal = Boolean(devId && device.tuyaLocalKey && device.tuyaLocalKey.trim().length === 16);
      const hasSharing = Boolean(devId && settings?.tuyaSharingSession?.trim());
      const hasCloud = Boolean(
        devId && settings?.tuyaAccessId?.trim() && settings?.tuyaAccessSecret?.trim()
      );
      return hasLocal || hasSharing || hasCloud ? null : 'smartlife';
    }
    case 'miio_lan': {
      const tok = (device.miioToken || '').replace(/[^0-9a-fA-F]/g, '');
      return tok.length === 32 ? null : 'xiaomi';
    }
    case 'midea_ac': {
      if (device.needsPairing) {
        const tok = (device.mideaToken || '').replace(/[^0-9a-fA-F]/g, '');
        const key = (device.mideaKey || '').replace(/[^0-9a-fA-F]/g, '');
        const hasAccount = Boolean(settings?.mideaEmail?.trim() && settings?.mideaPassword);
        return (tok.length === 128 && key.length === 64) || hasAccount ? null : 'midea';
      }
      return null;
    }
    default:
      return null;
  }
}

export function deviceMissingCredentials(
  device: SmartDevice,
  settings?: AppSettings
): string | null {
  const brand = deviceRequiredBrandAccount(device, settings);
  if (brand === 'smartlife') return 'Conectar cuenta Smart Life';
  if (brand === 'tapo') return 'Conectar cuenta Tapo';
  if (brand === 'xiaomi') return 'Conectar cuenta Xiaomi';
  if (brand === 'midea') return 'Conectar cuenta Midea';
  return null;
}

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
          'Toca una sola vez el botón redondo encima de tu puente Philips Hue y vuelve a presionar Cargar Luces.'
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

export interface ImportedTuyaCloudDevice {
  id: string;
  name: string;
  localKey: string;
  category: string;
  online: boolean;
}

export async function fetchTuyaCloudKeys(
  accessId: string,
  accessSecret: string,
  region: string
): Promise<{ ok: boolean; message: string; devices: ImportedTuyaCloudDevice[] }> {
  if (!LanScannerModule) {
    return {
      ok: false,
      message: 'La descarga directa de Local Keys de Tuya requiere el APK instalado en Android.',
      devices: [],
    };
  }
  const res = await LanScannerModule.tuyaFetchCloudKeysAsync(accessId, accessSecret, region);
  if (!res.ok) {
    return { ok: false, message: res.message, devices: [] };
  }
  try {
    const parsed = JSON.parse(res.response || '[]');
    return {
      ok: true,
      message: res.message,
      devices: Array.isArray(parsed) ? parsed : [],
    };
  } catch {
    return { ok: false, message: 'Respuesta inesperada de Tuya IoT.', devices: [] };
  }
}

export interface ImportedSmartLifeDevice {
  id: string;
  name: string;
  localKey: string;
  category: string;
  productName?: string;
  online: boolean;
  ip?: string;
  sub?: boolean;
  homeName?: string;
  isOn?: boolean;
  switchCode?: string;
}

export interface ImportedXiaomiDevice {
  did: string;
  name: string;
  token: string;
  ip?: string;
  mac?: string;
  model?: string;
  online?: boolean;
  region?: string;
}

export interface ImportedMideaDevice {
  id: string;
  name: string;
  online?: boolean;
  token?: string;
  key?: string;
}

function mapTuyaCategoryToCasaVoz(cat?: string, name?: string): DeviceCategory {
  const c = (cat || '').toLowerCase();
  const n = (name || '').toLowerCase();
  if (['dj', 'dd', 'fwd', 'dc', 'xdd', 'fsd', 'tyndj', 'tgq', 'tgkg'].includes(c)) return 'light';
  if (['kt', 'wk', 'qn', 'ktkzq'].includes(c)) return 'climate';
  if (['fs', 'fskg'].includes(c)) return 'fan';
  if (['cl', 'clkg'].includes(c)) return 'cover';
  if (n.includes('luz') || n.includes('foco') || n.includes('lampara') || n.includes('lámpara') || n.includes('led')) {
    return 'light';
  }
  if (n.includes('aire') || n.includes('clima')) return 'climate';
  return 'switch';
}

function isPrivateIpv4Addr(ip?: string): boolean {
  if (!ip) return false;
  return /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(ip.trim());
}

export async function startSmartLifeQrLogin(
  userCode: string
): Promise<{ ok: boolean; qrToken: string; qrContent: string; message: string }> {
  if (!LanScannerModule) {
    return {
      ok: false,
      qrToken: '',
      qrContent: '',
      message: 'Instala y abre el APK en tu Android para vincular Smart Life con QR.',
    };
  }
  const res = await LanScannerModule.tuyaQrStartAsync(userCode.trim());
  return {
    ok: res.ok,
    qrToken: res.token || '',
    qrContent: res.response || '',
    message: res.message,
  };
}

export async function pollSmartLifeQrLogin(
  userCode: string,
  qrToken: string
): Promise<{
  ok: boolean;
  pending: boolean;
  sessionJson: string;
  accountName: string;
  devices: ImportedSmartLifeDevice[];
  message: string;
}> {
  if (!LanScannerModule) {
    return {
      ok: false,
      pending: false,
      sessionJson: '',
      accountName: '',
      devices: [],
      message: 'Requiere el APK en Android.',
    };
  }
  const res = await LanScannerModule.tuyaQrPollAsync(userCode.trim(), qrToken.trim());
  if (!res.ok) {
    return {
      ok: false,
      pending: res.token === 'PENDING',
      sessionJson: '',
      accountName: '',
      devices: [],
      message: res.message,
    };
  }
  let devices: ImportedSmartLifeDevice[] = [];
  let accountName = '';
  try {
    devices = JSON.parse(res.response || '[]');
  } catch {
    devices = [];
  }
  try {
    const sess = JSON.parse(res.token || '{}');
    accountName = sess.username || sess.uid || 'Smart Life';
  } catch {
    accountName = 'Smart Life';
  }
  return {
    ok: true,
    pending: false,
    sessionJson: res.token || '',
    accountName,
    devices,
    message: res.message,
  };
}

export async function syncSmartLifeAccountDevices(
  sessionJson: string
): Promise<{
  ok: boolean;
  sessionJson: string;
  devices: ImportedSmartLifeDevice[];
  message: string;
}> {
  if (!LanScannerModule) {
    return {
      ok: false,
      sessionJson,
      devices: [],
      message: 'Requiere el APK en Android.',
    };
  }
  const res = await LanScannerModule.tuyaSharingSyncAsync(sessionJson);
  let devices: ImportedSmartLifeDevice[] = [];
  if (res.ok) {
    try {
      devices = JSON.parse(res.response || '[]');
    } catch {
      devices = [];
    }
  }
  return {
    ok: res.ok,
    sessionJson: res.token || sessionJson,
    devices,
    message: res.message,
  };
}

export async function openSmartLifeScannerApp(): Promise<{ ok: boolean; message: string }> {
  if (!LanScannerModule) {
    return { ok: false, message: 'Abre la app Smart Life en tu celular.' };
  }
  const res = await LanScannerModule.openSmartLifeAppAsync();
  return { ok: res.ok, message: res.message };
}

export function mergeSmartLifeDevicesIntoList(
  existing: SmartDevice[],
  imported: ImportedSmartLifeDevice[]
): SmartDevice[] {
  if (imported.length === 0) return existing;
  const next = existing.map((d) => ({ ...d }));
  const unmatchedTuyaLanIdxs = next
    .map((d, idx) => (d.protocol === 'tuya_lan' && !d.tuyaDeviceId ? idx : -1))
    .filter((idx) => idx >= 0);

  for (const imp of imported) {
    const category = mapTuyaCategoryToCasaVoz(imp.category, imp.name || imp.productName);
    const room =
      category === 'climate'
        ? 'Clima'
        : category === 'light' || category === 'switch'
        ? 'Luces y Enchufes'
        : 'Casa';
    const localIp = isPrivateIpv4Addr(imp.ip) ? imp.ip!.trim() : undefined;

    let matchIdx = next.findIndex(
      (d) =>
        d.tuyaDeviceId === imp.id ||
        d.id === `tuya_dev:${imp.id}` ||
        (localIp && d.ip === localIp)
    );
    if (matchIdx < 0 && unmatchedTuyaLanIdxs.length === 1 && imported.length === 1) {
      matchIdx = unmatchedTuyaLanIdxs[0];
    }

    if (matchIdx >= 0) {
      const prev = next[matchIdx];
      next[matchIdx] = {
        ...prev,
        name: prev.userCustomized ? prev.name : imp.name || prev.name,
        category: prev.userCustomized ? prev.category : category,
        room: prev.userCustomized ? prev.room : imp.homeName || prev.room || room,
        protocol: 'tuya_lan',
        ip: prev.ip || localIp,
        tuyaDeviceId: imp.id,
        tuyaLocalKey: imp.localKey || prev.tuyaLocalKey,
        tuyaSwitchCode: imp.switchCode || prev.tuyaSwitchCode,
        manufacturer: 'Smart Life / Tuya',
        model: imp.productName || prev.model || 'Smart Life Wi‑Fi',
        online: imp.online ?? prev.online,
        isOn: imp.isOn ?? prev.isOn,
        needsPairing: false,
        controllable: true,
      };
    } else {
      next.push({
        id: `tuya_dev:${imp.id}`,
        name: imp.name || 'Equipo Smart Life',
        room: imp.homeName || room,
        category,
        protocol: 'tuya_lan',
        ip: localIp,
        port: 6668,
        tuyaDeviceId: imp.id,
        tuyaLocalKey: imp.localKey || undefined,
        tuyaVersion: 'auto',
        tuyaSwitchCode: imp.switchCode || undefined,
        discoverySource: 'Cuenta Smart Life',
        manufacturer: 'Smart Life / Tuya',
        model: imp.productName || 'Smart Life Wi‑Fi',
        online: imp.online !== false,
        isOn: Boolean(imp.isOn),
        needsPairing: false,
        userCustomized: true,
        controllable: true,
      });
    }
  }
  return next;
}

export async function startXiaomiQrLogin(): Promise<{
  ok: boolean;
  pollStateJson: string;
  loginUrl: string;
  message: string;
}> {
  if (!LanScannerModule) {
    return {
      ok: false,
      pollStateJson: '',
      loginUrl: '',
      message: 'Instala el APK en tu Android para vincular Xiaomi Mi Home.',
    };
  }
  const res = await LanScannerModule.xiaomiQrStartAsync();
  return {
    ok: res.ok,
    pollStateJson: res.token || '',
    loginUrl: res.response || '',
    message: res.message,
  };
}

export async function pollXiaomiQrLogin(pollStateJson: string): Promise<{
  ok: boolean;
  pending: boolean;
  devices: ImportedXiaomiDevice[];
  message: string;
}> {
  if (!LanScannerModule) {
    return { ok: false, pending: false, devices: [], message: 'Requiere el APK en Android.' };
  }
  const res = await LanScannerModule.xiaomiQrPollAsync(pollStateJson);
  if (!res.ok) {
    return {
      ok: false,
      pending: res.token === 'PENDING',
      devices: [],
      message: res.message,
    };
  }
  let devices: ImportedXiaomiDevice[] = [];
  try {
    devices = JSON.parse(res.response || '[]');
  } catch {
    devices = [];
  }
  return { ok: true, pending: false, devices, message: res.message };
}

export async function syncXiaomiPasswordDevices(
  email: string,
  password: string
): Promise<{
  ok: boolean;
  suggestQr: boolean;
  devices: ImportedXiaomiDevice[];
  message: string;
}> {
  if (!LanScannerModule) {
    return {
      ok: false,
      suggestQr: false,
      devices: [],
      message: 'Requiere el APK en Android.',
    };
  }
  const res = await LanScannerModule.xiaomiPasswordSyncAsync(email.trim(), password);
  if (!res.ok) {
    return {
      ok: false,
      suggestQr: res.token === 'USE_QR',
      devices: [],
      message: res.message,
    };
  }
  let devices: ImportedXiaomiDevice[] = [];
  try {
    devices = JSON.parse(res.response || '[]');
  } catch {
    devices = [];
  }
  return { ok: true, suggestQr: false, devices, message: res.message };
}

export function mergeXiaomiDevicesIntoList(
  existing: SmartDevice[],
  imported: ImportedXiaomiDevice[]
): SmartDevice[] {
  if (imported.length === 0) return existing;
  const next = existing.map((d) => ({ ...d }));

  for (const imp of imported) {
    const cleanTok = (imp.token || '').replace(/[^0-9a-fA-F]/g, '');
    if (cleanTok.length !== 32) continue;
    const ip = isPrivateIpv4Addr(imp.ip) ? imp.ip!.trim() : undefined;
    const cleanMac = imp.mac ? imp.mac.toUpperCase() : undefined;
    const lowerModel = `${imp.model || ''} ${imp.name || ''}`.toLowerCase();
    const category: DeviceCategory =
      lowerModel.includes('light') || lowerModel.includes('bulb') || lowerModel.includes('lamp') || lowerModel.includes('yeelink')
        ? 'light'
        : lowerModel.includes('aircondition') || lowerModel.includes('acpartner')
        ? 'climate'
        : lowerModel.includes('fan')
        ? 'fan'
        : 'switch';

    const matchIdx = next.findIndex(
      (d) =>
        d.id === `miio_dev:${imp.did}` ||
        (ip && d.ip === ip) ||
        (cleanMac && d.mac && d.mac.toUpperCase() === cleanMac)
    );

    if (matchIdx >= 0) {
      const prev = next[matchIdx];
      next[matchIdx] = {
        ...prev,
        name: prev.userCustomized ? prev.name : imp.name || prev.name,
        category: prev.userCustomized ? prev.category : category,
        protocol: prev.protocol === 'yeelight' ? 'yeelight' : 'miio_lan',
        ip: prev.ip || ip,
        mac: prev.mac || cleanMac,
        miioToken: cleanTok,
        manufacturer: 'Xiaomi',
        model: imp.model || prev.model || 'Xiaomi Smart Wi‑Fi',
        needsPairing: false,
        controllable: true,
      };
    } else if (ip) {
      next.push({
        id: `miio_dev:${imp.did}`,
        name: imp.name || 'Equipo Xiaomi',
        room: category === 'climate' ? 'Clima' : 'Luces y Enchufes',
        category,
        protocol: 'miio_lan',
        ip,
        port: 54321,
        mac: cleanMac,
        miioToken: cleanTok,
        discoverySource: 'Cuenta Xiaomi Mi Home',
        manufacturer: 'Xiaomi',
        model: imp.model || 'Xiaomi Smart Wi‑Fi',
        online: imp.online !== false,
        isOn: false,
        needsPairing: false,
        userCustomized: true,
        controllable: true,
      });
    }
  }
  return next;
}

export async function syncMideaAccountDevices(
  email: string,
  password: string
): Promise<{ ok: boolean; devices: ImportedMideaDevice[]; message: string }> {
  if (!LanScannerModule) {
    return { ok: false, devices: [], message: 'Requiere el APK en Android.' };
  }
  const res = await LanScannerModule.mideaAccountSyncAsync(email.trim(), password);
  if (!res.ok) {
    return { ok: false, devices: [], message: res.message };
  }
  let devices: ImportedMideaDevice[] = [];
  try {
    devices = JSON.parse(res.response || '[]');
  } catch {
    devices = [];
  }
  return { ok: true, devices, message: res.message };
}

export function mergeMideaDevicesIntoList(
  existing: SmartDevice[],
  imported: ImportedMideaDevice[]
): SmartDevice[] {
  if (imported.length === 0) return existing;
  const next = existing.map((d) => ({ ...d }));
  const mideaIdxs = next
    .map((d, idx) => (d.protocol === 'midea_ac' ? idx : -1))
    .filter((idx) => idx >= 0);

  for (const imp of imported) {
    let idx = next.findIndex((d) => d.protocol === 'midea_ac' && d.mideaDeviceId === imp.id);
    if (idx < 0 && mideaIdxs.length === 1 && imported.length === 1) {
      idx = mideaIdxs[0];
    }
    if (idx >= 0) {
      const prev = next[idx];
      next[idx] = {
        ...prev,
        name: prev.userCustomized ? prev.name : imp.name || prev.name,
        mideaDeviceId: imp.id,
        mideaToken: imp.token || prev.mideaToken,
        mideaKey: imp.key || prev.mideaKey,
        needsPairing: false,
      };
    }
  }
  return next;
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
    throw new Error(`Configura la dirección MAC de ${device.name} en Configurar Clave.`);
  }
  if (!LanScannerModule) {
    throw new Error('Wake-on-LAN requiere el APK instalado en Android.');
  }
  const res = await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(device.ip));
  if (!res.ok) throw new Error(res.message);
  return res.message;
}

function assertNativeApk(deviceName: string) {
  if (!LanScannerModule) {
    throw new Error(
      `Instala y abre el APK en tu celular Android conectado al Wi‑Fi para controlar ${deviceName} localmente.`
    );
  }
}

export async function executeDirectLanDriverCommand(
  device: SmartDevice,
  cmd: DeviceCommand,
  settings?: AppSettings
): Promise<{
  updatedPatch: Partial<SmartDevice>;
  summary: string;
  extraDevices?: SmartDevice[];
  updatedSharingSession?: string;
}> {
  const ip = device.ip || device.bridgeIp;

  if (cmd.command === 'wake_on_lan') {
    const msg = await triggerWakeOnLanForDevice(device);
    return {
      updatedPatch: { isOn: true },
      summary: `${device.name}: ${msg}`,
    };
  }

  // 1. Philips WiZ Smart Bulbs & Plugs (UDP :38899 — 100% Local)
  if (device.protocol === 'wiz_lan') {
    assertNativeApk(device.name);
    if (!ip) throw new Error(`Falta la IP local de ${device.name}.`);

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

    const res = await LanScannerModule!.wizCommandAsync(
      ip,
      JSON.stringify({ id: 1, method: 'setPilot', params })
    );
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label} en CasaVoz`,
    };
  }

  // 2. Panavox / Gree / EWPE Smart Air Conditioner (UDP :7000 — Auto-Bind Local)
  if (device.protocol === 'gree_ac') {
    assertNativeApk(device.name);
    if (!ip) throw new Error(`Falta la IP local de ${device.name}.`);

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

    const res = await LanScannerModule!.greeAcCommandAsync(
      ip,
      JSON.stringify(cols),
      JSON.stringify(dat)
    );
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label}`,
    };
  }

  // 3. Midea / Panavox-Midea Air Conditioner (TCP :6444 — V2 Direct + V3 8370 Token/Key)
  if (device.protocol === 'midea_ac') {
    assertNativeApk(device.name);
    if (!ip) throw new Error(`Falta la IP local de ${device.name}.`);

    const patch: Partial<SmartDevice> = {};
    let powerOn = device.isOn;
    let tempC = device.temperature ?? 23;
    let hvacMode: 'auto' | 'cool' | 'heat' | 'fan_only' =
      device.hvacMode && device.hvacMode !== 'off' ? device.hvacMode : 'cool';
    let label = '';

    if (cmd.command === 'set_temperature') {
      powerOn = true;
      tempC = Math.max(17, Math.min(30, Math.round(cmd.numericValue ?? 23)));
      patch.isOn = true;
      patch.temperature = tempC;
      patch.hvacMode = hvacMode;
      label = `a ${tempC} °C`;
    } else if (cmd.command === 'set_hvac_mode') {
      if (cmd.textValue === 'off') {
        powerOn = false;
        patch.isOn = false;
        patch.hvacMode = 'off';
        label = 'apagado';
      } else {
        powerOn = true;
        hvacMode =
          cmd.textValue === 'auto' ||
          cmd.textValue === 'cool' ||
          cmd.textValue === 'heat' ||
          cmd.textValue === 'fan_only'
            ? cmd.textValue
            : 'cool';
        patch.isOn = true;
        patch.hvacMode = hvacMode;
        label = `modo ${hvacMode === 'heat' ? 'Calor' : hvacMode === 'cool' ? 'Frío' : 'Auto'}`;
      }
    } else {
      powerOn = computeTargetOnState(device, cmd);
      patch.isOn = powerOn;
      label = powerOn ? 'encendido' : 'apagado';
    }

    const modeMap: Record<string, number> = {
      auto: 1,
      cool: 2,
      heat: 4,
      fan_only: 5,
    };
    const modeInt = modeMap[hvacMode] ?? 2;

    const res = await LanScannerModule!.mideaAcSmartCommandAsync(
      ip,
      JSON.stringify({
        deviceId: device.mideaDeviceId || '0',
        token: device.mideaToken || '',
        key: device.mideaKey || '',
        powerOn,
        tempC,
        modeInt,
        email: settings?.mideaEmail || '',
        password: settings?.mideaPassword || '',
      })
    );

    if (!res.ok) {
      if (res.token === 'NEEDS_MIDEA_ACCOUNT' || res.token === 'NEEDS_V3_KEY') {
        throw new MissingDeviceKeyError(
          'Inicia sesión 1 sola vez con tu cuenta de Midea / SmartHome / NetHome Plus para controlar este aire automáticamente.',
          'midea'
        );
      }
      throw new Error(res.message);
    }

    if (res.token && res.token.includes(':')) {
      const [tok, key, resolvedId] = res.token.split(':');
      if (tok && tok.length === 128) patch.mideaToken = tok;
      if (key && key.length === 64) patch.mideaKey = key;
      if (resolvedId && resolvedId !== '0') patch.mideaDeviceId = resolvedId;
    }

    patch.needsPairing = false;
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label}`,
    };
  }

  // 4. TP-Link Tapo Smart Bulbs & Plugs (KLAP v2 / KLAP v1 / SecurePassthrough with Tapo Email & Password)
  if (device.protocol === 'tapo_lan') {
    const email = (device.tapoEmail || settings?.tapoEmail || '').trim();
    const password = device.tapoPassword || settings?.tapoPassword || '';
    if (!email || !password) {
      throw new MissingDeviceKeyError(
        `Conecta tu cuenta de TP-Link Tapo (Email y Contraseña, una sola vez) para controlar ${device.name}.`,
        'tapo'
      );
    }
    assertNativeApk(device.name);
    if (!ip) throw new Error(`Falta la IP local de ${device.name}.`);

    let params: Record<string, any> = {};
    const patch: Partial<SmartDevice> = { needsPairing: false };
    let label = '';

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      params = { device_on: true, brightness: pct };
      patch.isOn = true;
      patch.brightness = pct;
      label = `brillo al ${pct}%`;
    } else if (cmd.command === 'set_color') {
      const hex = resolveColorHex(cmd.textValue);
      const [r, g, b] = hexToRgb(hex);
      const { hDeg, sPct } = rgbToHsv(r, g, b);
      params = { device_on: true, hue: hDeg, saturation: sPct, color_temp: 0 };
      patch.isOn = true;
      patch.colorHex = hex;
      label = 'color actualizado';
    } else {
      const targetOn = computeTargetOnState(device, cmd);
      params = { device_on: targetOn };
      patch.isOn = targetOn;
      label = targetOn ? 'encendido' : 'apagado';
    }

    const payload = JSON.stringify({
      method: 'set_device_info',
      params,
      requestTimeMils: Date.now(),
    });

    const res = await LanScannerModule!.tapoCommandAsync(ip, email, password, payload);
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: patch,
      summary: `${device.name}: ${label}`,
    };
  }

  // 5. Smart Life / Tuya (Local TCP :6668 v3.1-v3.5 + Smart Life Consumer QR Sharing Session)
  if (device.protocol === 'tuya_lan') {
    const devId = (device.tuyaDeviceId || '').trim();
    const localKey = (device.tuyaLocalKey || '').trim();
    const hasLocalKey = Boolean(devId && localKey.length === 16);
    const sharingSession = (settings?.tuyaSharingSession || '').trim();
    const hasSharing = Boolean(devId && sharingSession);
    const hasCloudApi = Boolean(
      devId && settings?.tuyaAccessId?.trim() && settings?.tuyaAccessSecret?.trim()
    );

    if (!hasLocalKey && !hasSharing && !hasCloudApi) {
      throw new MissingDeviceKeyError(
        `Vincula tu cuenta de Smart Life una sola vez (con QR, como en Alexa) para controlar ${device.name} directo en CasaVoz.`,
        'smartlife'
      );
    }
    assertNativeApk(device.name);

    const patch: Partial<SmartDevice> = { needsPairing: false };
    let dps: Record<string, any> = {};
    let cloudCommands: Array<{ code: string; value: any }> = [];
    let label = '';

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      const scaled1000 = Math.max(10, Math.min(1000, pct * 10));
      dps = { '20': true, '22': scaled1000 };
      cloudCommands = [
        { code: device.tuyaSwitchCode || 'switch_led', value: true },
        { code: 'bright_value_v2', value: scaled1000 },
      ];
      patch.isOn = true;
      patch.brightness = pct;
      label = `brillo al ${pct}%`;
    } else if (cmd.command === 'set_color') {
      const hex = resolveColorHex(cmd.textValue);
      const [r, g, b] = hexToRgb(hex);
      const { hDeg, sPct, vPct } = rgbToHsv(r, g, b);
      const hHex = hDeg.toString(16).padStart(4, '0');
      const sHex = Math.round(sPct * 10).toString(16).padStart(4, '0');
      const vHex = Math.round(vPct * 10).toString(16).padStart(4, '0');
      dps = { '20': true, '21': 'colour', '24': `${hHex}${sHex}${vHex}` };
      cloudCommands = [
        { code: device.tuyaSwitchCode || 'switch_led', value: true },
        { code: 'work_mode', value: 'colour' },
        { code: 'colour_data_v2', value: { h: hDeg, s: Math.round(sPct * 10), v: Math.round(vPct * 10) } },
      ];
      patch.isOn = true;
      patch.colorHex = hex;
      label = 'color actualizado';
    } else if (cmd.command === 'set_temperature' && device.category === 'climate') {
      const temp = Math.max(16, Math.min(30, Math.round(cmd.numericValue ?? 23)));
      dps = { '1': true, '2': temp };
      cloudCommands = [
        { code: device.tuyaSwitchCode || 'switch', value: true },
        { code: 'temp_set', value: temp },
      ];
      patch.isOn = true;
      patch.temperature = temp;
      label = `a ${temp} °C`;
    } else {
      const targetOn = computeTargetOnState(device, cmd);
      const customDp = device.tuyaDpId?.trim();
      if (customDp) {
        dps = { [customDp]: targetOn };
      } else if (device.category === 'light') {
        dps = { '20': targetOn, '1': targetOn };
      } else {
        dps = { '1': targetOn };
      }
      const preferredCode =
        device.tuyaSwitchCode || (device.category === 'light' ? 'switch_led' : 'switch_1');
      cloudCommands = [{ code: preferredCode, value: targetOn }];
      patch.isOn = targetOn;
      label = targetOn ? 'encendido' : 'apagado';
    }

    if (hasLocalKey && ip) {
      const localRes = await LanScannerModule!.tuyaLocalCommandAsync(
        ip,
        devId,
        localKey,
        JSON.stringify(dps),
        device.tuyaVersion || 'auto'
      );
      if (localRes.ok) {
        if (
          localRes.token &&
          ['3.1', '3.3', '3.4', '3.5'].includes(localRes.token)
        ) {
          patch.tuyaVersion = localRes.token as SmartDevice['tuyaVersion'];
        }
        return {
          updatedPatch: patch,
          summary: `${device.name}: ${label} vía Wi‑Fi local`,
        };
      }
      if (!hasSharing && !hasCloudApi) {
        throw new Error(localRes.message);
      }
    }

    if (hasSharing) {
      let activeSession = sharingSession;
      let shareRes = await LanScannerModule!.tuyaSharingCommandAsync(
        activeSession,
        devId,
        JSON.stringify(cloudCommands)
      );
      if (shareRes.token && shareRes.token.startsWith('{')) {
        activeSession = shareRes.token;
      }
      if (!shareRes.ok && (cmd.command === 'turn_on' || cmd.command === 'turn_off' || cmd.command === 'toggle')) {
        const targetOn = Boolean(patch.isOn);
        for (const altCode of ['switch_1', 'switch_led', 'switch', 'Power']) {
          if (altCode === cloudCommands[0]?.code) continue;
          shareRes = await LanScannerModule!.tuyaSharingCommandAsync(
            activeSession,
            devId,
            JSON.stringify([{ code: altCode, value: targetOn }])
          );
          if (shareRes.token && shareRes.token.startsWith('{')) {
            activeSession = shareRes.token;
          }
          if (shareRes.ok) {
            patch.tuyaSwitchCode = altCode;
            break;
          }
        }
      }
      if (shareRes.ok) {
        return {
          updatedPatch: patch,
          summary: `${device.name}: ${label}`,
          updatedSharingSession: activeSession !== sharingSession ? activeSession : undefined,
        };
      }
      if (!hasCloudApi) {
        throw new Error(shareRes.message);
      }
    }

    if (hasCloudApi) {
      let cloudRes = await LanScannerModule!.tuyaCloudCommandAsync(
        settings!.tuyaAccessId,
        settings!.tuyaAccessSecret,
        settings!.tuyaRegion || 'us',
        devId,
        JSON.stringify(cloudCommands)
      );
      if (!cloudRes.ok && (cmd.command === 'turn_on' || cmd.command === 'turn_off' || cmd.command === 'toggle')) {
        const targetOn = Boolean(patch.isOn);
        const fallbackCode = device.category === 'light' ? 'switch_1' : 'switch';
        cloudRes = await LanScannerModule!.tuyaCloudCommandAsync(
          settings!.tuyaAccessId,
          settings!.tuyaAccessSecret,
          settings!.tuyaRegion || 'us',
          devId,
          JSON.stringify([{ code: fallbackCode, value: targetOn }])
        );
      }
      if (!cloudRes.ok) throw new Error(cloudRes.message);
      return {
        updatedPatch: patch,
        summary: `${device.name}: ${label}`,
      };
    }
  }

  // 6. Xiaomi Mi Home (UDP :54321 miIO with auto-synced Token)
  if (device.protocol === 'miio_lan') {
    const cleanToken = (device.miioToken || '').replace(/[^0-9a-fA-F]/g, '');
    if (cleanToken.length !== 32) {
      throw new MissingDeviceKeyError(
        `Vincula tu cuenta de Xiaomi Mi Home una sola vez para controlar ${device.name} por Wi‑Fi.`,
        'xiaomi'
      );
    }
    assertNativeApk(device.name);
    if (!ip) throw new Error(`Falta la IP local de ${device.name}.`);

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      await LanScannerModule!.miioCommandAsync(ip, cleanToken, 'set_power', JSON.stringify(['on']));
      const res = await LanScannerModule!.miioCommandAsync(
        ip,
        cleanToken,
        'set_bright',
        JSON.stringify([pct])
      );
      if (!res.ok) throw new Error(res.message);
      return {
        updatedPatch: { isOn: true, brightness: pct, needsPairing: false },
        summary: `${device.name}: brillo al ${pct}%`,
      };
    }

    const targetOn = computeTargetOnState(device, cmd);
    let res = await LanScannerModule!.miioCommandAsync(
      ip,
      cleanToken,
      'set_power',
      JSON.stringify([targetOn ? 'on' : 'off'])
    );
    if (res.ok && res.response && res.response.includes('"error"')) {
      // Newer Xiaomi MIoT firmware fallback (siid=2, piid=1)
      res = await LanScannerModule!.miioCommandAsync(
        ip,
        cleanToken,
        'set_properties',
        JSON.stringify([{ siid: 2, piid: 1, value: targetOn }])
      );
    }
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: targetOn, needsPairing: false },
      summary: `${device.name}: ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 7. Xiaomi / Yeelight Wi-Fi Bulbs & Lamps (TCP :55443)
  if (device.protocol === 'yeelight') {
    assertNativeApk(device.name);
    if (!ip) throw new Error(`Falta la IP local de ${device.name}.`);

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      await LanScannerModule!.yeelightCommandAsync(
        ip,
        'set_power',
        JSON.stringify(['on', 'smooth', 200])
      );
      const res = await LanScannerModule!.yeelightCommandAsync(
        ip,
        'set_bright',
        JSON.stringify([pct, 'smooth', 250])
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
      const rgbInt = (r << 16) + (g << 8) + b;
      await LanScannerModule!.yeelightCommandAsync(
        ip,
        'set_power',
        JSON.stringify(['on', 'smooth', 200])
      );
      const res = await LanScannerModule!.yeelightCommandAsync(
        ip,
        'set_rgb',
        JSON.stringify([rgbInt, 'smooth', 250])
      );
      if (!res.ok) throw new Error(res.message);
      return {
        updatedPatch: { isOn: true, colorHex: hex },
        summary: `${device.name}: color actualizado`,
      };
    }

    const targetOn = computeTargetOnState(device, cmd);
    const res = await LanScannerModule!.yeelightCommandAsync(
      ip,
      'set_power',
      JSON.stringify([targetOn ? 'on' : 'off', 'smooth', 250])
    );
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendida' : 'apagada'}`,
    };
  }

  // 8. Govee Wi-Fi Lights (UDP :4003)
  if (device.protocol === 'govee_lan') {
    assertNativeApk(device.name);
    if (!ip) throw new Error(`Falta la IP local de ${device.name}.`);

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      const res = await LanScannerModule!.goveeCommandAsync(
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
      const res = await LanScannerModule!.goveeCommandAsync(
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
    const res = await LanScannerModule!.goveeCommandAsync(
      ip,
      JSON.stringify({ msg: { cmd: 'turn', data: { value: targetOn ? 1 : 0 } } })
    );
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendida' : 'apagada'}`,
    };
  }

  // 9. LIFX Wi-Fi Bulbs (UDP :56700)
  if (device.protocol === 'lifx_lan') {
    assertNativeApk(device.name);
    if (!ip) throw new Error(`Falta la IP local de ${device.name}.`);

    const targetOn =
      cmd.command === 'set_brightness' ? true : computeTargetOnState(device, cmd);
    const bri =
      cmd.command === 'set_brightness' && cmd.numericValue !== undefined
        ? Math.max(1, Math.min(100, Math.round(cmd.numericValue)))
        : device.brightness ?? 100;
    const res = await LanScannerModule!.lifxCommandAsync(ip, targetOn, bri);
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: targetOn, brightness: bri },
      summary: res.message,
    };
  }

  // 10. Shelly Gen1 / Gen2 / Gen3 (HTTP :80 + optional HTTP password)
  if (device.protocol === 'shelly' && ip) {
    const authHeaders = encodeBasicAuthHeader(device.httpUser || 'admin', device.httpPassword);
    const reqInit: RequestInit = device.httpPassword ? { headers: authHeaders } : {};

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const bri = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      const g2Light = await fetchWithTimeout(
        `http://${ip}/rpc/Light.Set?id=0&on=true&brightness=${bri}`,
        3000,
        reqInit
      );
      if (!g2Light || !g2Light.response.ok) {
        const g1Light = await fetchWithTimeout(
          `http://${ip}/light/0?turn=on&brightness=${bri}`,
          3000,
          reqInit
        );
        if (!g1Light || !g1Light.response.ok) {
          throw new Error(`Este Shelly (${ip}) no aceptó brillo o requiere contraseña HTTP.`);
        }
      }
      return {
        updatedPatch: { isOn: true, brightness: bri },
        summary: `${device.name}: brillo al ${bri}%`,
      };
    }

    const targetOn = computeTargetOnState(device, cmd);
    const gen2 = await fetchWithTimeout(
      `http://${ip}/rpc/Switch.Set?id=0&on=${targetOn}`,
      2800,
      reqInit
    );
    if (!gen2 || !gen2.response.ok) {
      if (gen2?.response.status === 401) {
        throw new MissingDeviceKeyError(
          `Este Shelly (${ip}) tiene clave web activa: ingrésala en Configurar Clave.`
        );
      }
      const gen2Light = await fetchWithTimeout(
        `http://${ip}/rpc/Light.Set?id=0&on=${targetOn}`,
        2500,
        reqInit
      );
      if (!gen2Light || !gen2Light.response.ok) {
        const gen1 = await fetchWithTimeout(
          `http://${ip}/relay/0?turn=${targetOn ? 'on' : 'off'}`,
          2800,
          reqInit
        );
        if (!gen1 || !gen1.response.ok) {
          if (gen1?.response.status === 401) {
            throw new MissingDeviceKeyError(
              `Este Shelly (${ip}) requiere Usuario y Contraseña HTTP en Configurar Clave.`
            );
          }
          const gen1Light = await fetchWithTimeout(
            `http://${ip}/light/0?turn=${targetOn ? 'on' : 'off'}`,
            2500,
            reqInit
          );
          if (!gen1Light || !gen1Light.response.ok) {
            throw new Error(`Shelly en ${ip} no respondió.`);
          }
        }
      }
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 11. Sonoff / Tasmota HTTP (:80 + optional WebPassword)
  if (device.protocol === 'tasmota' && ip) {
    const authPart = device.httpPassword
      ? `user=${encodeURIComponent(device.httpUser || 'admin')}&password=${encodeURIComponent(
          device.httpPassword
        )}&`
      : '';
    const authHeaders = device.httpPassword
      ? encodeBasicAuthHeader(device.httpUser || 'admin', device.httpPassword)
      : undefined;

    if (cmd.command === 'set_brightness' && cmd.numericValue !== undefined) {
      const bri = Math.max(1, Math.min(100, Math.round(cmd.numericValue)));
      const res = await fetchWithTimeout(
        `http://${ip}/cm?${authPart}cmnd=${encodeURIComponent(`Dimmer ${bri}`)}`,
        3000,
        authHeaders ? { headers: authHeaders } : undefined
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
        `http://${ip}/cm?${authPart}cmnd=${encodeURIComponent(`Color2 ${hex.replace('#', '')}`)}`,
        3000,
        authHeaders ? { headers: authHeaders } : undefined
      );
      if (!res || !res.response.ok) throw new Error(`Tasmota (${ip}) no aceptó color.`);
      return {
        updatedPatch: { isOn: true, colorHex: hex },
        summary: `${device.name}: color cambiado`,
      };
    }
    const targetOn = computeTargetOnState(device, cmd);
    const res = await fetchWithTimeout(
      `http://${ip}/cm?${authPart}cmnd=${encodeURIComponent(`Power ${targetOn ? 'On' : 'Off'}`)}`,
      3000,
      authHeaders ? { headers: authHeaders } : undefined
    );
    if (res?.response.status === 401) {
      throw new MissingDeviceKeyError(
        `Este equipo Tasmota (${ip}) tiene contraseña web: ingrésala en Configurar Clave.`
      );
    }
    if (!res || !res.response.ok) throw new Error(`Tasmota en ${ip} no respondió.`);
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 12. Sonoff eWeLink DIY (:8081)
  if (device.protocol === 'sonoff_diy' && ip) {
    const targetOn = computeTargetOnState(device, cmd);
    const port = device.port || 8081;
    const res = await fetchWithTimeout(`http://${ip}:${port}/zeroconf/switch`, 3000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceid: device.tuyaDeviceId || '',
        data: { switch: targetOn ? 'on' : 'off' },
      }),
    });
    if (!res || !res.response.ok) {
      throw new Error(`Sonoff DIY (${ip}:${port}) no respondió.`);
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 13. WLED Smart LED Strip / Lamp (:80)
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

  // 14. ESPHome Local Web Server
  if (device.protocol === 'esphome' && ip) {
    const targetOn = computeTargetOnState(device, cmd);
    const slug = device.entityId || 'switch';
    const domain = device.category === 'light' ? 'light' : 'switch';
    const authHeaders = encodeBasicAuthHeader(device.httpUser, device.httpPassword);
    const res = await fetchWithTimeout(
      `http://${ip}/${domain}/${slug}/${targetOn ? 'turn_on' : 'turn_off'}`,
      2600,
      { method: 'POST', headers: authHeaders }
    );
    if (res?.response.status === 401) {
      throw new MissingDeviceKeyError(`ESPHome (${ip}) requiere usuario y clave HTTP.`);
    }
    if (!res || !res.response.ok) {
      throw new Error(`Nodo ESPHome (${ip}) no respondió (verifica el ID de entidad en Configurar Clave).`);
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 15. TP-Link Kasa Local TCP/UDP :9999
  if (device.protocol === 'kasa_lan' && ip) {
    assertNativeApk(device.name);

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
      const res = await LanScannerModule!.kasaCommandAsync(ip, payload);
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
    const res = await LanScannerModule!.kasaCommandAsync(ip, payload);
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'}`,
    };
  }

  // 16. Philips Hue Bridge & Individual Hue Bulbs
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
      throw new MissingDeviceKeyError(
        `Ingresa el Token del Puente Philips Hue o presiona Cargar Luces en el puente.`
      );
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

  // 17. Roku Smart TV & Stick (:8060 ECP)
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

  // 18. Samsung Smart TV (:8001/:8002 Token Pairing + Wake-on-LAN)
  if (device.protocol === 'samsung_tv' && ip) {
    assertNativeApk(device.name);

    if (cmd.command === 'pair') {
      const pairRes = await LanScannerModule!.samsungTvCommandAsync(
        ip,
        'PAIR_ONLY',
        device.authToken || ''
      );
      if (!pairRes.ok) throw new Error(pairRes.message);
      return {
        updatedPatch: {
          authToken: pairRes.token || device.authToken,
          needsPairing: false,
        },
        summary: `${device.name}: TV Samsung vinculada y clave guardada en CasaVoz`,
      };
    }

    if (cmd.command === 'turn_on' || (cmd.command === 'toggle' && !device.isOn)) {
      if (device.mac) {
        await LanScannerModule!.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
      }
      const wsRes = await LanScannerModule!.samsungTvCommandAsync(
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

    const res = await LanScannerModule!.samsungTvCommandAsync(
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

  // 19. LG WebOS Smart TV (:3000/:3001 Client-Key Pairing + Wake-on-LAN)
  if (device.protocol === 'lg_webos' && ip) {
    assertNativeApk(device.name);

    if (cmd.command === 'pair') {
      const pairRes = await LanScannerModule!.lgWebOsCommandAsync(
        ip,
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
        summary: `${device.name}: TV LG vinculada y clave guardada en CasaVoz`,
      };
    }

    if (cmd.command === 'turn_on' || (cmd.command === 'toggle' && !device.isOn)) {
      if (!device.mac) {
        throw new MissingDeviceKeyError(
          `Para encender tu TV LG apagada por Wi‑Fi, guarda su dirección MAC en Configurar Clave (o enciéndela una vez y escanea la red).`
        );
      }
      await LanScannerModule!.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
      return {
        updatedPatch: { isOn: true },
        summary: `${device.name}: encendido enviado por Wi‑Fi (Wake-on-LAN)`,
      };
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

    const res = await LanScannerModule!.lgWebOsCommandAsync(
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

  // 20. Sony Bravia Smart TV (PSK Key X-Auth-PSK + Simple IP TCP :20060)
  if (device.protocol === 'sony_bravia' && ip) {
    const pskCandidates = Array.from(
      new Set([device.authToken?.trim() || '', '0000', '1111'])
    );

    if (cmd.command === 'volume_up' || cmd.command === 'volume_down' || cmd.command === 'set_volume') {
      const delta = cmd.command === 'volume_up' ? '+5' : cmd.command === 'volume_down' ? '-5' : String(cmd.numericValue ?? 25);
      for (const psk of pskCandidates) {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (psk) headers['X-Auth-PSK'] = psk;
        const res = await fetchWithTimeout(`http://${ip}/sony/audio`, 2000, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            method: 'setAudioVolume',
            id: 60,
            params: [{ target: 'speaker', volume: delta }],
            version: '1.0',
          }),
        });
        if (res && res.response.ok) {
          return {
            updatedPatch: { authToken: psk || device.authToken, needsPairing: false },
            summary: `${device.name}: volumen actualizado`,
          };
        }
      }
      throw new MissingDeviceKeyError(
        `Ingresa la Clave PSK de tu TV Sony Bravia (configúrala en Ajustes -> Red -> Control IP de la TV).`
      );
    }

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
          summary: `${device.name} ${targetOn ? 'encendida' : 'apagada'}`,
        };
      }
    }

    for (const candidatePsk of pskCandidates) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (candidatePsk) headers['X-Auth-PSK'] = candidatePsk;
      const res = await fetchWithTimeout(`http://${ip}/sony/system`, 2000, {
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
          updatedPatch: {
            isOn: targetOn,
            authToken: candidatePsk || device.authToken,
            needsPairing: false,
          },
          summary: `${device.name} ${targetOn ? 'encendida' : 'apagada'}`,
        };
      }
    }

    throw new MissingDeviceKeyError(
      `Ingresa la Clave PSK de tu TV Sony Bravia en Configurar Clave (ej. 0000 en Red -> Control IP -> Clave precompartida).`
    );
  }

  // 21. Chromecast / Google TV / Android TV (:8008 DIAL + Wake-on-LAN)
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
      if (device.mac && LanScannerModule) {
        return {
          updatedPatch: { isOn: true },
          summary: `${device.name}: señal de encendido Wake-on-LAN enviada`,
        };
      }
      throw new Error(`Android TV / Chromecast (${ip}:8008) no respondió.`);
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

  // 22. Universal UPnP / DLNA Smart TVs & Speakers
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
    throw new Error(
      `Este equipo UPnP (${device.name}) no aceptó esa orden directa. Puedes cambiar su marca o clave en Configurar Clave.`
    );
  }

  // 23. Wake-on-LAN PC
  if (device.protocol === 'wol_pc') {
    if (!device.mac) {
      throw new MissingDeviceKeyError(
        `Ingresa la dirección MAC de ${device.name} en Configurar Clave para encenderla por red.`
      );
    }
    assertNativeApk(device.name);
    const res = await LanScannerModule!.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
    if (!res.ok) throw new Error(res.message);
    return {
      updatedPatch: { isOn: true },
      summary: `${device.name}: encendido enviado por red (Wake-on-LAN)`,
    };
  }

  // 24. Custom HTTP (with optional HTTP Basic Auth)
  if (device.protocol === 'custom_http') {
    const targetOn = computeTargetOnState(device, cmd);
    const targetUrl = targetOn ? device.customOnUrl : device.customOffUrl;
    if (!targetUrl) {
      throw new MissingDeviceKeyError(
        `Configura las URLs HTTP de encendido/apagado para ${device.name}.`
      );
    }
    const headers = encodeBasicAuthHeader(device.httpUser, device.httpPassword);
    const res = await fetchWithTimeout(targetUrl, 3500, {
      method: device.customMethod || 'GET',
      headers,
    });
    if (!res || !res.response.ok) {
      throw new Error(`HTTP (${targetUrl}) devolvió error o no respondió.`);
    }
    return {
      updatedPatch: { isOn: targetOn },
      summary: `${device.name} ${targetOn ? 'encendido' : 'apagado'} vía HTTP`,
    };
  }

  // 25. Unclassified LAN host: try Wake-on-LAN if turning on with MAC, and open friendly brand selector
  if (
    (cmd.command === 'turn_on' || (cmd.command === 'toggle' && !device.isOn)) &&
    device.mac &&
    LanScannerModule
  ) {
    try {
      await LanScannerModule.sendWakeOnLanAsync(device.mac, getBroadcastForIp(ip));
    } catch {
      // ignore WoL probe error
    }
  }
  throw new MissingDeviceKeyError(
    `Elige qué equipo es "${device.name}" (${ip || 'Wi‑Fi'}): TV, Aire, Luz WiZ, Smart Life o Tapo.`
  );
}
