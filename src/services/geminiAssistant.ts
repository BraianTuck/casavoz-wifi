import {
  AppSettings,
  CommandType,
  DeviceCommand,
  ExecutedActionLog,
  SmartDevice,
} from '../types/devices';
import {
  launchOfficialGeminiVoice,
  sendDevicesToOfficialGeminiApp,
} from './geminiAppBridge';

export interface AssistantTurnInput {
  text: string;
  devices: SmartDevice[];
  settings: AppSettings;
  onExecuteCommands: (commands: DeviceCommand[]) => Promise<ExecutedActionLog[]>;
  onScanNetwork: () => Promise<number>;
}

export interface AssistantTurnOutput {
  replyText: string;
  executedActions: ExecutedActionLog[];
  openedExternalGemini?: boolean;
}

function normalizeEs(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function parseSingleClauseCommands(clause: string, devices: SmartDevice[]): DeviceCommand[] {
  const lower = normalizeEs(clause);
  const commands: DeviceCommand[] = [];

  const numMatch = lower.match(/(\d{1,3})/);
  const numberVal = numMatch ? Number(numMatch[1]) : undefined;

  const wantsOff =
    lower.includes('apaga') ||
    lower.includes('desactiva') ||
    lower.includes('cierra') ||
    lower.includes('deten');
  const wantsOn =
    lower.includes('prende') ||
    lower.includes('enciende') ||
    lower.includes('activa') ||
    lower.includes('abre') ||
    lower.includes('pon');

  // Global / group commands: "apaga todas las luces", "apaga todo el living"
  const roomFilters = ['living', 'dormitorio', 'cocina', 'oficina', 'bano', 'exterior'];
  const mentionedRoom = roomFilters.find((r) => lower.includes(r));

  if (
    (wantsOff || wantsOn) &&
    (lower.includes('todo') || lower.includes('todas las luces') || lower.includes('las luces'))
  ) {
    const onlyLights = lower.includes('luces') || lower.includes('luz');
    const targets = devices.filter((d) => {
      if (!d.controllable || d.category === 'scene') return false;
      if (onlyLights && d.category !== 'light') return false;
      if (mentionedRoom && !normalizeEs(d.room).includes(mentionedRoom)) return false;
      return true;
    });
    for (const dev of targets) {
      commands.push({
        deviceId: dev.id,
        command: wantsOff ? 'turn_off' : 'turn_on',
      });
    }
    if (commands.length > 0) return commands;
  }

  // Scene match
  for (const scene of devices.filter((d) => d.category === 'scene')) {
    const sceneWords = normalizeEs(scene.name)
      .split(/\s+/)
      .filter((w) => w.length >= 4);
    if (sceneWords.length > 0 && sceneWords.every((w) => lower.includes(w))) {
      return [{ deviceId: scene.id, command: 'activate' }];
    }
  }

  // Individual device match
  for (const dev of devices) {
    if (!dev.controllable) continue;
    const devNorm = normalizeEs(`${dev.name} ${dev.room}`);
    const words = devNorm.split(/\s+/).filter((w) => w.length >= 4 && w !== 'wifi' && w !== 'real');

    const matchedByName = words.some((w) => lower.includes(w));
    const matchedByType =
      (dev.category === 'tv' && (lower.includes('tele') || lower.includes('tv') || lower.includes('roku'))) ||
      (dev.category === 'climate' && (lower.includes('aire') || lower.includes('clima'))) ||
      (dev.category === 'speaker' && (lower.includes('parlante') || lower.includes('musica'))) ||
      (dev.category === 'switch' && (lower.includes('enchufe') || lower.includes('shelly')));

    if (!matchedByName && !matchedByType) continue;
    if (mentionedRoom && !normalizeEs(dev.room).includes(mentionedRoom) && !matchedByName) {
      continue;
    }

    let command: CommandType | null = null;
    let textValue: string | undefined;
    let numericValue = numberVal;

    if (dev.category === 'climate' && numberVal && numberVal >= 16 && numberVal <= 30) {
      command = 'set_temperature';
    } else if (
      dev.category === 'climate' &&
      (lower.includes('frio') || lower.includes('calor') || lower.includes('ventilador'))
    ) {
      command = 'set_hvac_mode';
      textValue = lower.includes('calor') ? 'heat' : lower.includes('frio') ? 'cool' : 'fan_only';
    } else if (
      (dev.category === 'tv' || dev.category === 'speaker') &&
      (lower.includes('silencia') || lower.includes('mute'))
    ) {
      command = lower.includes('quita') ? 'unmute' : 'mute';
    } else if (
      (dev.category === 'tv' || dev.category === 'speaker') &&
      (lower.includes('sube el volumen') || lower.includes('baja el volumen') || lower.includes('volumen'))
    ) {
      command = 'set_volume';
      if (numericValue === undefined) {
        const cur = dev.volume ?? 25;
        numericValue = lower.includes('baja') ? Math.max(0, cur - 10) : Math.min(100, cur + 10);
      }
    } else if (
      dev.category === 'tv' &&
      ['netflix', 'youtube', 'spotify', 'disney', 'prime'].some((app) => lower.includes(app))
    ) {
      command = 'launch_app';
      const app = ['Netflix', 'YouTube', 'Spotify', 'Disney+', 'Prime'].find((a) =>
        lower.includes(a.toLowerCase().replace('+', ''))
      );
      textValue = app || 'Home';
    } else if (
      dev.category === 'light' &&
      ['rojo', 'azul', 'verde', 'calido', 'amarillo', 'blanco', 'naranja', 'turquesa'].some((c) =>
        lower.includes(c)
      )
    ) {
      command = 'set_color';
      textValue = ['rojo', 'azul', 'verde', 'calido', 'amarillo', 'blanco', 'naranja', 'turquesa'].find(
        (c) => lower.includes(c)
      );
    } else if (
      dev.category === 'light' &&
      (lower.includes('brillo') || lower.includes('%') || (numberVal !== undefined && !wantsOff))
    ) {
      if (numberVal !== undefined) {
        command = 'set_brightness';
      } else if (lower.includes('baja')) {
        command = 'set_brightness';
        numericValue = Math.max(10, (dev.brightness ?? 70) - 30);
      } else if (lower.includes('sube')) {
        command = 'set_brightness';
        numericValue = Math.min(100, (dev.brightness ?? 50) + 30);
      }
    } else if (wantsOff) {
      command = 'turn_off';
    } else if (wantsOn) {
      command = 'turn_on';
    } else if (lower.includes('alterna') || lower.includes('cambia')) {
      command = 'toggle';
    }

    if (command) {
      commands.push({
        deviceId: dev.id,
        command,
        numericValue,
        textValue,
      });
    }
  }

  return commands;
}

/**
 * Zero-API-Key Spanish Voice Assistant Engine:
 * - Processes real-time on-device transcribed Spanish voice commands immediately
 * - Scans real Wi-Fi network on request
 * - Hands off complex open-ended queries or live Wi-Fi analysis directly to the user's installed Gemini mobile app!
 */
export async function runLocalAndGeminiAppTurn(
  input: AssistantTurnInput
): Promise<AssistantTurnOutput> {
  const rawText = input.text.trim();
  const lower = normalizeEs(rawText);

  // 1. Direct request to open / consult the user's installed official Gemini App
  if (
    lower.includes('app de gemini') ||
    lower.includes('abre gemini') ||
    lower.includes('abrir gemini') ||
    lower.includes('enviar a gemini') ||
    lower.includes('preguntale a gemini')
  ) {
    if (lower.includes('voz') || lower === 'abre gemini' || lower === 'abrir gemini') {
      const res = await launchOfficialGeminiVoice();
      return {
        replyText: res.message,
        executedActions: [],
        openedExternalGemini: res.ok,
      };
    }
    const res = await sendDevicesToOfficialGeminiApp(input.devices, rawText);
    return {
      replyText: res.message,
      executedActions: [],
      openedExternalGemini: res.ok,
    };
  }

  // 2. Scan real Wi-Fi network
  if (
    lower.includes('escanea') ||
    lower.includes('buscar dispositivos') ||
    lower.includes('actualizar red') ||
    lower.includes('quien esta en mi wifi') ||
    lower.includes('escanear wifi')
  ) {
    const count = await input.onScanNetwork();
    return {
      replyText:
        count > 0
          ? `Escaneo del Wi‑Fi terminado. Detecté ${count} dispositivos reales conectados a tu red.`
          : 'Terminé de escanear la subred. Si estás en la vista previa web remota, instala la app en tu celular para escanear los equipos físicos de tu Wi‑Fi.',
      executedActions: [],
    };
  }

  // 3. List / report connected Wi-Fi devices
  if (
    lower.includes('que dispositivos') ||
    lower.includes('cuantos dispositivos') ||
    lower.includes('conectados') ||
    lower.includes('que hay en mi wifi') ||
    lower.includes('estado de la casa')
  ) {
    if (input.devices.length === 0) {
      return {
        replyText:
          'Aún no hay dispositivos en la lista. Dime "escanear Wi‑Fi" o toca Escanear en la pestaña Dispositivos estando conectado al Wi‑Fi de tu casa.',
        executedActions: [],
      };
    }
    const sample = input.devices
      .slice(0, 6)
      .map((d) => `${d.name}${d.ip ? ` (${d.ip})` : ''}`)
      .join(', ');
    return {
      replyText: `Hay ${input.devices.length} dispositivos detectados en tu Wi‑Fi: ${sample}${
        input.devices.length > 6 ? ' y más.' : '.'
      }`,
      executedActions: [],
    };
  }

  // 4. Multi-clause Smart Home Control ("apaga la luz del living y pon el aire a 22")
  const clauses = rawText.split(/\s+(?:y|e|luego|despues)\s+|,\s*/i).filter(Boolean);
  const allCommands: DeviceCommand[] = [];
  for (const clause of clauses) {
    const parsed = parseSingleClauseCommands(clause, input.devices);
    for (const cmd of parsed) {
      if (!allCommands.some((c) => c.deviceId === cmd.deviceId && c.command === cmd.command)) {
        allCommands.push(cmd);
      }
    }
  }

  if (allCommands.length > 0) {
    const executed = await input.onExecuteCommands(allCommands);
    const summaryText = executed.map((e) => e.summary).join('. ');
    return {
      replyText: `Listo. ${summaryText}.`,
      executedActions: executed,
    };
  }

  // 5. If no local device matched, offer 1-tap handoff to their official Gemini app with live Wi-Fi inventory
  if (input.devices.length === 0) {
    return {
      replyText:
        'Todavía no hay dispositivos escaneados para controlar. Toca "Escanear Wi‑Fi Real" en la pestaña Dispositivos o vincula tu Home Assistant en Ajustes.',
      executedActions: [],
    };
  }

  return {
    replyText: `No encontré un dispositivo controlable que coincida con "${rawText}". Puedes decir "escanear Wi‑Fi", controlar tus equipos de Home Assistant/Shelly/Roku, o tocar "Enviar Wi‑Fi a mi App Gemini" para analizar tu red directamente en tu app oficial de Gemini.`,
    executedActions: [],
  };
}
