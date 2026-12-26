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
  tuyaFetchCloudKeysAsync(
    accessId: string,
    accessSecret: string,
    region: string
  ): Promise<NativeCommandResult>;
  tuyaCloudCommandAsync(
    accessId: string,
    accessSecret: string,
    region: string,
    deviceId: string,
    commandsJsonArray: string
  ): Promise<NativeCommandResult>;
  tapoCommandAsync(
    ip: string,
    email: string,
    password: string,
    payloadJson: string
  ): Promise<NativeCommandResult>;
  miioCommandAsync(
    ip: string,
    tokenHex: string,
    method: string,
    paramsJsonArray: string
  ): Promise<NativeCommandResult>;
  mideaAcCommandAsync(
    ip: string,
    deviceIdStr: string,
    tokenHex: string,
    keyHex: string,
    powerOn: boolean,
    tempC: number,
    modeInt: number
  ): Promise<NativeCommandResult>;
  mideaAcSmartCommandAsync(ip: string, paramsJson: string): Promise<NativeCommandResult>;
  mideaAccountSyncAsync(email: string, password: string): Promise<NativeCommandResult>;
  tuyaQrStartAsync(userCode: string): Promise<NativeCommandResult>;
  tuyaQrPollAsync(userCode: string, qrToken: string): Promise<NativeCommandResult>;
  tuyaSharingSyncAsync(sessionJson: string): Promise<NativeCommandResult>;
  tuyaSharingCommandAsync(
    sessionJson: string,
    deviceId: string,
    commandsJsonArray: string
  ): Promise<NativeCommandResult>;
  openSmartLifeAppAsync(): Promise<NativeCommandResult>;
  xiaomiQrStartAsync(): Promise<NativeCommandResult>;
  xiaomiQrPollAsync(stateJson: string): Promise<NativeCommandResult>;
  xiaomiPasswordSyncAsync(email: string, password: string): Promise<NativeCommandResult>;
}

export default requireOptionalNativeModule<LanScannerNativeModule>('LanScanner');
