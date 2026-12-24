export interface NativeWifiInfo {
  ip: string;
  subnetPrefix: string;
  gateway: string;
  isWifi: boolean;
}

export interface NativeLanHost {
  ip: string;
  hostname: string;
  openPorts: number[];
  mdnsServices: string[];
  mdnsName: string;
  ssdpServer: string;
  ssdpLocation: string;
  latencyMs: number;
}

export interface NativeScanProgressEvent {
  scanned: number;
  total: number;
  found: number;
}

export interface GeminiAppLaunchResult {
  launched: boolean;
  method: string;
  message: string;
}

export type LanScannerModuleEvents = {
  onHostFound: (params: NativeLanHost) => void;
  onScanProgress: (params: NativeScanProgressEvent) => void;
};
