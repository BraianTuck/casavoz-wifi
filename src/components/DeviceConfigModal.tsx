import React, { useEffect, useState } from 'react';
import {
  Modal,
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
  DeviceCategory,
  DeviceProtocol,
  SmartDevice,
} from '../types/devices';
import { Palette } from '../theme/colors';

interface DeviceConfigModalProps {
  device: SmartDevice | null;
  settings?: AppSettings;
  visible: boolean;
  onClose: () => void;
  onSave: (updated: SmartDevice) => void;
  onOpenBrandAccount?: (brand: AccountBrandType) => void;
  onPairDevice?: (device: SmartDevice) => void;
  onDelete?: (deviceId: string) => void;
}

const DRIVER_OPTIONS: Array<{
  protocol: DeviceProtocol;
  label: string;
  defaultCategory: DeviceCategory;
}> = [
  { protocol: 'wiz_lan', label: 'Foco / Enchufe WiZ', defaultCategory: 'light' },
  { protocol: 'gree_ac', label: 'Aire Panavox / Gree', defaultCategory: 'climate' },
  { protocol: 'midea_ac', label: 'Aire Panavox / Midea', defaultCategory: 'climate' },
  { protocol: 'samsung_tv', label: 'TV Samsung', defaultCategory: 'tv' },
  { protocol: 'lg_webos', label: 'TV LG WebOS', defaultCategory: 'tv' },
  { protocol: 'chromecast', label: 'TV Panavox / Android TV / Cast', defaultCategory: 'tv' },
  { protocol: 'roku', label: 'Roku TV', defaultCategory: 'tv' },
  { protocol: 'sony_bravia', label: 'TV Sony Bravia', defaultCategory: 'tv' },
  { protocol: 'upnp_tv', label: 'TV Hisense / TCL / UPnP', defaultCategory: 'tv' },
  { protocol: 'tuya_lan', label: 'Smart Life / Tuya', defaultCategory: 'light' },
  { protocol: 'tapo_lan', label: 'TP-Link Tapo', defaultCategory: 'light' },
  { protocol: 'kasa_lan', label: 'TP-Link Kasa', defaultCategory: 'switch' },
  { protocol: 'yeelight', label: 'Xiaomi / Yeelight', defaultCategory: 'light' },
  { protocol: 'miio_lan', label: 'Xiaomi Mi Home', defaultCategory: 'light' },
  { protocol: 'shelly', label: 'Shelly Wi‑Fi', defaultCategory: 'switch' },
  { protocol: 'tasmota', label: 'Sonoff / Tasmota', defaultCategory: 'switch' },
  { protocol: 'sonoff_diy', label: 'Sonoff DIY', defaultCategory: 'switch' },
  { protocol: 'wled', label: 'Luz WLED', defaultCategory: 'light' },
  { protocol: 'govee_lan', label: 'Luz Govee', defaultCategory: 'light' },
  { protocol: 'lifx_lan', label: 'Luz LIFX', defaultCategory: 'light' },
  { protocol: 'hue_bridge', label: 'Puente Philips Hue', defaultCategory: 'light' },
  { protocol: 'upnp_speaker', label: 'Parlante Wi‑Fi / Sonos', defaultCategory: 'speaker' },
  { protocol: 'wol_pc', label: 'PC / Computadora', defaultCategory: 'switch' },
  { protocol: 'custom_http', label: 'HTTP Personalizado', defaultCategory: 'switch' },
];

const ROOM_PRESETS = ['Living', 'Dormitorio', 'Cocina', 'Clima', 'TV y Audio', 'Luces y Enchufes'];

const CATEGORY_OPTIONS: Array<{ id: DeviceCategory; label: string }> = [
  { id: 'light', label: 'Luz / Foco' },
  { id: 'switch', label: 'Enchufe' },
  { id: 'climate', label: 'Aire Acondicionado' },
  { id: 'tv', label: 'Smart TV' },
  { id: 'speaker', label: 'Parlante' },
];

export const DeviceConfigModal: React.FC<DeviceConfigModalProps> = ({
  device,
  settings,
  visible,
  onClose,
  onSave,
  onOpenBrandAccount,
  onPairDevice,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [room, setRoom] = useState('Living');
  const [protocol, setProtocol] = useState<DeviceProtocol>('wiz_lan');
  const [category, setCategory] = useState<DeviceCategory>('light');
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Optional advanced fields (hidden by default)
  const [mac, setMac] = useState('');
  const [authToken, setAuthToken] = useState('');
  const [tuyaDeviceId, setTuyaDeviceId] = useState('');
  const [tuyaLocalKey, setTuyaLocalKey] = useState('');
  const [miioToken, setMiioToken] = useState('');
  const [customOnUrl, setCustomOnUrl] = useState('');
  const [customOffUrl, setCustomOffUrl] = useState('');

  useEffect(() => {
    if (!device) return;
    setName(device.name || '');
    setRoom(device.room || 'Living');
    const initialProto =
      device.protocol === 'lan_host'
        ? device.category === 'climate'
          ? 'gree_ac'
          : device.category === 'tv'
          ? 'samsung_tv'
          : 'wiz_lan'
        : device.protocol;
    setProtocol(initialProto);
    setCategory(device.category === 'network' ? 'switch' : device.category);
    setMac(device.mac || '');
    setAuthToken(device.authToken || '');
    setTuyaDeviceId(device.tuyaDeviceId || '');
    setTuyaLocalKey(device.tuyaLocalKey || '');
    setMiioToken(device.miioToken || '');
    setCustomOnUrl(device.customOnUrl || (device.ip ? `http://${device.ip}/on` : ''));
    setCustomOffUrl(device.customOffUrl || (device.ip ? `http://${device.ip}/off` : ''));
    setShowAdvanced(protocol === 'custom_http' || protocol === 'sony_bravia');
  }, [device]);

  if (!device) return null;

  const accountBrand: AccountBrandType | null =
    protocol === 'tuya_lan'
      ? 'smartlife'
      : protocol === 'tapo_lan'
      ? 'tapo'
      : protocol === 'miio_lan'
      ? 'xiaomi'
      : null;

  const handleSave = () => {
    onSave({
      ...device,
      name: name.trim() || device.name,
      room: room.trim() || 'Casa',
      protocol,
      category,
      mac: mac.trim() || device.mac,
      authToken: authToken.trim() || device.authToken,
      tuyaDeviceId: tuyaDeviceId.trim() || device.tuyaDeviceId,
      tuyaLocalKey: tuyaLocalKey.trim() || device.tuyaLocalKey,
      miioToken: miioToken.replace(/[^0-9a-fA-F]/g, '') || device.miioToken,
      customOnUrl: customOnUrl.trim() || device.customOnUrl,
      customOffUrl: customOffUrl.trim() || device.customOffUrl,
      controllable: true,
      needsPairing: false,
      userCustomized: true,
    });
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide">
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Editar Equipo</Text>
              <Text style={styles.sub}>
                {device.ip ? `IP Wi‑Fi: ${device.ip}` : 'Equipo vinculado en CasaVoz'}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeIcon}>
              <Ionicons name="close" size={20} color={Palette.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <Text style={styles.label}>Nombre para usarlo con botones o por voz</Text>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder="Ej: Luz Dormitorio, Aire Living, Tele"
              placeholderTextColor={Palette.textMuted}
            />

            <Text style={styles.label}>¿Qué tipo de equipo es?</Text>
            <View style={styles.chipsWrap}>
              {CATEGORY_OPTIONS.map((cat) => (
                <Pressable
                  key={cat.id}
                  onPress={() => setCategory(cat.id)}
                  style={[styles.chip, category === cat.id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, category === cat.id && styles.chipTextActive]}>
                    {cat.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.label}>Habitación</Text>
            <View style={styles.chipsWrap}>
              {ROOM_PRESETS.map((r) => (
                <Pressable
                  key={r}
                  onPress={() => setRoom(r)}
                  style={[styles.chip, room === r && styles.chipActive]}
                >
                  <Text style={[styles.chipText, room === r && styles.chipTextActive]}>{r}</Text>
                </Pressable>
              ))}
            </View>

            {device.protocol !== 'home_assistant' && device.protocol !== 'hue' && (
              <>
                <Text style={styles.label}>Marca del equipo</Text>
                <View style={styles.chipsWrap}>
                  {DRIVER_OPTIONS.map((opt) => {
                    const selected = protocol === opt.protocol;
                    return (
                      <Pressable
                        key={opt.protocol}
                        onPress={() => {
                          setProtocol(opt.protocol);
                          setCategory(opt.defaultCategory);
                        }}
                        style={[styles.chip, selected && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            )}

            {/* 1-tap Consumer Account Linking card for closed brands */}
            {accountBrand && onOpenBrandAccount && (
              <View style={styles.accountBanner}>
                <Text style={styles.accountBannerTitle}>
                  Vinculación rápida (sin llaves técnicas)
                </Text>
                <Text style={styles.accountBannerDesc}>
                  Conecta tu cuenta de{' '}
                  {accountBrand === 'smartlife'
                    ? 'Smart Life (con QR)'
                    : accountBrand === 'tapo'
                    ? 'TP-Link Tapo'
                    : 'Xiaomi Mi Home'}{' '}
                  una sola vez como en Alexa y todos tus equipos quedarán listos automáticamente.
                </Text>
                <Pressable
                  onPress={() => {
                    handleSave();
                    onOpenBrandAccount(accountBrand);
                  }}
                  style={styles.accountBtn}
                >
                  <Ionicons name="link-outline" size={17} color="#111315" />
                  <Text style={styles.accountBtnText}>
                    Vincular cuenta de{' '}
                    {accountBrand === 'smartlife'
                      ? 'Smart Life'
                      : accountBrand === 'tapo'
                      ? 'Tapo'
                      : 'Xiaomi'}
                  </Text>
                </Pressable>
              </View>
            )}

            {/* 1-tap TV screen prompt pairing for Samsung & LG */}
            {(protocol === 'samsung_tv' || protocol === 'lg_webos') && onPairDevice && (
              <View style={styles.accountBanner}>
                <Text style={styles.accountBannerTitle}>
                  Conexión directa con tu TV {protocol === 'samsung_tv' ? 'Samsung' : 'LG'}
                </Text>
                <Text style={styles.accountBannerDesc}>
                  Con la tele encendida, toca el botón abajo y acepta el cartel de permiso en la
                  pantalla de tu TV (solo la primera vez).
                </Text>
                <Pressable
                  onPress={() => {
                    onPairDevice({
                      ...device,
                      name: name.trim() || device.name,
                      room,
                      category,
                      protocol,
                      controllable: true,
                      userCustomized: true,
                    });
                    onClose();
                  }}
                  style={[styles.accountBtn, { backgroundColor: Palette.emerald }]}
                >
                  <Ionicons name="tv-outline" size={17} color="#111315" />
                  <Text style={styles.accountBtnText}>Conectar con la TV ahora</Text>
                </Pressable>
              </View>
            )}

            {/* Optional Advanced Section */}
            <Pressable
              onPress={() => setShowAdvanced((s) => !s)}
              style={styles.advancedToggle}
            >
              <Text style={styles.advancedToggleText}>Opciones avanzadas (opcional)</Text>
              <Ionicons
                name={showAdvanced ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={Palette.textMuted}
              />
            </Pressable>

            {showAdvanced && (
              <View style={styles.advancedBox}>
                <Text style={styles.label}>Dirección MAC (para encender TV o PC apagada)</Text>
                <TextInput
                  style={styles.input}
                  value={mac}
                  onChangeText={setMac}
                  placeholder="AA:BB:CC:DD:EE:FF"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="characters"
                />

                {protocol === 'sony_bravia' && (
                  <>
                    <Text style={styles.label}>Clave PSK de TV Sony (ej. 0000)</Text>
                    <TextInput
                      style={styles.input}
                      value={authToken}
                      onChangeText={setAuthToken}
                      placeholder="0000"
                      placeholderTextColor={Palette.textMuted}
                    />
                  </>
                )}

                {protocol === 'custom_http' && (
                  <>
                    <Text style={styles.label}>URL para Prender</Text>
                    <TextInput
                      style={styles.input}
                      value={customOnUrl}
                      onChangeText={setCustomOnUrl}
                      placeholder="http://192.168.1.50/on"
                      placeholderTextColor={Palette.textMuted}
                      autoCapitalize="none"
                    />
                    <Text style={styles.label}>URL para Apagar</Text>
                    <TextInput
                      style={styles.input}
                      value={customOffUrl}
                      onChangeText={setCustomOffUrl}
                      placeholder="http://192.168.1.50/off"
                      placeholderTextColor={Palette.textMuted}
                      autoCapitalize="none"
                    />
                  </>
                )}

                {protocol === 'tuya_lan' && (
                  <>
                    <Text style={styles.label}>Device ID manual (opcional)</Text>
                    <TextInput
                      style={styles.input}
                      value={tuyaDeviceId}
                      onChangeText={setTuyaDeviceId}
                      placeholder="Se llena solo al vincular Smart Life"
                      placeholderTextColor={Palette.textMuted}
                      autoCapitalize="none"
                    />
                    <Text style={styles.label}>Local Key manual (opcional)</Text>
                    <TextInput
                      style={styles.input}
                      value={tuyaLocalKey}
                      onChangeText={setTuyaLocalKey}
                      placeholder="Se llena sola al vincular Smart Life"
                      placeholderTextColor={Palette.textMuted}
                      autoCapitalize="none"
                    />
                  </>
                )}

                {protocol === 'miio_lan' && (
                  <>
                    <Text style={styles.label}>Token local Xiaomi (opcional)</Text>
                    <TextInput
                      style={styles.input}
                      value={miioToken}
                      onChangeText={setMiioToken}
                      placeholder="Se llena solo al vincular cuenta Xiaomi"
                      placeholderTextColor={Palette.textMuted}
                      autoCapitalize="none"
                    />
                  </>
                )}
              </View>
            )}
          </ScrollView>

          <View style={styles.footer}>
            {onDelete && device.protocol !== 'home_assistant' && (
              <Pressable
                onPress={() => {
                  onDelete(device.id);
                  onClose();
                }}
                style={styles.deleteBtn}
              >
                <Ionicons name="trash-outline" size={18} color={Palette.danger} />
              </Pressable>
            )}
            <Pressable onPress={onClose} style={styles.cancelBtn}>
              <Text style={styles.cancelText}>Cancelar</Text>
            </Pressable>
            <Pressable onPress={handleSave} style={styles.saveBtn}>
              <Ionicons name="checkmark" size={18} color="#111315" />
              <Text style={styles.saveText}>Guardar</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: Palette.bgElevated,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '88%',
    borderTopWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: Palette.borderSubtle,
  },
  title: {
    color: Palette.textPrimary,
    fontSize: 17,
    fontWeight: '800',
  },
  sub: {
    color: Palette.emerald,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  closeIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Palette.bgInput,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    paddingHorizontal: 18,
  },
  scrollContent: {
    paddingBottom: 22,
  },
  label: {
    color: Palette.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 14,
    marginBottom: 6,
  },
  input: {
    backgroundColor: Palette.bgInput,
    color: Palette.textPrimary,
    borderRadius: 11,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 13,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  chip: {
    backgroundColor: Palette.bgCard,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  chipActive: {
    backgroundColor: Palette.amberSoft,
    borderColor: Palette.amber,
  },
  chipText: {
    color: Palette.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: Palette.amber,
    fontWeight: '700',
  },
  accountBanner: {
    marginTop: 16,
    padding: 14,
    borderRadius: 14,
    backgroundColor: Palette.bgCard,
    borderWidth: 1,
    borderColor: Palette.amber,
  },
  accountBannerTitle: {
    color: Palette.amber,
    fontSize: 13,
    fontWeight: '800',
  },
  accountBannerDesc: {
    color: Palette.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 4,
  },
  accountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 11,
    backgroundColor: Palette.amber,
    paddingVertical: 11,
    borderRadius: 10,
  },
  accountBtnText: {
    color: '#111315',
    fontSize: 13,
    fontWeight: '800',
  },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
  },
  advancedToggleText: {
    color: Palette.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  advancedBox: {
    marginTop: 4,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
    gap: 10,
  },
  deleteBtn: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: Palette.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 'auto',
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  cancelText: {
    color: Palette.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Palette.amber,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 11,
  },
  saveText: {
    color: '#111315',
    fontSize: 14,
    fontWeight: '800',
  },
});
