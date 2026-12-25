import { Linking, Platform, Share } from 'react-native';
import LanScannerModule from '../../modules/lan-scanner';
import { CommandType, SmartDevice } from '../types/devices';

export async function checkGeminiAppInstalled(): Promise<boolean> {
  if (LanScannerModule) {
    try {
      return await LanScannerModule.isGeminiAppInstalledAsync();
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Invokes the phone's installed official Gemini Voice Assistant overlay directly
 * (Zero API Key — uses the user's logged-in Gemini mobile app!).
 */
export async function launchOfficialGeminiVoice(): Promise<{ ok: boolean; message: string }> {
  if (LanScannerModule) {
    try {
      const res = await LanScannerModule.openGeminiVoiceOverlayAsync();
      return { ok: res.launched, message: res.message };
    } catch (err: any) {
      return { ok: false, message: err?.message || 'No se pudo invocar Gemini.' };
    }
  }

  // Fallback for Expo Go / Web
  const geminiUrl = 'https://gemini.google.com/app';
  try {
    await Linking.openURL(geminiUrl);
    return { ok: true, message: 'Abriendo tu app de Gemini.' };
  } catch {
    return { ok: false, message: 'No se pudo abrir el enlace de Gemini.' };
  }
}

export function buildWifiReportForGeminiApp(
  devices: SmartDevice[],
  customQuestion?: string
): string {
  if (devices.length === 0) {
    return (
      customQuestion ||
      'Todavía no he escaneado dispositivos en mi red Wi-Fi desde CasaVoz. Ayúdame a diagnosticar mi red.'
    );
  }

  const lines = devices.map((d) => {
    const status = d.controllable ? (d.isOn ? 'ENCENDIDO' : 'APAGADO') : 'ACTIVO EN RED';
    const ports =
      d.openPorts && d.openPorts.length > 0 ? ` [puertos: ${d.openPorts.join(',')}]` : '';
    const brand = [d.manufacturer, d.model].filter(Boolean).join(' ');
    return `- ${d.name} (${d.ip || 'Hub'})${brand ? ` · ${brand}` : ''} -> ${status}${ports}`;
  });

  const header = `Estos son los ${devices.length} dispositivos reales detectados ahora mismo en el Wi-Fi de mi celular:`;
  const footer =
    customQuestion ||
    'Analiza qué dispositivos están conectados en mi Wi-Fi, dime si ves algo inusual y sugiéreme rutinas o controles para mi hogar.';

  return `${header}\n${lines.join('\n')}\n\n${footer}`;
}

/**
 * Sends the live scanned Wi-Fi device list (and optional user question/order)
 * directly to the installed official Gemini mobile app via Android Intent / iOS Universal Link.
 */
export async function sendDevicesToOfficialGeminiApp(
  devices: SmartDevice[],
  customQuestion?: string
): Promise<{ ok: boolean; message: string }> {
  const prompt = buildWifiReportForGeminiApp(devices, customQuestion);

  if (LanScannerModule) {
    try {
      const res = await LanScannerModule.sendToGeminiAppAsync(prompt);
      return { ok: res.launched, message: res.message };
    } catch {
      // fall through to React Native Share
    }
  }

  if (Platform.OS !== 'web') {
    try {
      await Share.share({
        title: 'Dispositivos en mi Wi-Fi para Gemini',
        message: prompt,
      });
      return { ok: true, message: 'Selecciona Gemini en el menú para enviar tus dispositivos.' };
    } catch {
      // ignore
    }
  }

  try {
    await Linking.openURL('https://gemini.google.com/app');
    return { ok: true, message: 'Abriendo Gemini.' };
  } catch {
    return { ok: false, message: 'No se pudo abrir la app de Gemini.' };
  }
}

/**
 * Sends a single smart-home action (e.g. "@Google Home Enciende Luz Dormitorio")
 * directly to the installed official Gemini app for cloud-linked devices (Tapo / Smart Life / Google Nest).
 */
export async function sendDirectOrderToGeminiApp(
  orderText: string
): Promise<{ ok: boolean; message: string }> {
  if (LanScannerModule) {
    try {
      const res = await LanScannerModule.sendToGeminiAppAsync(orderText);
      return { ok: res.launched, message: res.message };
    } catch {
      // fall through
    }
  }
  return launchOfficialGeminiVoice();
}

/**
 * Parses deep links like:
 * - casavoz://cmd?action=turn_off&target=living
 * - casavoz://scan
 */
export function parseCasaVozDeepLink(url: string): {
  type: 'scan' | 'command' | null;
  action?: CommandType;
  targetQuery?: string;
  value?: number;
} {
  try {
    if (!url || !url.startsWith('casavoz://')) return { type: null };
    const withoutScheme = url.replace('casavoz://', '');
    const [pathPart, queryString] = withoutScheme.split('?');
    if (pathPart.startsWith('scan')) {
      return { type: 'scan' };
    }
    if (pathPart.startsWith('cmd') && queryString) {
      const params = new URLSearchParams(queryString);
      const rawAction = (params.get('action') || 'toggle') as CommandType;
      const targetQuery = params.get('target') || '';
      const valStr = params.get('value');
      return {
        type: 'command',
        action: rawAction,
        targetQuery,
        value: valStr ? Number(valStr) : undefined,
      };
    }
    return { type: null };
  } catch {
    return { type: null };
  }
}
