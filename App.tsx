import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import LanScannerModule from './modules/lan-scanner';
import {
  AppSettings,
  ChatMessage,
  DeviceCommand,
  ExecutedActionLog,
  SmartDevice,
  WifiScanProgress,
} from './src/types/devices';
import { Palette } from './src/theme/colors';
import {
  DEFAULT_SETTINGS,
  loadSavedLanDevices,
  loadSettings,
  saveLanDevices,
  saveSettings,
} from './src/services/storage';
import { applyDemoCommand, INITIAL_DEMO_DEVICES } from './src/services/demoDevices';
import {
  executeHomeAssistantCommand,
  fetchHomeAssistantDevices,
  testHomeAssistantConnection,
} from './src/services/homeAssistant';
import {
  detectLocalNetworkInfo,
  executeDirectWifiCommand,
  parseManualNetworkInput,
  probeHostIp,
  scanLocalWifiSubnet,
} from './src/services/wifiScanner';
import { runLocalAndGeminiAppTurn } from './src/services/geminiAssistant';
import { parseCasaVozDeepLink } from './src/services/geminiAppBridge';
import { speakAssistantReply } from './src/services/audioUtils';
import { AssistantTab } from './src/components/AssistantTab';
import { DevicesTab } from './src/components/DevicesTab';
import { SettingsTab } from './src/components/SettingsTab';

type TabId = 'devices' | 'assistant' | 'settings';

function AppShell() {
  const [activeTab, setActiveTab] = useState<TabId>('devices');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [demoDevices, setDemoDevices] = useState<SmartDevice[]>(INITIAL_DEMO_DEVICES);
  const [haDevices, setHaDevices] = useState<SmartDevice[]>([]);
  const [lanDevices, setLanDevices] = useState<SmartDevice[]>([]);
  const [assistantBusy, setAssistantBusy] = useState(false);

  const [scanProgress, setScanProgress] = useState<WifiScanProgress>({
    scanning: false,
    scannedCount: 0,
    totalCount: 254,
    foundCount: 0,
    localIp: 'Detectando...',
    subnetPrefix: '192.168.1',
    nativeEngine: Boolean(LanScannerModule),
  });

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      text: 'Sin API Keys ni equipos simulados: escanea los dispositivos reales del Wi‑Fi de tu celular en la pestaña Dispositivos, usa el micrófono nativo para órdenes rápidas o envía tu red directo a tu app oficial de Gemini.',
      timestamp: Date.now(),
    },
  ]);

  const scanAbortRef = useRef<AbortController | null>(null);

  const allDevices = useMemo(() => {
    const map = new Map<string, SmartDevice>();
    for (const d of haDevices) map.set(d.id, d);
    for (const d of lanDevices) map.set(d.id, d);
    if (settings.demoMode) {
      for (const d of demoDevices) map.set(d.id, d);
    }
    return Array.from(map.values());
  }, [haDevices, lanDevices, demoDevices, settings.demoMode]);

  const activeDevicesCount = useMemo(
    () =>
      allDevices.filter(
        (d) => d.isOn && d.category !== 'sensor' && d.category !== 'network' && d.category !== 'scene'
      ).length,
    [allDevices]
  );

  const devicesRef = useRef<SmartDevice[]>(allDevices);
  devicesRef.current = allDevices;
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;

  const syncHomeAssistant = useCallback(async (url: string, token: string): Promise<SmartDevice[]> => {
    if (!url.trim() || !token.trim()) return [];
    try {
      const fetched = await fetchHomeAssistantDevices(url, token);
      setHaDevices(fetched);
      return fetched;
    } catch {
      return [];
    }
  }, []);

  const executeCommands = useCallback(
    async (commands: DeviceCommand[]): Promise<ExecutedActionLog[]> => {
      const logs: ExecutedActionLog[] = [];
      const currentSettings = settingsRef.current;

      for (const cmd of commands) {
        const target = devicesRef.current.find(
          (d) => d.id === cmd.deviceId || d.entityId === cmd.deviceId
        );
        if (!target) {
          logs.push({
            deviceId: cmd.deviceId,
            deviceName: cmd.deviceId,
            summary: `Dispositivo no encontrado (${cmd.deviceId})`,
            success: false,
          });
          continue;
        }

        try {
          if (target.protocol === 'demo') {
            const immediate = applyDemoCommand(
              devicesRef.current.filter((d) => d.protocol === 'demo'),
              { ...cmd, deviceId: target.id }
            );
            setDemoDevices((prev) => applyDemoCommand(prev, { ...cmd, deviceId: target.id }).updated);
            logs.push({
              deviceId: target.id,
              deviceName: target.name,
              summary: immediate.summary,
              success: true,
            });
          } else if (target.protocol === 'home_assistant') {
            const summary = await executeHomeAssistantCommand(
              currentSettings.haUrl,
              currentSettings.haToken,
              target,
              cmd
            );
            setHaDevices((prev) => applyDemoCommand(prev, { ...cmd, deviceId: target.id }).updated);
            setTimeout(() => {
              syncHomeAssistant(currentSettings.haUrl, currentSettings.haToken);
            }, 1200);
            logs.push({
              deviceId: target.id,
              deviceName: target.name,
              summary,
              success: true,
            });
          } else {
            const { updatedPatch, summary } = await executeDirectWifiCommand(target, cmd);
            setLanDevices((prev) => {
              const next = prev.map((d) => (d.id === target.id ? { ...d, ...updatedPatch } : d));
              saveLanDevices(next);
              return next;
            });
            logs.push({
              deviceId: target.id,
              deviceName: target.name,
              summary,
              success: true,
            });
          }
        } catch (err: any) {
          logs.push({
            deviceId: target.id,
            deviceName: target.name,
            summary: err?.message || `Fallo al controlar ${target.name}`,
            success: false,
          });
        }
      }

      return logs;
    },
    [syncHomeAssistant]
  );

  const handleStartWifiScan = useCallback(async (): Promise<number> => {
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    const currentSettings = settingsRef.current;
    const netInfo = await detectLocalNetworkInfo();
    const prefix =
      netInfo.ip && netInfo.ip !== '0.0.0.0' && !netInfo.ip.startsWith('Vista')
        ? netInfo.subnetPrefix
        : currentSettings.subnetPrefix || '192.168.1';

    setScanProgress({
      scanning: true,
      scannedCount: 0,
      totalCount: 254,
      foundCount: 0,
      localIp: netInfo.ip,
      gatewayIp: netInfo.gateway,
      subnetPrefix: prefix,
      nativeEngine: netInfo.nativeEngine,
    });

    const [haFetched, scannedLan] = await Promise.all([
      currentSettings.haUrl && currentSettings.haToken
        ? syncHomeAssistant(currentSettings.haUrl, currentSettings.haToken)
        : Promise.resolve([]),
      scanLocalWifiSubnet(
        prefix,
        (prog, batchFound) => {
          setScanProgress((prev) => ({
            ...prev,
            ...prog,
            localIp: netInfo.ip,
          }));
          if (batchFound.length > 0) {
            setLanDevices((prev) => {
              const map = new Map(prev.map((d) => [d.id, d]));
              batchFound.forEach((d) => map.set(d.id, d));
              return Array.from(map.values());
            });
          }
        },
        controller.signal
      ),
    ]);

    setLanDevices(() => {
      saveLanDevices(scannedLan);
      return scannedLan;
    });

    setScanProgress((prev) => ({
      ...prev,
      scanning: false,
      foundCount: scannedLan.length,
    }));

    return haFetched.length + scannedLan.length;
  }, [syncHomeAssistant]);

  useEffect(() => {
    (async () => {
      const [loadedSettings, savedLan, netInfo] = await Promise.all([
        loadSettings(),
        loadSavedLanDevices(),
        detectLocalNetworkInfo(),
      ]);

      const mergedSubnet =
        netInfo.ip && netInfo.ip !== '0.0.0.0' && !netInfo.ip.startsWith('Vista')
          ? netInfo.subnetPrefix
          : loadedSettings.subnetPrefix;

      const effectiveSettings = { ...loadedSettings, subnetPrefix: mergedSubnet };
      setSettings(effectiveSettings);
      setLanDevices(savedLan);
      setScanProgress((prev) => ({
        ...prev,
        localIp: netInfo.ip,
        gatewayIp: netInfo.gateway,
        subnetPrefix: mergedSubnet,
        nativeEngine: netInfo.nativeEngine,
      }));

      if (effectiveSettings.haUrl && effectiveSettings.haToken) {
        await syncHomeAssistant(effectiveSettings.haUrl, effectiveSettings.haToken);
      }

      // Auto-trigger real Wi-Fi scan on native phone launch!
      if (netInfo.nativeEngine && netInfo.isWifi) {
        setTimeout(() => {
          handleStartWifiScan();
        }, 400);
      }
    })();

    return () => {
      scanAbortRef.current?.abort();
    };
  }, [syncHomeAssistant, handleStartWifiScan]);

  // Handle casavoz:// deep links from shortcuts or routines
  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (!url) return;
      const parsed = parseCasaVozDeepLink(url);
      if (parsed.type === 'scan') {
        setActiveTab('devices');
        handleStartWifiScan();
      } else if (parsed.type === 'command' && parsed.targetQuery && parsed.action) {
        const q = parsed.targetQuery.toLowerCase();
        const matches = devicesRef.current.filter(
          (d) =>
            d.controllable &&
            (`${d.name} ${d.room}`.toLowerCase().includes(q) || q === 'all' || q === 'todo')
        );
        if (matches.length > 0) {
          executeCommands(
            matches.map((m) => ({
              deviceId: m.id,
              command: parsed.action!,
              numericValue: parsed.value,
            }))
          );
        }
      }
    };

    Linking.getInitialURL().then(handleUrl);
    const sub = Linking.addEventListener('url', (ev) => handleUrl(ev.url));
    return () => sub.remove();
  }, [executeCommands, handleStartWifiScan]);

  const handleProbeSingleIp = useCallback(
    async (
      rawInput: string
    ): Promise<{ ok: boolean; message: string; canForceAddIp?: string }> => {
      const parsed = parseManualNetworkInput(rawInput);

      if (parsed.kind === 'ssid_or_invalid') {
        return {
          ok: false,
          message: `"${parsed.raw}" parece el nombre de tu red Wi‑Fi (SSID) o un formato no válido. No necesitas escribir el nombre de tu Wi‑Fi: instala el APK en tu celular conectado a tu Wi‑Fi, o ingresa una IP numérica como 192.168.1.1.`,
        };
      }

      if (parsed.kind === 'subnet') {
        const nextSettings = { ...settingsRef.current, subnetPrefix: parsed.subnetPrefix };
        setSettings(nextSettings);
        await saveSettings(nextSettings);
        setScanProgress((prev) => ({ ...prev, subnetPrefix: parsed.subnetPrefix }));
        handleStartWifiScan();
        return {
          ok: true,
          message: `Subred actualizada a ${parsed.subnetPrefix}.0/24. Iniciando escaneo completo de las 254 IPs...`,
        };
      }

      const found = await probeHostIp(parsed.ip, 1500, parsed.port);
      if (found.length === 0) {
        if (Platform.OS === 'web') {
          return {
            ok: false,
            canForceAddIp: parsed.ip,
            message: `Estás en la Vista Previa Web en la nube: el navegador bloquea el acceso directo a tu IP local (${parsed.ip}). Descarga el APK de Android desde el botón verde arriba para escanear tu Wi‑Fi real desde tu celular.`,
          };
        }
        return {
          ok: false,
          canForceAddIp: parsed.ip,
          message: `${parsed.ip} no respondió en los puertos estándar o tiene firewall activo. Verifica que tu celular esté en la misma subred Wi‑Fi.`,
        };
      }

      setLanDevices((prev) => {
        const map = new Map(prev.map((d) => [d.id, d]));
        found.forEach((d) => map.set(d.id, d));
        const merged = Array.from(map.values());
        saveLanDevices(merged);
        return merged;
      });
      return {
        ok: true,
        message: `Detectado en Wi‑Fi: ${found.map((d) => `${d.name} (${d.manufacturer || 'LAN'})`).join(', ')}`,
      };
    },
    [handleStartWifiScan]
  );

  const handleForceAddManualDevice = useCallback(
    (ip: string, name: string, kind: 'roku' | 'shelly' | 'router') => {
      const manualDev: SmartDevice = {
        id: `manual_${kind}:${ip}`,
        name,
        room: 'Wi‑Fi Directo',
        category: kind === 'roku' ? 'tv' : kind === 'shelly' ? 'switch' : 'network',
        protocol: kind === 'roku' ? 'roku' : kind === 'shelly' ? 'shelly' : 'lan_host',
        ip,
        port: kind === 'roku' ? 8060 : 80,
        discoverySource: 'IP Manual',
        manufacturer: kind === 'roku' ? 'Roku' : kind === 'shelly' ? 'Shelly' : 'Red Local',
        online: true,
        isOn: kind !== 'shelly',
        sources: kind === 'roku' ? ['Home', 'Netflix', 'YouTube'] : undefined,
        controllable: kind === 'roku' || kind === 'shelly',
      };
      setLanDevices((prev) => {
        const map = new Map(prev.map((d) => [d.id, d]));
        map.set(manualDev.id, manualDev);
        const merged = Array.from(map.values());
        saveLanDevices(merged);
        return merged;
      });
    },
    []
  );

  const handleSendTextCommand = useCallback(
    async (text: string, isVoice = false) => {
      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text,
        isVoice,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, userMsg]);
      setAssistantBusy(true);

      try {
        const result = await runLocalAndGeminiAppTurn({
          text,
          devices: devicesRef.current,
          settings: settingsRef.current,
          onExecuteCommands: executeCommands,
          onScanNetwork: handleStartWifiScan,
        });

        const botMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: result.replyText,
          timestamp: Date.now(),
          actions: result.executedActions,
        };
        setMessages((prev) => [...prev, botMsg]);
        if (!result.openedExternalGemini) {
          speakAssistantReply(result.replyText, settingsRef.current.ttsEnabled);
        }
      } catch (err: any) {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            text: err?.message || 'Ocurrió un error al ejecutar la orden.',
            timestamp: Date.now(),
          },
        ]);
      } finally {
        setAssistantBusy(false);
      }
    },
    [executeCommands, handleStartWifiScan]
  );

  const handleSaveSettings = useCallback(
    async (next: AppSettings) => {
      setSettings(next);
      await saveSettings(next);
      setScanProgress((prev) => ({ ...prev, subnetPrefix: next.subnetPrefix }));
      if (next.haUrl && next.haToken) {
        await syncHomeAssistant(next.haUrl, next.haToken);
      }
    },
    [syncHomeAssistant]
  );

  const handleSelectHaHubIp = useCallback(
    async (ip: string) => {
      const next = { ...settingsRef.current, haUrl: `http://${ip}:8123` };
      setSettings(next);
      await saveSettings(next);
      setActiveTab('settings');
    },
    []
  );

  const handleTestHa = useCallback(
    async (url: string, token: string) => {
      const res = await testHomeAssistantConnection(url, token);
      if (res.ok) {
        const list = await syncHomeAssistant(url, token);
        return {
          ok: true,
          message: `${res.message} · ${list.length} dispositivos reales sincronizados.`,
        };
      }
      return res;
    },
    [syncHomeAssistant]
  );

  const haConfigured = Boolean(
    settings.haUrl.trim() && settings.haToken.trim() && haDevices.length > 0
  );

  return (
    <View style={styles.outerBg}>
      <SafeAreaView style={styles.mobileFrame} edges={['top', 'bottom']}>
        <StatusBar style="light" />

        {/* Top Header */}
        <View style={styles.topHeader}>
          <View style={styles.brandRow}>
            <View style={styles.logoMark}>
              <Ionicons name="wifi" size={19} color="#111315" />
            </View>
            <View>
              <Text style={styles.appTitle}>CasaVoz Wi‑Fi</Text>
              <Text style={styles.appSubtitle}>Escáner Real + Puente App Gemini</Text>
            </View>
          </View>

          <Pressable onPress={() => setActiveTab('devices')} style={styles.headerWifiPill}>
            <View style={styles.headerDot} />
            <Text style={styles.headerWifiText}>{allDevices.length} en red</Text>
          </Pressable>
        </View>

        {/* Main Screen Body */}
        <View style={styles.body}>
          {activeTab === 'devices' && (
            <DevicesTab
              devices={allDevices}
              scanProgress={scanProgress}
              haConfigured={haConfigured}
              onCommand={(cmd) => {
                executeCommands([cmd]);
              }}
              onStartScan={() => {
                handleStartWifiScan();
              }}
              onProbeSingleIp={handleProbeSingleIp}
              onForceAddManualDevice={handleForceAddManualDevice}
              onSelectHaHubIp={handleSelectHaHubIp}
            />
          )}

          {activeTab === 'assistant' && (
            <AssistantTab
              messages={messages}
              devices={allDevices}
              settings={settings}
              busy={assistantBusy}
              activeDevicesCount={activeDevicesCount}
              totalDevicesCount={allDevices.length}
              onSendText={handleSendTextCommand}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsTab
              settings={settings}
              nativeEngineAvailable={Boolean(LanScannerModule)}
              onSaveSettings={handleSaveSettings}
              onTestHomeAssistant={handleTestHa}
            />
          )}
        </View>

        {/* Bottom Tab Bar */}
        <View style={styles.tabBar}>
          <Pressable
            id="tab-devices"
            onPress={() => setActiveTab('devices')}
            style={styles.tabItem}
          >
            <Ionicons
              name={activeTab === 'devices' ? 'wifi' : 'wifi-outline'}
              size={22}
              color={activeTab === 'devices' ? Palette.amber : Palette.textMuted}
            />
            <Text style={[styles.tabLabel, activeTab === 'devices' && styles.tabLabelActive]}>
              Red Wi‑Fi
            </Text>
          </Pressable>

          <Pressable
            id="tab-assistant"
            onPress={() => setActiveTab('assistant')}
            style={styles.tabItem}
          >
            <Ionicons
              name={activeTab === 'assistant' ? 'mic' : 'mic-outline'}
              size={22}
              color={activeTab === 'assistant' ? Palette.amber : Palette.textMuted}
            />
            <Text style={[styles.tabLabel, activeTab === 'assistant' && styles.tabLabelActive]}>
              Voz + Gemini
            </Text>
          </Pressable>

          <Pressable
            id="tab-settings"
            onPress={() => setActiveTab('settings')}
            style={styles.tabItem}
          >
            <Ionicons
              name={activeTab === 'settings' ? 'options' : 'options-outline'}
              size={22}
              color={activeTab === 'settings' ? Palette.amber : Palette.textMuted}
            />
            <Text style={[styles.tabLabel, activeTab === 'settings' && styles.tabLabelActive]}>
              Vínculos
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppShell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  outerBg: {
    flex: 1,
    backgroundColor: '#08090B',
    alignItems: 'center',
  },
  mobileFrame: {
    flex: 1,
    width: '100%',
    maxWidth: Platform.OS === 'web' ? 500 : undefined,
    backgroundColor: Palette.bgPrimary,
    ...(Platform.OS === 'web'
      ? {
          borderLeftWidth: 1,
          borderRightWidth: 1,
          borderColor: Palette.borderSubtle,
        }
      : {}),
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: Palette.bgElevated,
    borderBottomWidth: 1,
    borderBottomColor: Palette.borderSubtle,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logoMark: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: Palette.amber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appTitle: {
    color: Palette.textPrimary,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  appSubtitle: {
    color: Palette.textMuted,
    fontSize: 11,
    fontWeight: '500',
  },
  headerWifiPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Palette.emeraldSoft,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 20,
  },
  headerDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: Palette.emerald,
  },
  headerWifiText: {
    color: Palette.emerald,
    fontSize: 12,
    fontWeight: '700',
  },
  body: {
    flex: 1,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: Palette.bgElevated,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
    paddingVertical: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tabLabel: {
    color: Palette.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  tabLabelActive: {
    color: Palette.amber,
  },
});
