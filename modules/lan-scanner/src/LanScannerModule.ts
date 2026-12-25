import { NativeModule, requireOptionalNativeModule } from 'expo';
import {
  GeminiAppLaunchResult,
  LanScannerModuleEvents,
  NativeCommandResult,
  NativeLanHost,
  NativeWifiInfo,
} from './LanScanner.types';

declare class LanScannerNativeModule extends NativeModule<LanScannerModuleEvents> {
  getWifiInfoAsync(): Promise<NativeWifiInfo>;
  scanLanAsync(subnetPrefix: string): Promise<NativeLanHost[]>;
  probeIpAsync(ip: string, customPort: number): Promise<NativeLanHost | null>;
  isGeminiAppInstalledAsync(): Promise<boolean>;
  openGeminiVoiceOverlayAsync(): Promise<GeminiAppLaunchResult>;
  sendToGeminiAppAsync(prompt: string): Promise<NativeCommandResult & GeminiAppLaunchResult>;
  sendWakeOnLanAsync(macAddress: string, broadcastIp: string): Promise<NativeCommandResult>;
  kasaCommandAsync(ip: string, payloadJson: string): Promise<NativeCommandResult>;
  wizCommandAsync(ip: string, payloadJson: string): Promise<NativeCommandResult>;
  greeAcCommandAsync(
    ip: string,
    colsJsonArray: string,
    datJsonArray: string
  ): Promise<NativeCommandResult>;
  yeelightCommandAsync(
    ip: string,
    method: string,
    paramsJsonArray: string
  ): Promise<NativeCommandResult>;
  sonySimpleIpCommandAsync(ip: string, commandLine: string): Promise<NativeCommandResult>;
  goveeCommandAsync(ip: string, payloadJson: string): Promise<NativeCommandResult>;
  lifxCommandAsync(
    ip: string,
    turnOn: boolean,
    brightnessPct: number
  ): Promise<NativeCommandResult>;
  samsungTvCommandAsync(ip: string, keyCmd: string, savedToken: string): Promise<NativeCommandResult>;
  lgWebOsCommandAsync(
    ip: string,
    uri: string,
    payloadJson: string,
    clientKey: string
  ): Promise<NativeCommandResult>;
  tuyaLocalCommandAsync(
    ip: string,
    deviceId: string,
    localKey: string,
    dpsJson: string,
    version: string
  ): Promise<NativeCommandResult>;
}

export default requireOptionalNativeModule<LanScannerNativeModule>('LanScanner');
