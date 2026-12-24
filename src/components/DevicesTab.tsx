import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DeviceCommand, SmartDevice, WifiScanProgress } from '../types/devices';
import { Palette } from '../theme/colors';
import { DeviceCard } from './DeviceCard';
import { sendDevicesToOfficialGeminiApp } from '../services/geminiAppBridge';

interface DevicesTabProps {
  devices: SmartDevice[];
  scanProgress: WifiScanProgress;
  haConfigured: boolean;
  onCommand: (cmd: DeviceCommand) => void;
  onStartScan: () => void;
  onProbeSingleIp: (ip: string) => Promise<{ ok: boolean; message: string; canForceAddIp?: string }>;
  onForceAddManualDevice: (ip: string, name: string, kind: 'roku' | 'shelly' | 'router') => void;
  onSelectHaHubIp: (ip: string) => void;
}

export const DevicesTab: React.FC<DevicesTabProps> = ({
  devices,
  scanProgress,
  haConfigured,
  onCommand,
  onStartScan,
  onProbeSingleIp,
  onForceAddManualDevice,
  onSelectHaHubIp,
}) => {
  const [selectedRoom, setSelectedRoom] = useState<string>('Todos');
  const [showAddIp, setShowAddIp] = useState(false);
  const [manualIp, setManualIp] = useState(`${scanProgress.subnetPrefix}.1`);
  const [probingIp, setProbingIp] = useState(false);
  const [probeResult, setProbeResult] = useState<{
    ok: boolean;
    message: string;
    canForceAddIp?: string;
  } | null>(null);

  const isWebPreview = Platform.OS === 'web';

  const rooms = useMemo(() => {
    const set = new Set<string>(['Todos']);
    devices.forEach((d) => set.add(d.room));
    return Array.from(set);
  }, [devices]);

  const filteredDevices = useMemo(() => {
    if (selectedRoom === 'Todos') return devices;
    return devices.filter((d) => d.room === selectedRoom);
  }, [devices, selectedRoom]);

  const progressPct =
    scanProgress.totalCount > 0
      ? Math.round((scanProgress.scannedCount / scanProgress.totalCount) * 100)
      : 0;

  const handleManualProbe = async () => {
    if (!manualIp.trim()) return;
    setProbingIp(true);
    setProbeResult(null);
    try {
      const res = await onProbeSingleIp(manualIp.trim());
      setProbeResult(res);
    } finally {
      setProbingIp(false);
    }
  };

  const handleDownloadApk = () => {
    if (Platform.OS === 'web') {
      const link = document.createElement('a');
      link.href = '/CasaVoz-WiFi.apk';
      link.download = 'CasaVoz-WiFi.apk';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } else {
      Linking.openURL('/CasaVoz-WiFi.apk');
    }
  };

  return (
    <View style={styles.container}>
      {/* Cloud Web Preview Warning + Direct 1-Click Android APK Download */}
      {isWebPreview && (
        <View style={styles.webWarningCard}>
          <View style={styles.webWarningRow}>
            <Ionicons name="phone-portrait-outline" size={20} color={Palette.amber} />
            <Text style={styles.webWarningTitle}>
              Estás en la Vista Previa en la Nube (no conectada al Wi‑Fi de tu casa)
            </Text>
          </View>
          <Text style={styles.webWarningDesc}>
            Los navegadores HTTPS en la nube bloquean las conexiones a tu router local
            (192.168.x.x). Instala el APK nativo en tu celular para que escanee automáticamente tu
            Wi‑Fi real:
          </Text>
          <Pressable
            id="download-android-apk-button"
            onPress={handleDownloadApk}
            style={({ pressed }) => [styles.apkBtn, pressed && { opacity: 0.85 }]}
          >
            <Ionicons name="download-outline" size={18} color="#111315" />
            <Text style={styles.apkBtnText}>Descargar APK Android (CasaVoz-WiFi.apk)</Text>
          </Pressable>
        </View>
      )}

      {/* Real Wi-Fi Radar Header */}
      <View style={styles.radarCard}>
        <View style={styles.radarTop}>
          <View style={styles.wifiIconBox}>
            <Ionicons name="wifi" size={22} color={Palette.emerald} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.radarTitle}>Wi‑Fi {scanProgress.subnetPrefix}.0/24</Text>
            <Text style={styles.radarMeta}>
              IP: {scanProgress.localIp || 'Detectando...'} ·{' '}
              {scanProgress.nativeEngine
                ? 'Motor Nativo mDNS + SSDP + TCP'
                : 'Vista Web (Instala APK en tu cel)'}
            </Text>
          </View>
          <View style={styles.countBox}>
            <Text style={styles.countNumber}>{devices.length}</Text>
            <Text style={styles.countLabel}>En Red</Text>
          </View>
        </View>

        {scanProgress.scanning && (
          <View style={styles.progressWrap}>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
            </View>
            <Text style={styles.progressCaption}>
              Barrido Wi‑Fi: {scanProgress.scannedCount}/{scanProgress.totalCount} IPs · Detectados:{' '}
              {scanProgress.foundCount}
            </Text>
          </View>
        )}

        <View style={styles.actionButtonsRow}>
          <Pressable
            id="scan-wifi-button"
            disabled={scanProgress.scanning}
            onPress={onStartScan}
            style={({ pressed }) => [
              styles.scanBtn,
              scanProgress.scanning && { opacity: 0.65 },
              pressed && { opacity: 0.85 },
            ]}
          >
            {scanProgress.scanning ? (
              <ActivityIndicator size="small" color="#111315" />
            ) : (
              <Ionicons name="scan-outline" size={17} color="#111315" />
            )}
            <Text style={styles.scanBtnText}>
              {scanProgress.scanning ? 'Escaneando tu Wi‑Fi...' : 'Escanear Wi‑Fi Real del Cel'}
            </Text>
          </Pressable>

          <Pressable
            id="add-manual-ip-button"
            onPress={() => {
              setManualIp(`${scanProgress.subnetPrefix}.1`);
              setProbeResult(null);
              setShowAddIp(true);
            }}
            style={styles.addIpBtn}
          >
            <Ionicons name="add" size={18} color={Palette.textPrimary} />
            <Text style={styles.addIpText}>IP</Text>
          </Pressable>

          {devices.length > 0 && (
            <Pressable
              onPress={() => sendDevicesToOfficialGeminiApp(devices)}
              style={styles.geminiShareIconBtn}
            >
              <Ionicons name="sparkles" size={16} color={Palette.sky} />
            </Pressable>
          )}
        </View>
      </View>

      {/* Room Filter Chips */}
      {devices.length > 0 && (
        <View style={styles.filterBar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterScroll}
          >
            {rooms.map((room) => {
              const active = selectedRoom === room;
              return (
                <Pressable
                  key={room}
                  onPress={() => setSelectedRoom(room)}
                  style={[styles.roomChip, active && styles.roomChipActive]}
                >
                  <Text style={[styles.roomChipText, active && styles.roomChipTextActive]}>
                    {room}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      {/* Devices List */}
      <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
        {filteredDevices.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="radio-outline" size={40} color={Palette.amber} />
            <Text style={styles.emptyTitle}>Esperando escaneo en tu celular</Text>
            <Text style={styles.emptySub}>
              No necesitas escribir el nombre ni la contraseña de tu Wi‑Fi: al abrir la app
              instalada en tu celular conectado a casa, lee automáticamente la red Wi‑Fi activa y
              descubre todos tus equipos reales ({haConfigured ? 'y tu Home Assistant' : 'Tuya, Tapo, Shelly, Smart TVs, Chromecast, Roku, PCs y Home Assistant'}).
            </Text>
          </View>
        ) : (
          filteredDevices.map((dev) => (
            <DeviceCard
              key={dev.id}
              device={dev}
              onCommand={onCommand}
              onUseHaHubIp={onSelectHaHubIp}
            />
          ))
        )}
      </ScrollView>

      {/* Manual IP / Subnet Probe Modal */}
      <Modal visible={showAddIp} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Probar IP o Subred Wi‑Fi</Text>
            <Text style={styles.modalDesc}>
              Ingresa una IP (ej. <Text style={styles.mono}>192.168.1.1</Text> o{' '}
              <Text style={styles.mono}>192.168.1.50:8123</Text>) o una subred completa (ej.{' '}
              <Text style={styles.mono}>192.168.0</Text>). No ingreses el nombre del Wi‑Fi.
            </Text>
            <TextInput
              style={styles.modalInput}
              value={manualIp}
              onChangeText={setManualIp}
              placeholder="Ej: 192.168.1.1 o 192.168.0"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {probeResult ? (
              <View
                style={[
                  styles.feedbackBox,
                  { backgroundColor: probeResult.ok ? Palette.emeraldSoft : Palette.coralSoft },
                ]}
              >
                <Text
                  style={[
                    styles.probeFeedback,
                    { color: probeResult.ok ? Palette.emerald : Palette.coral },
                  ]}
                >
                  {probeResult.message}
                </Text>

                {probeResult.canForceAddIp && (
                  <View style={styles.forceAddGroup}>
                    <Text style={styles.forceAddLabel}>
                      ¿Quieres registrar {probeResult.canForceAddIp} manualmente?
                    </Text>
                    <View style={styles.forceAddRow}>
                      <Pressable
                        onPress={() => {
                          onForceAddManualDevice(probeResult.canForceAddIp!, `Roku TV (${probeResult.canForceAddIp})`, 'roku');
                          setShowAddIp(false);
                        }}
                        style={styles.forcePill}
                      >
                        <Text style={styles.forcePillText}>+ Roku TV</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          onForceAddManualDevice(probeResult.canForceAddIp!, `Shelly (${probeResult.canForceAddIp})`, 'shelly');
                          setShowAddIp(false);
                        }}
                        style={styles.forcePill}
                      >
                        <Text style={styles.forcePillText}>+ Shelly</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          onForceAddManualDevice(probeResult.canForceAddIp!, `Equipo Wi‑Fi (${probeResult.canForceAddIp})`, 'router');
                          setShowAddIp(false);
                        }}
                        style={styles.forcePill}
                      >
                        <Text style={styles.forcePillText}>+ Equipo LAN</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>
            ) : null}

            <View style={styles.modalBtns}>
              <Pressable onPress={() => setShowAddIp(false)} style={styles.modalCancelBtn}>
                <Text style={styles.modalCancelText}>Cerrar</Text>
              </Pressable>
              <Pressable
                disabled={probingIp}
                onPress={handleManualProbe}
                style={styles.modalConfirmBtn}
              >
                {probingIp ? (
                  <ActivityIndicator size="small" color="#111315" />
                ) : (
                  <Text style={styles.modalConfirmText}>Probar</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Palette.bgPrimary,
  },
  webWarningCard: {
    marginHorizontal: 14,
    marginTop: 12,
    padding: 13,
    backgroundColor: Palette.bgCard,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Palette.amber,
    gap: 7,
  },
  webWarningRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  webWarningTitle: {
    color: Palette.amber,
    fontSize: 12,
    fontWeight: '800',
    flex: 1,
  },
  webWarningDesc: {
    color: Palette.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  apkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.emerald,
    paddingVertical: 10,
    borderRadius: 10,
    gap: 7,
    marginTop: 2,
  },
  apkBtnText: {
    color: '#111315',
    fontSize: 13,
    fontWeight: '800',
  },
  radarCard: {
    margin: 14,
    marginBottom: 10,
    padding: 14,
    backgroundColor: Palette.bgElevated,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  radarTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  wifiIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: Palette.emeraldSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radarTitle: {
    color: Palette.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  radarMeta: {
    color: Palette.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  countBox: {
    alignItems: 'center',
    backgroundColor: Palette.bgInput,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
  },
  countNumber: {
    color: Palette.emerald,
    fontSize: 17,
    fontWeight: '800',
  },
  countLabel: {
    color: Palette.textMuted,
    fontSize: 10,
    fontWeight: '600',
  },
  progressWrap: {
    marginTop: 12,
  },
  progressTrack: {
    height: 6,
    backgroundColor: Palette.bgInput,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: Palette.emerald,
  },
  progressCaption: {
    color: Palette.textSecondary,
    fontSize: 11,
    marginTop: 5,
  },
  actionButtonsRow: {
    flexDirection: 'row',
    marginTop: 12,
    gap: 8,
  },
  scanBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.amber,
    paddingVertical: 10,
    borderRadius: 11,
    gap: 7,
  },
  scanBtnText: {
    color: '#111315',
    fontSize: 13,
    fontWeight: '700',
  },
  addIpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.bgCard,
    paddingHorizontal: 13,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    gap: 4,
  },
  addIpText: {
    color: Palette.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  geminiShareIconBtn: {
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.skySoft,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: Palette.sky,
  },
  filterBar: {
    paddingBottom: 8,
  },
  filterScroll: {
    paddingHorizontal: 14,
    gap: 7,
  },
  roomChip: {
    backgroundColor: Palette.bgCard,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  roomChipActive: {
    backgroundColor: Palette.amberSoft,
    borderColor: Palette.amber,
  },
  roomChipText: {
    color: Palette.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  roomChipTextActive: {
    color: Palette.amber,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 14,
    paddingBottom: 24,
  },
  emptyBox: {
    alignItems: 'center',
    padding: 24,
    marginTop: 12,
    backgroundColor: Palette.bgElevated,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  emptyTitle: {
    color: Palette.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 10,
  },
  emptySub: {
    color: Palette.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 7,
    lineHeight: 19,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: Palette.bgElevated,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  modalTitle: {
    color: Palette.textPrimary,
    fontSize: 17,
    fontWeight: '700',
  },
  modalDesc: {
    color: Palette.textSecondary,
    fontSize: 12,
    marginTop: 6,
    lineHeight: 18,
  },
  mono: {
    fontFamily: 'monospace',
    color: Palette.textPrimary,
  },
  modalInput: {
    marginTop: 12,
    backgroundColor: Palette.bgInput,
    color: Palette.textPrimary,
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    fontFamily: 'monospace',
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  feedbackBox: {
    marginTop: 12,
    padding: 11,
    borderRadius: 11,
  },
  probeFeedback: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  forceAddGroup: {
    marginTop: 10,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  forceAddLabel: {
    color: Palette.textPrimary,
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 7,
  },
  forceAddRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  forcePill: {
    backgroundColor: Palette.bgCard,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  forcePillText: {
    color: Palette.textPrimary,
    fontSize: 11,
    fontWeight: '700',
  },
  modalBtns: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 16,
    gap: 10,
  },
  modalCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  modalCancelText: {
    color: Palette.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  modalConfirmBtn: {
    backgroundColor: Palette.amber,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    minWidth: 100,
    alignItems: 'center',
  },
  modalConfirmText: {
    color: '#111315',
    fontSize: 14,
    fontWeight: '700',
  },
});
