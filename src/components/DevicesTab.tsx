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
import {
  AccountBrandType,
  AppSettings,
  DeviceCommand,
  DeviceProtocol,
  ExecutedActionLog,
  SmartDevice,
  WifiScanProgress,
} from '../types/devices';
import { Palette } from '../theme/colors';
import { DeviceCard } from './DeviceCard';
import { DeviceConfigModal } from './DeviceConfigModal';

interface DevicesTabProps {
  devices: SmartDevice[];
  settings: AppSettings;
  scanProgress: WifiScanProgress;
  haConfigured: boolean;
  onCommand: (cmd: DeviceCommand) => Promise<ExecutedActionLog[]>;
  onStartScan: () => void;
  onProbeSingleIp: (ip: string) => Promise<{ ok: boolean; message: string; canForceAddIp?: string }>;
  onForceAddManualDevice: (ip: string, name: string, protocol: DeviceProtocol) => void;
  onUpdateDevice: (updated: SmartDevice) => void;
  onOpenBrandAccount: (brand: AccountBrandType) => void;
  onDeleteDevice: (deviceId: string) => void;
  onSelectHaHubIp: (ip: string) => void;
}

const MANUAL_FORCE_OPTIONS: Array<{ label: string; protocol: DeviceProtocol; prefix: string }> = [
  { label: '+ Aire Panavox/Gree', protocol: 'gree_ac', prefix: 'Aire Acondicionado' },
  { label: '+ Aire Midea', protocol: 'midea_ac', prefix: 'Aire Acondicionado' },
  { label: '+ Foco WiZ', protocol: 'wiz_lan', prefix: 'Luz WiZ' },
  { label: '+ Smart Life/Tuya', protocol: 'tuya_lan', prefix: 'Luz Smart Life' },
  { label: '+ TP-Link Tapo', protocol: 'tapo_lan', prefix: 'Luz Tapo' },
  { label: '+ TP-Link Kasa', protocol: 'kasa_lan', prefix: 'Enchufe Kasa' },
  { label: '+ Xiaomi / Yeelight', protocol: 'yeelight', prefix: 'Luz Yeelight' },
  { label: '+ TV Samsung', protocol: 'samsung_tv', prefix: 'Samsung TV' },
  { label: '+ TV LG WebOS', protocol: 'lg_webos', prefix: 'LG TV' },
  { label: '+ TV Panavox/Cast', protocol: 'chromecast', prefix: 'Smart TV' },
  { label: '+ Roku TV', protocol: 'roku', prefix: 'Roku TV' },
  { label: '+ TV Sony Bravia', protocol: 'sony_bravia', prefix: 'Sony TV' },
  { label: '+ Shelly', protocol: 'shelly', prefix: 'Shelly' },
];

export const DevicesTab: React.FC<DevicesTabProps> = ({
  devices,
  settings,
  scanProgress,
  haConfigured,
  onCommand,
  onStartScan,
  onProbeSingleIp,
  onForceAddManualDevice,
  onUpdateDevice,
  onOpenBrandAccount,
  onDeleteDevice,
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

  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [editingDevice, setEditingDevice] = useState<SmartDevice | null>(null);

  const isWebPreview = Platform.OS === 'web';

  const rooms = useMemo(() => {
    const set = new Set<string>(['Todos']);
    devices.forEach((d) => set.add(d.room));
    return Array.from(set);
  }, [devices]);

  const controllableCount = useMemo(
    () => devices.filter((d) => d.controllable).length,
    [devices]
  );

  const filteredDevices = useMemo(() => {
    if (selectedRoom === 'Todos') return devices;
    return devices.filter((d) => d.room === selectedRoom);
  }, [devices, selectedRoom]);

  const progressPct =
    scanProgress.totalCount > 0
      ? Math.round((scanProgress.scannedCount / scanProgress.totalCount) * 100)
      : 0;

  const handleCardCommand = async (cmd: DeviceCommand) => {
    setBusyDeviceId(cmd.deviceId);
    try {
      const logs = await onCommand(cmd);
      if (logs.length > 0) {
        const first = logs[0];
        setActionFeedback({
          ok: first.success,
          text: first.summary,
        });
        if (first.needsAccountBrand) {
          onOpenBrandAccount(first.needsAccountBrand);
        } else if (first.needsKeyModal) {
          const targetDev = devices.find((d) => d.id === cmd.deviceId);
          if (targetDev) {
            setEditingDevice(targetDev);
          }
        }
      }
    } finally {
      setBusyDeviceId(null);
    }
  };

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
      Linking.openURL('https://github.com/BraianTuck/casavoz-wifi/raw/main/release/CasaVoz-WiFi.apk');
    }
  };

  const smartLifeOk = Boolean(settings.tuyaSharingSession);
  const tapoOk = Boolean(settings.tapoEmail && settings.tapoPassword);
  const xiaomiOk = settings.xiaomiLinkedCount > 0;

  return (
    <View style={styles.container}>
      {/* Cloud Web Preview Warning + Direct 1-Click Android APK Download */}
      {isWebPreview && (
        <View style={styles.webWarningCard}>
          <View style={styles.webWarningRow}>
            <Ionicons name="phone-portrait-outline" size={20} color={Palette.amber} />
            <Text style={styles.webWarningTitle}>
              Vista Previa en la Nube (descarga el APK v1.5 para controlar tu Wi‑Fi real)
            </Text>
          </View>
          <Text style={styles.webWarningDesc}>
            Para detectar y prender/apagar tus TVs, aires, luces y enchufes apenas abres la app,
            instala el APK en tu celular conectado al Wi‑Fi de tu casa:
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
            <Text style={styles.radarTitle}>Mi Casa Wi‑Fi ({scanProgress.subnetPrefix}.0/24)</Text>
            <Text style={styles.radarMeta}>
              IP: {scanProgress.localIp || 'Detectando...'} · {controllableCount} listos para
              controlar
            </Text>
          </View>
          <View style={styles.countBox}>
            <Text style={styles.countNumber}>{devices.length}</Text>
            <Text style={styles.countLabel}>Equipos</Text>
          </View>
        </View>

        {scanProgress.scanning && (
          <View style={styles.progressWrap}>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
            </View>
            <Text style={styles.progressCaption}>
              Buscando en tu Wi‑Fi: {scanProgress.scannedCount}/{scanProgress.totalCount} ·
              Encontrados: {scanProgress.foundCount}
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
              {scanProgress.scanning ? 'Buscando equipos Wi‑Fi...' : 'Buscar Mis Equipos Wi‑Fi'}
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
        </View>

        {/* Quick 1-Tap Brand Account Linking Strip (like Alexa) */}
        <View style={styles.brandQuickRow}>
          <Pressable
            onPress={() => onOpenBrandAccount('smartlife')}
            style={[styles.brandQuickChip, smartLifeOk && styles.brandQuickChipOk]}
          >
            <Ionicons
              name={smartLifeOk ? 'checkmark-circle' : 'add-circle-outline'}
              size={14}
              color={smartLifeOk ? Palette.emerald : Palette.amber}
            />
            <Text style={[styles.brandQuickText, smartLifeOk && { color: Palette.emerald }]}>
              Smart Life
            </Text>
          </Pressable>

          <Pressable
            onPress={() => onOpenBrandAccount('tapo')}
            style={[styles.brandQuickChip, tapoOk && styles.brandQuickChipOk]}
          >
            <Ionicons
              name={tapoOk ? 'checkmark-circle' : 'add-circle-outline'}
              size={14}
              color={tapoOk ? Palette.emerald : Palette.amber}
            />
            <Text style={[styles.brandQuickText, tapoOk && { color: Palette.emerald }]}>
              Tapo
            </Text>
          </Pressable>

          <Pressable
            onPress={() => onOpenBrandAccount('xiaomi')}
            style={[styles.brandQuickChip, xiaomiOk && styles.brandQuickChipOk]}
          >
            <Ionicons
              name={xiaomiOk ? 'checkmark-circle' : 'add-circle-outline'}
              size={14}
              color={xiaomiOk ? Palette.emerald : Palette.amber}
            />
            <Text style={[styles.brandQuickText, xiaomiOk && { color: Palette.emerald }]}>
              Xiaomi
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Live Command Result / Pairing Feedback Banner */}
      {actionFeedback && (
        <View
          style={[
            styles.feedbackBanner,
            {
              backgroundColor: actionFeedback.ok ? Palette.emeraldSoft : Palette.amberSoft,
              borderColor: actionFeedback.ok ? Palette.emerald : Palette.amber,
            },
          ]}
        >
          <Ionicons
            name={actionFeedback.ok ? 'checkmark-circle' : 'information-circle'}
            size={18}
            color={actionFeedback.ok ? Palette.emerald : Palette.amber}
          />
          <Text
            style={[
              styles.feedbackBannerText,
              { color: actionFeedback.ok ? Palette.emerald : Palette.textPrimary },
            ]}
          >
            {actionFeedback.text}
          </Text>
          <Pressable onPress={() => setActionFeedback(null)} hitSlop={10}>
            <Ionicons name="close" size={17} color={Palette.textSecondary} />
          </Pressable>
        </View>
      )}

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
            <Ionicons name="power-outline" size={40} color={Palette.amber} />
            <Text style={styles.emptyTitle}>Tus equipos Wi‑Fi listos para Prender y Apagar</Text>
            <Text style={styles.emptySub}>
              Toca &ldquo;Buscar Mis Equipos Wi‑Fi&rdquo; arriba: tus TVs, aires Panavox/Gree o
              Midea y luces WiZ, Kasa, Yeelight o Shelly aparecerán listos para usar. Si usas Smart
              Life, Tapo o Xiaomi, toca su botón arriba una sola vez como en Alexa
              {haConfigured ? ' (Home Assistant conectado).' : '.'}
            </Text>
          </View>
        ) : (
          filteredDevices.map((dev) => (
            <DeviceCard
              key={dev.id}
              device={dev}
              settings={settings}
              busy={busyDeviceId === dev.id}
              onCommand={handleCardCommand}
              onEditDevice={(d) => setEditingDevice(d)}
              onOpenBrandAccount={onOpenBrandAccount}
              onUseHaHubIp={onSelectHaHubIp}
            />
          ))
        )}
      </ScrollView>

      {/* Simplified Device Edit & Brand Selector Modal */}
      <DeviceConfigModal
        device={editingDevice}
        settings={settings}
        visible={Boolean(editingDevice)}
        onClose={() => setEditingDevice(null)}
        onSave={onUpdateDevice}
        onOpenBrandAccount={onOpenBrandAccount}
        onPairDevice={(d) => {
          onUpdateDevice(d);
          handleCardCommand({ deviceId: d.id, command: 'pair' });
        }}
        onDelete={onDeleteDevice}
      />

      {/* Manual IP / Subnet Probe Modal */}
      <Modal visible={showAddIp} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Agregar Dispositivo por IP</Text>
            <Text style={styles.modalDesc}>
              Ingresa la IP local del equipo (ej. <Text style={styles.mono}>192.168.1.45</Text>) o
              tu subred (<Text style={styles.mono}>192.168.0</Text>).
            </Text>
            <TextInput
              style={styles.modalInput}
              value={manualIp}
              onChangeText={setManualIp}
              placeholder="Ej: 192.168.1.45"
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
                      Registrar {probeResult.canForceAddIp} directamente como:
                    </Text>
                    <View style={styles.forceAddRow}>
                      {MANUAL_FORCE_OPTIONS.map((opt) => (
                        <Pressable
                          key={opt.protocol}
                          onPress={() => {
                            onForceAddManualDevice(
                              probeResult.canForceAddIp!,
                              `${opt.prefix} (${probeResult.canForceAddIp})`,
                              opt.protocol
                            );
                            setShowAddIp(false);
                          }}
                          style={styles.forcePill}
                        >
                          <Text style={styles.forcePillText}>{opt.label}</Text>
                        </Pressable>
                      ))}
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
                  <Text style={styles.modalConfirmText}>Detectar</Text>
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
    marginBottom: 8,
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
  brandQuickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 10,
  },
  brandQuickChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    borderRadius: 9,
    backgroundColor: Palette.bgCard,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  brandQuickChipOk: {
    backgroundColor: Palette.emeraldSoft,
    borderColor: Palette.emerald,
  },
  brandQuickText: {
    color: Palette.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  feedbackBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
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
    textAlign: 'center',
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
