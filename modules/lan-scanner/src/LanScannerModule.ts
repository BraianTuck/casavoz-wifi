import { NativeModule, requireOptionalNativeModule } from 'expo';
import {
  GeminiAppLaunchResult,
  LanScannerModuleEvents,
  NativeLanHost,
  NativeWifiInfo,
} from './LanScanner.types';

declare class LanScannerNativeModule extends NativeModule<LanScannerModuleEvents> {
  getWifiInfoAsync(): Promise<NativeWifiInfo>;
  scanLanAsync(subnetPrefix: string): Promise<NativeLanHost[]>;
  probeIpAsync(ip: string, customPort: number): Promise<NativeLanHost | null>;
  isGeminiAppInstalledAsync(): Promise<boolean>;
  openGeminiVoiceOverlayAsync(): Promise<GeminiAppLaunchResult>;
  sendToGeminiAppAsync(prompt: string): Promise<GeminiAppLaunchResult>;
}

export default requireOptionalNativeModule<LanScannerNativeModule>('LanScanner');
