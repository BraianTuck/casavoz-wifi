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
  | 'wiz_lan'
  | 'gree_ac'
  | 'midea_ac'
  | 'yeelight'
  | 'miio_lan'
  | 'govee_lan'
  | 'lifx_lan'
  | 'broadlink'
  | 'shelly'
  | 'tasmota'
  | 'sonoff_diy'
  | 'wled'
  | 'esphome'
  | 'kasa_lan'
  | 'tapo_lan'
  | 'tuya_lan'
  | 'hue_bridge'
  | 'hue'
  | 'roku'
  | 'samsung_tv'
  | 'lg_webos'
  | 'sony_bravia'
  | 'chromecast'
  | 'upnp_tv'
  | 'upnp_speaker'
  | 'wol_pc'
  | 'custom_http'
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
  mac?: string;
  openPorts?: number[];
  hostname?: string;
  discoverySource?: string;
  manufacturer?: string;
  model?: string;
  online: boolean;
  isOn: boolean;
  // Local keys & device credentials (stored locally inside CasaVoz)
  needsPairing?: boolean;
  pairingHint?: string;
  authToken?: string;
  bridgeIp?: string;
  hueLightId?: string;
  tuyaDeviceId?: string;
  tuyaLocalKey?: string;
  tuyaVersion?: 'auto' | '3.1' | '3.3' | '3.4' | '3.5';
  tuyaDpId?: string;
  tuyaSwitchCode?: string;
  tapoEmail?: string;
  tapoPassword?: string;
  miioToken?: string;
  mideaDeviceId?: string;
  mideaToken?: string;
  mideaKey?: string;
  httpUser?: string;
  httpPassword?: string;
  upnpRenderingUrl?: string;
  upnpAvTransportUrl?: string;
  customOnUrl?: string;
  customOffUrl?: string;
  customMethod?: 'GET' | 'POST';
  userCustomized?: boolean;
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

export type AccountBrandType = 'smartlife' | 'tapo' | 'xiaomi' | 'midea';

export type CommandType =
  | 'turn_on'
  | 'turn_off'
  | 'toggle'
  | 'set_brightness'
  | 'set_color'
  | 'set_volume'
  | 'volume_up'
  | 'volume_down'
  | 'mute'
  | 'unmute'
  | 'media_play'
  | 'media_pause'
  | 'launch_app'
  | 'nav_up'
  | 'nav_down'
  | 'nav_left'
  | 'nav_right'
  | 'nav_select'
  | 'nav_back'
  | 'nav_home'
  | 'wake_on_lan'
  | 'pair'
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
  needsKeyModal?: boolean;
  needsAccountBrand?: AccountBrandType;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  isVoice?: boolean;
  timestamp: number;
  actions?: ExecutedActionLog[];
}

export type TuyaCloudRegion = 'us' | 'eu' | 'cn' | 'in';

export interface AppSettings {
  haUrl: string;
  haToken: string;
  tapoEmail: string;
  tapoPassword: string;
  tuyaUserCode: string;
  tuyaSharingSession: string;
  tuyaAccountName: string;
  tuyaAccessId: string;
  tuyaAccessSecret: string;
  tuyaRegion: TuyaCloudRegion;
  xiaomiEmail: string;
  xiaomiPassword: string;
  xiaomiLinkedCount: number;
  mideaEmail: string;
  mideaPassword: string;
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
