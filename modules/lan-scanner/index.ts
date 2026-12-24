// Re-export the native module. On web, it will be resolved to LanScannerModule.web.ts
// and on native platforms to LanScannerModule.ts
export { default } from './src/LanScannerModule';
export * from './src/LanScanner.types';
