import { DeviceCategory, DeviceCommand, SmartDevice } from '../types/devices';
import { resolveColorHex } from './demoDevices';

interface HaEntityState {
  entity_id: string;
  state: string;
  attributes: Record<string, any>;
}

function normalizeBaseUrl(rawUrl: string): string {
  let clean = rawUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(clean)) {
    clean = `http://${clean}`;
  }
  return clean;
}

function hexToRgbTuple(hex: string): [number, number, number] {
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

function inferRoomFromName(friendlyName: string, entityId: string): string {
  const lower = `${friendlyName} ${entityId}`.toLowerCase();
  const roomKeywords: Array<[string[], string]> = [
    [['living', 'sala', 'comedor', 'salon', 'salón'], 'Living'],
    [['dormitorio', 'habitacion', 'habitación', 'cuarto', 'cama', 'bedroom'], 'Dormitorio'],
    [['cocina', 'kitchen'], 'Cocina'],
    [['oficina', 'escritorio', 'estudio', 'office'], 'Oficina'],
    [['bano', 'baño', 'bathroom'], 'Baño'],
    [['patio', 'jardin', 'jardín', 'terraza', 'balcon', 'balcón', 'garage'], 'Exterior'],
  ];
  for (const [keys, label] of roomKeywords) {
    if (keys.some((k) => lower.includes(k))) return label;
  }
  return 'Casa';
}

function mapDomainToCategory(domain: string, attrs: Record<string, any>): DeviceCategory | null {
  switch (domain) {
    case 'light':
      return 'light';
    case 'switch':
    case 'input_boolean':
      return 'switch';
    case 'fan':
      return 'fan';
    case 'cover':
      return 'cover';
    case 'climate':
      return 'climate';
    case 'scene':
    case 'script':
      return 'scene';
    case 'media_player': {
      const devClass = String(attrs.device_class || '').toLowerCase();
      const name = String(attrs.friendly_name || '').toLowerCase();
      if (
        devClass === 'tv' ||
        name.includes('tv') ||
        name.includes('tele') ||
        name.includes('roku') ||
        name.includes('chromecast')
      ) {
        return 'tv';
      }
      return 'speaker';
    }
    case 'sensor': {
      const devClass = String(attrs.device_class || '');
      if (['temperature', 'humidity', 'power', 'energy', 'illuminance'].includes(devClass)) {
        return 'sensor';
      }
      return null;
    }
    case 'device_tracker': {
      if (attrs.ip || attrs.source_type === 'router') {
        return 'network';
      }
      return null;
    }
    default:
      return null;
  }
}

export async function testHomeAssistantConnection(
  haUrl: string,
  haToken: string
): Promise<{ ok: boolean; message: string; version?: string }> {
  if (!haUrl.trim() || !haToken.trim()) {
    return { ok: false, message: 'Ingresa la URL y el Long-Lived Access Token de Home Assistant.' };
  }
  const baseUrl = normalizeBaseUrl(haUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const [apiRes, configRes] = await Promise.all([
      fetch(`${baseUrl}/api/`, {
        headers: {
          Authorization: `Bearer ${haToken.trim()}`,
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
      }),
      fetch(`${baseUrl}/api/config`, {
        headers: {
          Authorization: `Bearer ${haToken.trim()}`,
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
      }).catch(() => null),
    ]);

    if (apiRes.status === 401 || apiRes.status === 403) {
      return { ok: false, message: 'Token rechazado por Home Assistant (401/403).' };
    }
    if (!apiRes.ok) {
      return { ok: false, message: `Error HTTP ${apiRes.status} al conectar con ${baseUrl}` };
    }
    const cfg = configRes && configRes.ok ? await configRes.json() : null;
    const locName = cfg?.location_name ? ` (${cfg.location_name})` : '';
    const ver = cfg?.version ? ` v${cfg.version}` : '';
    return {
      ok: true,
      version: cfg?.version,
      message: `Conectado a Home Assistant${locName}${ver}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: `No se pudo conectar a ${baseUrl}. Verifica estar en el mismo Wi‑Fi (${err?.message || 'timeout'}).`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchHomeAssistantDevices(
  haUrl: string,
  haToken: string
): Promise<SmartDevice[]> {
  const baseUrl = normalizeBaseUrl(haUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(`${baseUrl}/api/states`, {
      headers: {
        Authorization: `Bearer ${haToken.trim()}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Home Assistant devolvió HTTP ${res.status}`);
    }
    const entities: HaEntityState[] = await res.json();
    const hostMatch = baseUrl.match(/\/\/([^:/]+)/);
    const haHost = hostMatch ? hostMatch[1] : undefined;

    const mapped: SmartDevice[] = [];

    for (const entity of entities) {
      const [domain] = entity.entity_id.split('.');
      const attrs = entity.attributes || {};
      const category = mapDomainToCategory(domain, attrs);
      if (!category) continue;

      const friendlyName = String(attrs.friendly_name || entity.entity_id);
      const unavailable = entity.state === 'unavailable' || entity.state === 'unknown';
      const isOn =
        category === 'climate'
          ? !unavailable && entity.state !== 'off'
          : category === 'cover'
          ? entity.state === 'open' || entity.state === 'opening'
          : category === 'tv' || category === 'speaker'
          ? !['off', 'standby', 'unavailable', 'unknown'].includes(entity.state)
          : entity.state === 'on';

      const rgb = Array.isArray(attrs.rgb_color) ? attrs.rgb_color : null;
      const colorHex = rgb
        ? `#${rgb.map((n: number) => Number(n).toString(16).padStart(2, '0')).join('')}`
        : undefined;

      mapped.push({
        id: `ha:${entity.entity_id}`,
        entityId: entity.entity_id,
        name: friendlyName,
        room: category === 'scene' ? 'Escenas' : inferRoomFromName(friendlyName, entity.entity_id),
        category,
        protocol: 'home_assistant',
        ip: attrs.ip || haHost,
        hostname: attrs.host_name || undefined,
        discoverySource: domain === 'device_tracker' ? 'Router / Home Assistant' : 'Home Assistant',
        manufacturer: attrs.manufacturer || 'Home Assistant',
        model: attrs.model || domain,
        online: domain === 'device_tracker' ? entity.state === 'home' : !unavailable,
        isOn,
        brightness:
          typeof attrs.brightness === 'number'
            ? Math.round((attrs.brightness / 255) * 100)
            : undefined,
        colorHex,
        volume:
          typeof attrs.volume_level === 'number'
            ? Math.round(attrs.volume_level * 100)
            : undefined,
        muted: typeof attrs.is_volume_muted === 'boolean' ? attrs.is_volume_muted : undefined,
        appName: attrs.app_name || attrs.source || undefined,
        mediaTitle: attrs.media_title || undefined,
        sources: Array.isArray(attrs.source_list) ? attrs.source_list : undefined,
        temperature:
          typeof attrs.temperature === 'number' ? attrs.temperature : undefined,
        currentTemperature:
          typeof attrs.current_temperature === 'number' ? attrs.current_temperature : undefined,
        hvacMode:
          category === 'climate' && !unavailable
            ? (entity.state as SmartDevice['hvacMode'])
            : undefined,
        sensorValue:
          category === 'sensor'
            ? `${entity.state}${attrs.unit_of_measurement ? ` ${attrs.unit_of_measurement}` : ''}`
            : undefined,
        sensorUnit: attrs.unit_of_measurement,
        controllable: category !== 'sensor',
      });
    }

    return mapped;
  } finally {
    clearTimeout(timer);
  }
}

export async function executeHomeAssistantCommand(
  haUrl: string,
  haToken: string,
  device: SmartDevice,
  cmd: DeviceCommand
): Promise<string> {
  if (!device.entityId) {
    throw new Error('El dispositivo no tiene entity_id de Home Assistant.');
  }
  const baseUrl = normalizeBaseUrl(haUrl);
  const [domain] = device.entityId.split('.');
  let serviceDomain = domain;
  let serviceName = 'turn_on';
  const payload: Record<string, any> = { entity_id: device.entityId };

  switch (cmd.command) {
    case 'turn_on':
    case 'activate':
      if (domain === 'cover') {
        serviceName = 'open_cover';
      } else {
        serviceName = 'turn_on';
      }
      break;
    case 'turn_off':
      if (domain === 'cover') {
        serviceName = 'close_cover';
      } else {
        serviceName = 'turn_off';
      }
      break;
    case 'toggle':
      serviceName = domain === 'scene' || domain === 'script' ? 'turn_on' : 'toggle';
      break;
    case 'set_brightness':
      serviceDomain = 'light';
      serviceName = 'turn_on';
      payload.brightness_pct = Math.max(1, Math.min(100, Math.round(cmd.numericValue ?? 75)));
      break;
    case 'set_color': {
      serviceDomain = 'light';
      serviceName = 'turn_on';
      const hex = resolveColorHex(cmd.textValue);
      payload.rgb_color = hexToRgbTuple(hex);
      break;
    }
    case 'set_volume':
      serviceDomain = 'media_player';
      serviceName = 'volume_set';
      payload.volume_level = Math.max(0, Math.min(100, cmd.numericValue ?? 30)) / 100;
      break;
    case 'volume_up':
      serviceDomain = 'media_player';
      serviceName = 'volume_up';
      break;
    case 'volume_down':
      serviceDomain = 'media_player';
      serviceName = 'volume_down';
      break;
    case 'mute':
      serviceDomain = 'media_player';
      serviceName = 'volume_mute';
      payload.is_volume_muted = true;
      break;
    case 'unmute':
      serviceDomain = 'media_player';
      serviceName = 'volume_mute';
      payload.is_volume_muted = false;
      break;
    case 'media_play':
      serviceDomain = 'media_player';
      serviceName = 'media_play';
      break;
    case 'media_pause':
      serviceDomain = 'media_player';
      serviceName = 'media_pause';
      break;
    case 'launch_app':
      serviceDomain = 'media_player';
      serviceName = 'select_source';
      payload.source = cmd.textValue || 'Home';
      break;
    case 'set_temperature':
      serviceDomain = 'climate';
      serviceName = 'set_temperature';
      payload.temperature = Number(cmd.numericValue ?? 23);
      break;
    case 'set_hvac_mode':
      serviceDomain = 'climate';
      serviceName = 'set_hvac_mode';
      payload.hvac_mode = cmd.textValue || 'cool';
      break;
  }

  const res = await fetch(`${baseUrl}/api/services/${serviceDomain}/${serviceName}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${haToken.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Error Home Assistant (${res.status}) ejecutando ${serviceDomain}.${serviceName}`);
  }

  return `${device.name}: ${serviceName} ejecutado`;
}
