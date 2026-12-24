import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { AppSettings, SmartDevice } from '../types/devices';

const SETTINGS_KEY = '@casavoz_settings_v2';
const HA_TOKEN_SECRET = 'casavoz_ha_token';
const SAVED_LAN_DEVICES_KEY = '@casavoz_lan_devices_v2';

export const DEFAULT_SETTINGS: AppSettings = {
  haUrl: 'http://homeassistant.local:8123',
  haToken: '',
  subnetPrefix: '192.168.1',
  ttsEnabled: true,
  assistantName: 'Nova',
  demoMode: false, // 100% real Wi-Fi devices by default!
};

async function setSecret(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    await AsyncStorage.setItem(`@secret_${key}`, value);
    return;
  }
  try {
    if (value) {
      await SecureStore.setItemAsync(key, value);
    } else {
      await SecureStore.deleteItemAsync(key);
    }
  } catch {
    await AsyncStorage.setItem(`@secret_${key}`, value);
  }
}

async function getSecret(key: string): Promise<string> {
  if (Platform.OS === 'web') {
    return (await AsyncStorage.getItem(`@secret_${key}`)) || '';
  }
  try {
    const val = await SecureStore.getItemAsync(key);
    return val || '';
  } catch {
    return (await AsyncStorage.getItem(`@secret_${key}`)) || '';
  }
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const [raw, haToken] = await Promise.all([
      AsyncStorage.getItem(SETTINGS_KEY),
      getSecret(HA_TOKEN_SECRET),
    ]);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      haToken,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const { haToken, ...publicSettings } = settings;
  await Promise.all([
    AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(publicSettings)),
    setSecret(HA_TOKEN_SECRET, haToken.trim()),
  ]);
}

export async function loadSavedLanDevices(): Promise<SmartDevice[]> {
  try {
    const raw = await AsyncStorage.getItem(SAVED_LAN_DEVICES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function saveLanDevices(devices: SmartDevice[]): Promise<void> {
  try {
    await AsyncStorage.setItem(SAVED_LAN_DEVICES_KEY, JSON.stringify(devices));
  } catch {
    // ignore storage errors
  }
}
