export type DeviceCategory =
  | 'light'
  | 'switch'
  | 'tv'
  | 'speaker'
  | 'climate'
  | 'sensor'
  | 'fan'
  | 'cover'
  | 'scene'
  | 'network';

export type DeviceProtocol =
  | 'home_assistant'
  | 'shelly'
  | 'roku'
  | 'hue'
  | 'chromecast'
  | 'tuya_lan'
  | 'tapo_lan'
  | 'upnp_tv'
  | 'lan_http'
  | 'lan_host'
  | 'demo';

export interface SmartDevice {
  id: string;
  entityId?: string;
  name: string;
  room: string;
  category: DeviceCategory;
  protocol: DeviceProtocol;
  ip?: string;
  port?: number;
  openPorts?: number[];
  hostname?: string;
  discoverySource?: string;
  manufacturer?: string;
  model?: string;
  online: boolean;
  isOn: boolean;
  // Light attributes
  brightness?: number; // 0 - 100
  colorHex?: string;
  // Media / TV / Speaker attributes
  volume?: number; // 0 - 100
  muted?: boolean;
  appName?: string;
  mediaTitle?: string;
  sources?: string[];
  // Climate attributes
  temperature?: number;
  currentTemperature?: number;
  hvacMode?: 'off' | 'cool' | 'heat' | 'auto' | 'fan_only';
  // Sensor / Power attributes
  sensorValue?: string;
  sensorUnit?: string;
  powerWatts?: number;
  latencyMs?: number;
  controllable: boolean;
}

export type CommandType =
  | 'turn_on'
  | 'turn_off'
  | 'toggle'
  | 'set_brightness'
  | 'set_color'
  | 'set_volume'
  | 'mute'
  | 'unmute'
  | 'media_play'
  | 'media_pause'
  | 'launch_app'
  | 'set_temperature'
  | 'set_hvac_mode'
  | 'activate';

export interface DeviceCommand {
  deviceId: string;
  command: CommandType;
  numericValue?: number;
  textValue?: string;
}

export interface ExecutedActionLog {
  deviceId: string;
  deviceName: string;
  summary: string;
  success: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  isVoice?: boolean;
  timestamp: number;
  actions?: ExecutedActionLog[];
}

export interface AppSettings {
  haUrl: string;
  haToken: string;
  subnetPrefix: string;
  ttsEnabled: boolean;
  assistantName: string;
  demoMode: boolean;
}

export interface WifiScanProgress {
  scanning: boolean;
  scannedCount: number;
  totalCount: number;
  foundCount: number;
  localIp: string;
  gatewayIp?: string;
  subnetPrefix: string;
  nativeEngine: boolean;
}
