import { DeviceCommand, SmartDevice } from '../types/devices';

export const INITIAL_DEMO_DEVICES: SmartDevice[] = [
  {
    id: 'demo.light_living',
    entityId: 'light.luz_living',
    name: 'Luz Principal Living',
    room: 'Living',
    category: 'light',
    protocol: 'demo',
    ip: '192.168.1.21',
    manufacturer: 'Philips Hue',
    model: 'Hue Color Lamp',
    online: true,
    isOn: true,
    brightness: 80,
    colorHex: '#FFB74D',
    latencyMs: 14,
    controllable: true,
  },
  {
    id: 'demo.light_escritorio',
    entityId: 'light.tira_led_escritorio',
    name: 'Tira LED Escritorio',
    room: 'Oficina',
    category: 'light',
    protocol: 'demo',
    ip: '192.168.1.24',
    manufacturer: 'TP-Link Tapo',
    model: 'Tapo L920',
    online: true,
    isOn: false,
    brightness: 65,
    colorHex: '#4FC3F7',
    latencyMs: 19,
    controllable: true,
  },
  {
    id: 'demo.light_dormitorio',
    entityId: 'light.velador_dormitorio',
    name: 'Velador Dormitorio',
    room: 'Dormitorio',
    category: 'light',
    protocol: 'demo',
    ip: '192.168.1.28',
    manufacturer: 'Tuya Smart',
    model: 'Smart Bulb Wi-Fi',
    online: true,
    isOn: true,
    brightness: 35,
    colorHex: '#FFE082',
    latencyMs: 22,
    controllable: true,
  },
  {
    id: 'demo.switch_cafetera',
    entityId: 'switch.enchufe_cafetera',
    name: 'Enchufe Cafetera',
    room: 'Cocina',
    category: 'switch',
    protocol: 'demo',
    ip: '192.168.1.33',
    manufacturer: 'Shelly',
    model: 'Shelly Plus 1PM',
    online: true,
    isOn: false,
    powerWatts: 0,
    latencyMs: 11,
    controllable: true,
  },
  {
    id: 'demo.tv_living',
    entityId: 'media_player.smart_tv_living',
    name: 'Smart TV Living',
    room: 'Living',
    category: 'tv',
    protocol: 'demo',
    ip: '192.168.1.40',
    port: 8060,
    manufacturer: 'Roku / TCL',
    model: '4K Roku TV 55"',
    online: true,
    isOn: true,
    volume: 28,
    muted: false,
    appName: 'YouTube',
    sources: ['YouTube', 'Netflix', 'Disney+', 'Spotify', 'HDMI 1'],
    latencyMs: 16,
    controllable: true,
  },
  {
    id: 'demo.speaker_cocina',
    entityId: 'media_player.parlante_cocina',
    name: 'Parlante Cocina',
    room: 'Cocina',
    category: 'speaker',
    protocol: 'demo',
    ip: '192.168.1.44',
    port: 8008,
    manufacturer: 'Google Cast',
    model: 'Nest Audio',
    online: true,
    isOn: true,
    volume: 45,
    muted: false,
    appName: 'Spotify',
    mediaTitle: 'Lo-Fi Beats Radio',
    latencyMs: 18,
    controllable: true,
  },
  {
    id: 'demo.climate_living',
    entityId: 'climate.aire_living',
    name: 'Aire Acondicionado',
    room: 'Living',
    category: 'climate',
    protocol: 'demo',
    ip: '192.168.1.52',
    manufacturer: 'Midea / SmartLife',
    model: 'Inverter Split Wi-Fi',
    online: true,
    isOn: true,
    temperature: 23,
    currentTemperature: 24.5,
    hvacMode: 'cool',
    latencyMs: 27,
    controllable: true,
  },
  {
    id: 'demo.sensor_living',
    entityId: 'sensor.temperatura_living',
    name: 'Sensor Clima Living',
    room: 'Living',
    category: 'sensor',
    protocol: 'demo',
    ip: '192.168.1.50',
    manufacturer: 'Home Assistant',
    model: 'Zigbee Temp/Hum',
    online: true,
    isOn: true,
    sensorValue: '24.5 °C · 52%',
    latencyMs: 9,
    controllable: false,
  },
  {
    id: 'demo.scene_cine',
    entityId: 'scene.modo_cine',
    name: 'Modo Cine',
    room: 'Escenas',
    category: 'scene',
    protocol: 'demo',
    ip: '192.168.1.50',
    manufacturer: 'Home Assistant',
    model: 'Automatización',
    online: true,
    isOn: false,
    controllable: true,
  },
  {
    id: 'demo.scene_dormir',
    entityId: 'scene.buenas_noches',
    name: 'Buenas Noches',
    room: 'Escenas',
    category: 'scene',
    protocol: 'demo',
    ip: '192.168.1.50',
    manufacturer: 'Home Assistant',
    model: 'Automatización',
    online: true,
    isOn: false,
    controllable: true,
  },
];

const NAMED_COLORS: Record<string, string> = {
  rojo: '#EF5350',
  red: '#EF5350',
  azul: '#42A5F5',
  blue: '#42A5F5',
  verde: '#66BB6A',
  green: '#66BB6A',
  calido: '#FFB74D',
  cálido: '#FFB74D',
  amarillo: '#FFEE58',
  blanco: '#FFF8E7',
  naranja: '#FFA726',
  cyan: '#26C6DA',
  turquesa: '#26A69A',
};

export function resolveColorHex(input?: string): string {
  if (!input) return '#FFB74D';
  const clean = input.trim().toLowerCase();
  if (clean.startsWith('#') && (clean.length === 7 || clean.length === 4)) {
    return clean;
  }
  for (const [key, hex] of Object.entries(NAMED_COLORS)) {
    if (clean.includes(key)) return hex;
  }
  return '#FFB74D';
}

export function applyDemoCommand(
  devices: SmartDevice[],
  cmd: DeviceCommand
): { updated: SmartDevice[]; summary: string } {
  const target = devices.find((d) => d.id === cmd.deviceId || d.entityId === cmd.deviceId);
  if (!target) {
    return { updated: devices, summary: `No se encontró el dispositivo ${cmd.deviceId}` };
  }

  // Handle demo scenes that affect multiple devices!
  if (target.category === 'scene') {
    if (target.id === 'demo.scene_cine') {
      const next = devices.map((d) => {
        if (d.id === 'demo.light_living') {
          return { ...d, isOn: true, brightness: 15, colorHex: '#FFA726' };
        }
        if (d.id === 'demo.light_escritorio') {
          return { ...d, isOn: false };
        }
        if (d.id === 'demo.tv_living') {
          return { ...d, isOn: true, appName: 'Netflix', volume: 35 };
        }
        return d;
      });
      return {
        updated: next,
        summary: 'Escena Modo Cine activada (luz tenue al 15% y Smart TV en Netflix)',
      };
    }
    if (target.id === 'demo.scene_dormir') {
      const next = devices.map((d) => {
        if (d.category === 'light' || d.category === 'tv' || d.category === 'speaker') {
          return { ...d, isOn: false };
        }
        if (d.category === 'climate') {
          return { ...d, isOn: true, temperature: 24, hvacMode: 'cool' as const };
        }
        return d;
      });
      return {
        updated: next,
        summary: 'Escena Buenas Noches activada (luces y TV apagadas, aire a 24 °C)',
      };
    }
  }

  let summary = `${target.name} actualizado`;
  const updated = devices.map((d) => {
    if (d.id !== target.id) return d;
    const copy = { ...d };

    switch (cmd.command) {
      case 'turn_on':
      case 'activate':
        copy.isOn = true;
        if (copy.category === 'switch') copy.powerWatts = 1150;
        if (copy.category === 'climate' && copy.hvacMode === 'off') copy.hvacMode = 'cool';
        summary = `${copy.name} encendido`;
        break;
      case 'turn_off':
        copy.isOn = false;
        if (copy.category === 'switch') copy.powerWatts = 0;
        if (copy.category === 'climate') copy.hvacMode = 'off';
        summary = `${copy.name} apagado`;
        break;
      case 'toggle':
        copy.isOn = !copy.isOn;
        if (copy.category === 'switch') copy.powerWatts = copy.isOn ? 1150 : 0;
        summary = `${copy.name} ${copy.isOn ? 'encendido' : 'apagado'}`;
        break;
      case 'set_brightness': {
        const val = Math.max(1, Math.min(100, Math.round(cmd.numericValue ?? 75)));
        copy.isOn = true;
        copy.brightness = val;
        summary = `Brillo de ${copy.name} al ${val}%`;
        break;
      }
      case 'set_color': {
        copy.isOn = true;
        copy.colorHex = resolveColorHex(cmd.textValue);
        summary = `Color de ${copy.name} cambiado a ${cmd.textValue || 'nuevo tono'}`;
        break;
      }
      case 'set_volume': {
        const vol = Math.max(0, Math.min(100, Math.round(cmd.numericValue ?? 30)));
        copy.isOn = true;
        copy.volume = vol;
        copy.muted = vol === 0;
        summary = `Volumen de ${copy.name} al ${vol}%`;
        break;
      }
      case 'volume_up': {
        const vol = Math.min(100, (copy.volume ?? 25) + 10);
        copy.isOn = true;
        copy.volume = vol;
        copy.muted = false;
        summary = `Volumen de ${copy.name} subido al ${vol}%`;
        break;
      }
      case 'volume_down': {
        const vol = Math.max(0, (copy.volume ?? 25) - 10);
        copy.volume = vol;
        summary = `Volumen de ${copy.name} bajado al ${vol}%`;
        break;
      }
      case 'mute':
        copy.muted = true;
        summary = `${copy.name} silenciado`;
        break;
      case 'unmute':
        copy.muted = false;
        summary = `Sonido restaurado en ${copy.name}`;
        break;
      case 'media_play':
        copy.isOn = true;
        summary = `Reproduciendo en ${copy.name}`;
        break;
      case 'media_pause':
        summary = `Pausado en ${copy.name}`;
        break;
      case 'launch_app':
        copy.isOn = true;
        copy.appName = cmd.textValue || 'Home';
        summary = `Abriendo ${copy.appName} en ${copy.name}`;
        break;
      case 'set_temperature': {
        const temp = Math.max(16, Math.min(30, Number(cmd.numericValue ?? 23)));
        copy.isOn = true;
        copy.temperature = temp;
        if (!copy.hvacMode || copy.hvacMode === 'off') copy.hvacMode = 'cool';
        summary = `${copy.name} ajustado a ${temp} °C`;
        break;
      }
      case 'set_hvac_mode': {
        const mode = (cmd.textValue || 'cool') as SmartDevice['hvacMode'];
        copy.hvacMode = mode;
        copy.isOn = mode !== 'off';
        summary = `${copy.name} en modo ${mode}`;
        break;
      }
    }
    return copy;
  });

  return { updated, summary };
}
