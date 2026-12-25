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

const STOP_WORDS = new Set([
  'wifi',
  'real',
  'directo',
  'smart',
  'luces',
  'enchufes',
  'audio',
  'dispositivo',
  'red',
]);

function matchesDevice(lowerClause: string, dev: SmartDevice, mentionedRoom?: string): boolean {
  const devNorm = normalizeEs(`${dev.name} ${dev.manufacturer || ''} ${dev.room}`);
  const words = devNorm
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));

  const matchedByName = words.some((w) => lowerClause.includes(w));

  const isPc = dev.protocol === 'wol_pc';
  const matchedByType =
    (dev.category === 'light' &&
      [
        'luz',
        'luces',
        'foco',
        'focos',
        'lampara',
        'velador',
        'tira',
        'wled',
        'hue',
        'wiz',
        'tapo',
        'yeelight',
        'xiaomi',
      ].some((k) => lowerClause.includes(k))) ||
    (dev.category === 'tv' &&
      [
        'tele',
        'televisor',
        'television',
        'tv',
        'pantalla',
        'roku',
        'samsung',
        'lg',
        'webos',
        'bravia',
        'sony',
        'chromecast',
        'panavox',
      ].some((k) => lowerClause.includes(k))) ||
    (dev.category === 'climate' &&
      ['aire', 'clima', 'acondicionado', 'split', 'estufa', 'panavox', 'gree', 'midea'].some((k) =>
        lowerClause.includes(k)
      )) ||
    (dev.category === 'speaker' &&
      ['parlante', 'altavoz', 'musica', 'sonos', 'nest', 'alexa', 'echo'].some((k) =>
        lowerClause.includes(k)
      )) ||
    (isPc &&
      ['compu', 'computadora', 'pc', 'laptop'].some((k) => lowerClause.includes(k))) ||
    (dev.category === 'switch' &&
      !isPc &&
      ['enchufe', 'interruptor', 'toma', 'shelly', 'kasa', 'sonoff', 'tasmota', 'tuya', 'tapo'].some(
        (k) => lowerClause.includes(k)
      ));

  if (!matchedByName && !matchedByType) return false;
  if (mentionedRoom && !normalizeEs(dev.room).includes(mentionedRoom) && !matchedByName) {
    return false;
  }
  return true;
}

function parseSingleClauseCommands(clause: string, devices: SmartDevice[]): DeviceCommand[] {
  const lower = normalizeEs(clause);
  const commands: DeviceCommand[] = [];

  const numMatch = lower.match(/(\d{1,3})/);
  const numberVal = numMatch ? Number(numMatch[1]) : undefined;

  const wantsOff = [
    'apaga',
    'desactiva',
    'cierra',
    'cerra',
    'deten',
    'detene',
    'corta',
  ].some((v) => lower.includes(v));

  const wantsOn = [
    'prende',
    'enciende',
    'encende',
    'activa',
    'abre',
    'abri',
    'pon',
    'arranca',
    'despierta',
  ].some((v) => lower.includes(v));

  const roomFilters = ['living', 'dormitorio', 'cocina', 'oficina', 'bano', 'exterior'];
  const mentionedRoom = roomFilters.find((r) => lower.includes(r));

  // Global / group commands: "apaga todo", "prende las luces", "apaga todas las luces"
  if (
    (wantsOff || wantsOn) &&
    (lower.includes('todo') ||
      lower.includes('todas las luces') ||
      lower.includes('las luces') ||
      lower.includes('todos los'))
  ) {
    const onlyLights = lower.includes('luces') || lower.includes('luz');
    const targets = devices.filter((d) => {
      if (!d.controllable || d.category === 'scene' || d.protocol === 'hue_bridge') return false;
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

  // Individual controllable device match
  for (const dev of devices) {
    if (!dev.controllable || dev.protocol === 'hue_bridge') continue;
    if (!matchesDevice(lower, dev, mentionedRoom)) continue;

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
      (lower.includes('silencia') || lower.includes('mute') || lower.includes('sonido'))
    ) {
      command = lower.includes('quita') || lower.includes('activa el sonido') ? 'unmute' : 'mute';
    } else if (
      (dev.category === 'tv' || dev.category === 'speaker') &&
      (lower.includes('volumen') ||
        lower.includes('mas fuerte') ||
        lower.includes('mas bajo') ||
        ((lower.includes('sube') || lower.includes('subi') || lower.includes('baja')) &&
          !lower.includes('brillo')))
    ) {
      if (numericValue !== undefined) {
        command = 'set_volume';
      } else if (lower.includes('baja') || lower.includes('mas bajo')) {
        command = 'volume_down';
      } else {
        command = 'volume_up';
      }
    } else if (
      (dev.category === 'tv' || dev.category === 'speaker') &&
      (lower.includes('pausa') || lower.includes('reproduce') || lower.includes('reproduci') || lower.includes('play'))
    ) {
      command = lower.includes('pausa') ? 'media_pause' : 'media_play';
    } else if (
      dev.category === 'tv' &&
      ['netflix', 'youtube', 'spotify', 'disney', 'prime'].some((app) => lower.includes(app))
    ) {
      command = 'launch_app';
      const app = ['Netflix', 'YouTube', 'Spotify', 'Disney+', 'Prime'].find((a) =>
        lower.includes(a.toLowerCase().replace('+', ''))
      );
      textValue = app || 'YouTube';
    } else if (
      dev.category === 'light' &&
      [
        'rojo',
        'azul',
        'verde',
        'calido',
        'amarillo',
        'blanco',
        'naranja',
        'turquesa',
        'violeta',
        'rosa',
      ].some((c) => lower.includes(c))
    ) {
      command = 'set_color';
      textValue = [
        'rojo',
        'azul',
        'verde',
        'calido',
        'amarillo',
        'blanco',
        'naranja',
        'turquesa',
        'violeta',
        'rosa',
      ].find((c) => lower.includes(c));
    } else if (
      dev.category === 'light' &&
      (lower.includes('brillo') || lower.includes('%') || (numberVal !== undefined && !wantsOff))
    ) {
      if (numberVal !== undefined) {
        command = 'set_brightness';
      } else if (lower.includes('baja')) {
        command = 'set_brightness';
        numericValue = Math.max(10, (dev.brightness ?? 70) - 30);
      } else if (lower.includes('sube') || lower.includes('subi')) {
        command = 'set_brightness';
        numericValue = Math.min(100, (dev.brightness ?? 50) + 30);
      }
    } else if (dev.protocol === 'wol_pc' && wantsOn) {
      command = 'wake_on_lan';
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

export async function runLocalAndGeminiAppTurn(
  input: AssistantTurnInput
): Promise<AssistantTurnOutput> {
  const rawText = input.text.trim();
  const lower = normalizeEs(rawText);

  // 1. Direct request to open / consult the user's installed official Gemini App
  if (
    lower.includes('app de gemini') ||
    lower.includes('abre gemini') ||
    lower.includes('abri gemini') ||
    lower.includes('abrir gemini') ||
    lower.includes('enviar a gemini') ||
    lower.includes('preguntale a gemini')
  ) {
    if (
      lower.includes('voz') ||
      lower === 'abre gemini' ||
      lower === 'abri gemini' ||
      lower === 'abrir gemini'
    ) {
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
          ? `Escaneo del Wi‑Fi terminado. Detecté ${count} dispositivos reales en tu red.`
          : 'Terminé de escanear la subred. Asegúrate de abrir el APK instalado en tu celular conectado al Wi‑Fi de tu casa.',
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
          'Aún no hay dispositivos en la lista. Dime "escanear Wi‑Fi" o toca Escanear en la pestaña Red Wi‑Fi.',
        executedActions: [],
      };
    }
    const controllable = input.devices.filter((d) => d.controllable).length;
    const sample = input.devices
      .slice(0, 6)
      .map((d) => `${d.name}${d.ip ? ` (${d.ip})` : ''}`)
      .join(', ');
    return {
      replyText: `Hay ${input.devices.length} equipos en tu Wi‑Fi (${controllable} listos para controlar): ${sample}${
        input.devices.length > 6 ? ' y más.' : '.'
      }`,
      executedActions: [],
    };
  }

  // 4. Multi-clause Smart Home Control ("prendé la tele y apagá la luz")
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
    const allOk = executed.every((e) => e.success);
    const summaryText = executed.map((e) => e.summary).join('. ');
    return {
      replyText: allOk ? `Listo. ${summaryText}.` : summaryText,
      executedActions: executed,
    };
  }

  // 5. Check if the user mentioned a detected Wi-Fi device that isn't configured with a driver yet
  const nonControllableMatch = input.devices.find(
    (d) => !d.controllable && matchesDevice(lower, d)
  );
  if (nonControllableMatch) {
    return {
      replyText: `Encontré "${nonControllableMatch.name}" (${nonControllableMatch.ip || 'Wi‑Fi'}), pero aún no tiene controlador asignado. En la pestaña Red Wi‑Fi toca la tarjeta → "Elegir Marca / Tipo" (o "Prender con Gemini" si ya está en Google Home).`,
      executedActions: [],
    };
  }

  if (input.devices.length === 0) {
    return {
      replyText:
        'Todavía no hay dispositivos escaneados. Ve a la pestaña Red Wi‑Fi y toca "Escanear y Detectar Controles".',
      executedActions: [],
    };
  }

  return {
    replyText: `No encontré un equipo con ese nombre para "${rawText}". Puedes renombrar tus equipos tocando "Editar / Marca" en su tarjeta (ej. "TV Living" o "Luz Dormitorio") y decirme "prendé la tele" o "apagá la luz".`,
    executedActions: [],
  };
}
