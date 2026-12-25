export interface NativeWifiInfo {
  ip: string;
  subnetPrefix: string;
  gateway: string;
  isWifi: boolean;
}

export interface NativeLanHost {
  ip: string;
  hostname: string;
  mac?: string;
  openPorts: number[];
  mdnsServices: string[];
  mdnsName: string;
  ssdpServer: string;
  ssdpLocation: string;
  protoHint?: string;
  protoMeta?: string;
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

export interface NativeCommandResult {
  ok: boolean;
  token?: string;
  response?: string;
  message: string;
}

export type LanScannerModuleEvents = {
  onHostFound: (params: NativeLanHost) => void;
  onScanProgress: (params: NativeScanProgressEvent) => void;
};
