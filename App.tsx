import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import LanScannerModule from './modules/lan-scanner';
import {
  AccountBrandType,
  AppSettings,
  ChatMessage,
  DeviceCategory,
  DeviceCommand,
  DeviceProtocol,
  ExecutedActionLog,
  SmartDevice,
  TuyaCloudRegion,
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
  mergeScannedWithSavedDevices,
  parseManualNetworkInput,
  probeHostIp,
  scanLocalWifiSubnet,
} from './src/services/wifiScanner';
import {
  fetchTuyaCloudKeys,
  ImportedMideaDevice,
  ImportedSmartLifeDevice,
  ImportedXiaomiDevice,
  mergeMideaDevicesIntoList,
  mergeSmartLifeDevicesIntoList,
  mergeXiaomiDevicesIntoList,
  syncSmartLifeAccountDevices,
} from './src/services/directControlDrivers';
import { runLocalAndGeminiAppTurn } from './src/services/geminiAssistant';
import { parseCasaVozDeepLink } from './src/services/geminiAppBridge';
import { speakAssistantReply } from './src/services/audioUtils';
import { AssistantTab } from './src/components/AssistantTab';
import { BrandAccountModal } from './src/components/BrandAccountModal';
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
  const [brandModalBrand, setBrandModalBrand] = useState<AccountBrandType | null>(null);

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
      text: '¡Hola! Tus TVs, aires y luces Wi‑Fi abiertas funcionan directo al escanear tu red. Si tenés equipos Smart Life, Tapo o Xiaomi, vinculá tu cuenta una sola vez como en Alexa.',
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

  const smartLifeDeviceCount = useMemo(
    () => lanDevices.filter((d) => d.protocol === 'tuya_lan' && Boolean(d.tuyaDeviceId)).length,
    [lanDevices]
  );

  const activeDevicesCount = useMemo(
    () =>
      allDevices.filter(
        (d) =>
          d.controllable &&
          d.isOn &&
          d.category !== 'sensor' &&
          d.category !== 'network' &&
          d.category !== 'scene'
      ).length,
    [allDevices]
  );

  const devicesRef = useRef<SmartDevice[]>(allDevices);
  devicesRef.current = allDevices;
  const lanDevicesRef = useRef<SmartDevice[]>(lanDevices);
  lanDevicesRef.current = lanDevices;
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
      let currentSettings = settingsRef.current;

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
            const { updatedPatch, summary, extraDevices, updatedSharingSession } =
              await executeDirectWifiCommand(target, cmd, currentSettings);
            if (updatedSharingSession && updatedSharingSession !== currentSettings.tuyaSharingSession) {
              currentSettings = { ...currentSettings, tuyaSharingSession: updatedSharingSession };
              setSettings(currentSettings);
              saveSettings(currentSettings);
            }
            setLanDevices((prev) => {
              const map = new Map(prev.map((d) => [d.id, d]));
              const cur = map.get(target.id);
              if (cur) {
                map.set(target.id, { ...cur, ...updatedPatch });
              }
              if (extraDevices && extraDevices.length > 0) {
                for (const ext of extraDevices) {
                  map.set(ext.id, ext);
                }
              }
              const next = Array.from(map.values());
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
          const needsKeyModal = Boolean(err?.needsKeyModal);
          const needsAccountBrand: AccountBrandType | undefined = err?.needsAccountBrand;
          if (needsKeyModal) {
            setLanDevices((prev) => {
              const next = prev.map((d) =>
                d.id === target.id ? { ...d, needsPairing: true } : d
              );
              saveLanDevices(next);
              return next;
            });
          }
          logs.push({
            deviceId: target.id,
            deviceName: target.name,
            summary: err?.message || `Fallo al controlar ${target.name}`,
            success: false,
            needsKeyModal,
            needsAccountBrand,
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
            setLanDevices((prev) => mergeScannedWithSavedDevices(prev, [...prev, ...batchFound]));
          }
        },
        controller.signal
      ),
    ]);

    let finalMergedCount = scannedLan.length;
    setLanDevices((prev) => {
      const merged = mergeScannedWithSavedDevices(prev, scannedLan);
      finalMergedCount = merged.length;
      saveLanDevices(merged);
      return merged;
    });

    setScanProgress((prev) => ({
      ...prev,
      scanning: false,
      foundCount: finalMergedCount,
    }));

    return haFetched.length + finalMergedCount;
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

      if (netInfo.nativeEngine && effectiveSettings.tuyaSharingSession) {
        syncSmartLifeAccountDevices(effectiveSettings.tuyaSharingSession)
          .then((res) => {
            if (res.ok && res.devices.length > 0) {
              if (res.sessionJson !== effectiveSettings.tuyaSharingSession) {
                const updatedSet = { ...settingsRef.current, tuyaSharingSession: res.sessionJson };
                setSettings(updatedSet);
                saveSettings(updatedSet);
              }
              setLanDevices((prev) => {
                const merged = mergeSmartLifeDevicesIntoList(prev, res.devices);
                saveLanDevices(merged);
                return merged;
              });
            }
          })
          .catch(() => {});
      }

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
          message: `"${parsed.raw}" parece el nombre del Wi‑Fi (SSID) o un texto no válido. Ingresa una IP numérica como 192.168.1.45 o una subred como 192.168.0.`,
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
          message: `Subred actualizada a ${parsed.subnetPrefix}.0/24. Buscando dispositivos...`,
        };
      }

      const found = await probeHostIp(parsed.ip, 1500, parsed.port);
      if (found.length === 0) {
        if (Platform.OS === 'web') {
          return {
            ok: false,
            canForceAddIp: parsed.ip,
            message: `La Vista Previa Web en la nube no puede alcanzar tu IP local (${parsed.ip}). Puedes registrarla abajo o instalar el APK en tu celular.`,
          };
        }
        return {
          ok: false,
          canForceAddIp: parsed.ip,
          message: `${parsed.ip} no respondió al sondeo automático. Si el equipo está apagado, regístralo eligiendo su marca abajo:`,
        };
      }

      setLanDevices((prev) => {
        const merged = mergeScannedWithSavedDevices(prev, [...prev, ...found]);
        saveLanDevices(merged);
        return merged;
      });
      return {
        ok: true,
        message: `Detectado: ${found.map((d) => `${d.name} (${d.manufacturer || 'Wi‑Fi'})`).join(', ')}`,
      };
    },
    [handleStartWifiScan]
  );

  const handleForceAddManualDevice = useCallback(
    (ip: string, name: string, protocol: DeviceProtocol) => {
      const categoryByProto: Partial<Record<DeviceProtocol, DeviceCategory>> = {
        gree_ac: 'climate',
        midea_ac: 'climate',
        broadlink: 'climate',
        wiz_lan: 'light',
        yeelight: 'light',
        miio_lan: 'light',
        tuya_lan: 'light',
        tapo_lan: 'light',
        govee_lan: 'light',
        lifx_lan: 'light',
        samsung_tv: 'tv',
        lg_webos: 'tv',
        roku: 'tv',
        sony_bravia: 'tv',
        chromecast: 'tv',
        upnp_tv: 'tv',
        upnp_speaker: 'speaker',
        wled: 'light',
        hue_bridge: 'light',
      };
      const category = categoryByProto[protocol] || 'switch';

      const manualDev: SmartDevice = {
        id: `manual_${protocol}:${ip}`,
        name,
        room:
          category === 'climate'
            ? 'Clima'
            : category === 'tv' || category === 'speaker'
            ? 'TV y Audio'
            : 'Luces y Enchufes',
        category,
        protocol,
        ip,
        discoverySource: 'IP Manual',
        manufacturer: protocol.replace('_', ' ').toUpperCase(),
        online: true,
        isOn: false,
        needsPairing: false,
        userCustomized: true,
        temperature: category === 'climate' ? 23 : undefined,
        hvacMode: category === 'climate' ? 'cool' : undefined,
        sources:
          category === 'tv'
            ? ['YouTube', 'Netflix', 'Disney+', 'Prime', 'Spotify']
            : undefined,
        controllable: protocol !== 'lan_host',
      };
      setLanDevices((prev) => {
        const filtered = prev.filter((d) => d.ip !== ip || d.protocol === 'hue');
        const merged = [...filtered, manualDev];
        saveLanDevices(merged);
        return merged;
      });
    },
    []
  );

  const handleUpdateDevice = useCallback((updated: SmartDevice) => {
    if (updated.protocol === 'demo') {
      setDemoDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      return;
    }
    if (updated.protocol === 'home_assistant') {
      setHaDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      return;
    }
    setLanDevices((prev) => {
      const next = prev.map((d) => (d.id === updated.id ? updated : d));
      saveLanDevices(next);
      return next;
    });
  }, []);

  const handleDeleteDevice = useCallback((deviceId: string) => {
    setLanDevices((prev) => {
      const next = prev.filter((d) => d.id !== deviceId);
      saveLanDevices(next);
      return next;
    });
  }, []);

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

        const missingBrand = result.executedActions?.find((a) => a.needsAccountBrand)?.needsAccountBrand;
        if (missingBrand) {
          setBrandModalBrand(missingBrand);
        }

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

  // Consumer Account Linking Callbacks
  const handleSmartLifeLinked = useCallback(
    async (payload: {
      userCode: string;
      sessionJson: string;
      accountName: string;
      devices: ImportedSmartLifeDevice[];
    }) => {
      const nextSettings: AppSettings = {
        ...settingsRef.current,
        tuyaUserCode: payload.userCode,
        tuyaSharingSession: payload.sessionJson,
        tuyaAccountName: payload.accountName,
      };
      setSettings(nextSettings);
      await saveSettings(nextSettings);

      setLanDevices((prev) => {
        const merged = mergeSmartLifeDevicesIntoList(prev, payload.devices);
        saveLanDevices(merged);
        return merged;
      });
    },
    []
  );

  const handleTapoLinked = useCallback(async (email: string, password: string) => {
    const next: AppSettings = {
      ...settingsRef.current,
      tapoEmail: email,
      tapoPassword: password,
    };
    setSettings(next);
    await saveSettings(next);
    setLanDevices((prev) => {
      const updated = prev.map((d) =>
        d.protocol === 'tapo_lan' ? { ...d, needsPairing: false } : d
      );
      saveLanDevices(updated);
      return updated;
    });
  }, []);

  const handleXiaomiLinked = useCallback(
    async (payload: {
      email: string;
      password: string;
      devices: ImportedXiaomiDevice[];
    }) => {
      const nextSettings: AppSettings = {
        ...settingsRef.current,
        xiaomiEmail: payload.email,
        xiaomiPassword: payload.password,
        xiaomiLinkedCount: payload.devices.length,
      };
      setSettings(nextSettings);
      await saveSettings(nextSettings);

      setLanDevices((prev) => {
        const merged = mergeXiaomiDevicesIntoList(prev, payload.devices);
        saveLanDevices(merged);
        return merged;
      });
    },
    []
  );

  const handleMideaLinked = useCallback(
    async (payload: {
      email: string;
      password: string;
      devices: ImportedMideaDevice[];
    }) => {
      const nextSettings: AppSettings = {
        ...settingsRef.current,
        mideaEmail: payload.email,
        mideaPassword: payload.password,
      };
      setSettings(nextSettings);
      await saveSettings(nextSettings);

      setLanDevices((prev) => {
        const merged = mergeMideaDevicesIntoList(prev, payload.devices);
        saveLanDevices(merged);
        return merged;
      });
    },
    []
  );

  const handleSyncTuyaKeys = useCallback(
    async (accessId: string, accessSecret: string, region: TuyaCloudRegion) => {
      const res = await fetchTuyaCloudKeys(accessId, accessSecret, region);
      if (!res.ok || res.devices.length === 0) {
        return {
          ok: res.ok,
          message:
            res.devices.length === 0 && res.ok
              ? 'Autenticado en Tuya IoT, pero no se encontraron dispositivos vinculados.'
              : res.message,
        };
      }

      setLanDevices((prev) => {
        const merged = mergeSmartLifeDevicesIntoList(prev, res.devices);
        saveLanDevices(merged);
        return merged;
      });

      return {
        ok: true,
        message: `Se sincronizaron ${res.devices.length} equipos de tu cuenta Tuya.`,
      };
    },
    []
  );

  const handleSelectHaHubIp = useCallback(async (ip: string) => {
    const next = { ...settingsRef.current, haUrl: `http://${ip}:8123` };
    setSettings(next);
    await saveSettings(next);
    setActiveTab('settings');
  }, []);

  const handleTestHa = useCallback(
    async (url: string, token: string) => {
      const res = await testHomeAssistantConnection(url, token);
      if (res.ok) {
        const list = await syncHomeAssistant(url, token);
        return {
          ok: true,
          message: `${res.message} · ${list.length} dispositivos sincronizados.`,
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
              <Text style={styles.appSubtitle}>Control Automático de tu Casa + Voz</Text>
            </View>
          </View>

          <Pressable onPress={() => setActiveTab('devices')} style={styles.headerWifiPill}>
            <View style={styles.headerDot} />
            <Text style={styles.headerWifiText}>{allDevices.length} equipos</Text>
          </Pressable>
        </View>

        {/* Main Screen Body */}
        <View style={styles.body}>
          {activeTab === 'devices' && (
            <DevicesTab
              devices={allDevices}
              settings={settings}
              scanProgress={scanProgress}
              haConfigured={haConfigured}
              onCommand={(cmd) => executeCommands([cmd])}
              onStartScan={() => {
                handleStartWifiScan();
              }}
              onProbeSingleIp={handleProbeSingleIp}
              onForceAddManualDevice={handleForceAddManualDevice}
              onUpdateDevice={handleUpdateDevice}
              onOpenBrandAccount={(brand) => setBrandModalBrand(brand)}
              onDeleteDevice={handleDeleteDevice}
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
              smartLifeDeviceCount={smartLifeDeviceCount}
              onOpenBrandAccount={(brand) => setBrandModalBrand(brand)}
              onSaveSettings={handleSaveSettings}
              onSyncTuyaKeys={handleSyncTuyaKeys}
              onTestHomeAssistant={handleTestHa}
            />
          )}
        </View>

        {/* Consumer 1-Time Brand Account Linking Modal (like Alexa) */}
        <BrandAccountModal
          visible={Boolean(brandModalBrand)}
          initialBrand={brandModalBrand || 'smartlife'}
          settings={settings}
          onClose={() => setBrandModalBrand(null)}
          onSmartLifeLinked={handleSmartLifeLinked}
          onTapoLinked={handleTapoLinked}
          onXiaomiLinked={handleXiaomiLinked}
          onMideaLinked={handleMideaLinked}
        />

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
              Voz
            </Text>
          </Pressable>

          <Pressable
            id="tab-settings"
            onPress={() => setActiveTab('settings')}
            style={styles.tabItem}
          >
            <Ionicons
              name={activeTab === 'settings' ? 'person-circle' : 'person-circle-outline'}
              size={22}
              color={activeTab === 'settings' ? Palette.amber : Palette.textMuted}
            />
            <Text style={[styles.tabLabel, activeTab === 'settings' && styles.tabLabelActive]}>
              Cuentas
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
