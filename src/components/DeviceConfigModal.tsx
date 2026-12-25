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
import { DeviceCategory, DeviceProtocol, SmartDevice } from '../types/devices';
import { Palette } from '../theme/colors';

interface DeviceConfigModalProps {
  device: SmartDevice | null;
  visible: boolean;
  onClose: () => void;
  onSave: (updated: SmartDevice) => void;
  onDelete?: (deviceId: string) => void;
}

const DRIVER_OPTIONS: Array<{
  protocol: DeviceProtocol;
  label: string;
  defaultCategory: DeviceCategory;
  controllable: boolean;
}> = [
  { protocol: 'samsung_tv', label: 'Samsung Smart TV', defaultCategory: 'tv', controllable: true },
  { protocol: 'lg_webos', label: 'LG WebOS TV', defaultCategory: 'tv', controllable: true },
  { protocol: 'roku', label: 'Roku TV / Stick', defaultCategory: 'tv', controllable: true },
  { protocol: 'sony_bravia', label: 'Sony Bravia TV', defaultCategory: 'tv', controllable: true },
  { protocol: 'chromecast', label: 'Chromecast / Google TV', defaultCategory: 'tv', controllable: true },
  { protocol: 'upnp_tv', label: 'TV UPnP / DLNA', defaultCategory: 'tv', controllable: true },
  { protocol: 'upnp_speaker', label: 'Parlante UPnP / Sonos', defaultCategory: 'speaker', controllable: true },
  { protocol: 'kasa_lan', label: 'TP-Link Kasa (:9999)', defaultCategory: 'switch', controllable: true },
  { protocol: 'shelly', label: 'Shelly Wi‑Fi', defaultCategory: 'switch', controllable: true },
  { protocol: 'tasmota', label: 'Sonoff / Tasmota', defaultCategory: 'switch', controllable: true },
  { protocol: 'sonoff_diy', label: 'Sonoff DIY (:8081)', defaultCategory: 'switch', controllable: true },
  { protocol: 'wled', label: 'Luz / Tira WLED', defaultCategory: 'light', controllable: true },
  { protocol: 'hue_bridge', label: 'Puente Philips Hue', defaultCategory: 'light', controllable: true },
  { protocol: 'tuya_lan', label: 'Tuya / Smart Life', defaultCategory: 'switch', controllable: true },
  { protocol: 'esphome', label: 'Nodo ESPHome', defaultCategory: 'switch', controllable: true },
  { protocol: 'wol_pc', label: 'PC (Wake-on-LAN)', defaultCategory: 'switch', controllable: true },
  { protocol: 'custom_http', label: 'HTTP Personalizado', defaultCategory: 'switch', controllable: true },
  { protocol: 'lan_host', label: 'Solo monitoreo Red', defaultCategory: 'network', controllable: false },
];

const ROOM_PRESETS = ['Living', 'Dormitorio', 'Cocina', 'Oficina', 'TV y Audio', 'Luces y Enchufes'];

const CATEGORY_OPTIONS: Array<{ id: DeviceCategory; label: string }> = [
  { id: 'light', label: 'Luz / Foco' },
  { id: 'switch', label: 'Enchufe / Switch' },
  { id: 'tv', label: 'Smart TV' },
  { id: 'speaker', label: 'Parlante' },
];

export const DeviceConfigModal: React.FC<DeviceConfigModalProps> = ({
  device,
  visible,
  onClose,
  onSave,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [room, setRoom] = useState('Living');
  const [protocol, setProtocol] = useState<DeviceProtocol>('lan_host');
  const [category, setCategory] = useState<DeviceCategory>('switch');
  const [mac, setMac] = useState('');
  const [authToken, setAuthToken] = useState('');
  const [tuyaId, setTuyaId] = useState('');
  const [tuyaKey, setTuyaKey] = useState('');
  const [tuyaDp, setTuyaDp] = useState('');
  const [customOnUrl, setCustomOnUrl] = useState('');
  const [customOffUrl, setCustomOffUrl] = useState('');

  useEffect(() => {
    if (!device) return;
    setName(device.name || '');
    setRoom(device.room || 'Living');
    setProtocol(device.protocol);
    setCategory(device.category);
    setMac(device.mac || '');
    setAuthToken(device.authToken || '');
    setTuyaId(device.tuyaDeviceId || '');
    setTuyaKey(device.tuyaLocalKey || '');
    setTuyaDp(device.tuyaDpId || '');
    setCustomOnUrl(device.customOnUrl || (device.ip ? `http://${device.ip}/on` : ''));
    setCustomOffUrl(device.customOffUrl || (device.ip ? `http://${device.ip}/off` : ''));
  }, [device]);

  if (!device) return null;

  const handleSelectDriver = (opt: (typeof DRIVER_OPTIONS)[number]) => {
    setProtocol(opt.protocol);
    setCategory(opt.defaultCategory);
  };

  const handleSave = () => {
    const driverMeta = DRIVER_OPTIONS.find((d) => d.protocol === protocol);
    const controllable = driverMeta ? driverMeta.controllable : protocol !== 'lan_host';
    const hasTuyaAuth = Boolean(tuyaId.trim() && tuyaKey.trim().length === 16);
    const hasToken = Boolean(authToken.trim());

    const needsPairing =
      protocol === 'tuya_lan'
        ? !hasTuyaAuth
        : protocol === 'samsung_tv' || protocol === 'lg_webos' || protocol === 'hue_bridge'
        ? !hasToken
        : protocol === 'wol_pc'
        ? !mac.trim()
        : false;

    onSave({
      ...device,
      name: name.trim() || device.name,
      room: room.trim() || 'Casa',
      protocol,
      category,
      mac: mac.trim() || undefined,
      authToken: authToken.trim() || undefined,
      tuyaDeviceId: tuyaId.trim() || undefined,
      tuyaLocalKey: tuyaKey.trim() || undefined,
      tuyaDpId: tuyaDp.trim() || undefined,
      customOnUrl: protocol === 'custom_http' ? customOnUrl.trim() : device.customOnUrl,
      customOffUrl: protocol === 'custom_http' ? customOffUrl.trim() : device.customOffUrl,
      controllable,
      needsPairing,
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
              <Text style={styles.title}>Configurar Control Wi‑Fi</Text>
              <Text style={styles.sub}>
                IP: {device.ip || 'Local'}{' '}
                {device.openPorts && device.openPorts.length > 0
                  ? `· Puertos: ${device.openPorts.join(', ')}`
                  : ''}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeIcon}>
              <Ionicons name="close" size={20} color={Palette.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <Text style={styles.label}>Nombre para botones y comandos de voz</Text>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder="Ej: TV del Living, Luz Dormitorio"
              placeholderTextColor={Palette.textMuted}
            />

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
                <Text style={styles.label}>Marca / Controlador Directo</Text>
                <View style={styles.chipsWrap}>
                  {DRIVER_OPTIONS.map((opt) => {
                    const selected = protocol === opt.protocol;
                    return (
                      <Pressable
                        key={opt.protocol}
                        onPress={() => handleSelectDriver(opt)}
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

            <Text style={styles.label}>Tipo de equipo</Text>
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

            <Text style={styles.label}>
              Dirección MAC Wi‑Fi (opcional, permite encender TVs y PCs apagadas vía Wake-on-LAN)
            </Text>
            <TextInput
              style={[styles.input, styles.mono]}
              value={mac}
              onChangeText={setMac}
              placeholder="AA:BB:CC:DD:EE:FF"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
            />

            {protocol === 'sony_bravia' && (
              <>
                <Text style={styles.label}>Clave Precompartida (PSK) de tu TV Sony Bravia</Text>
                <TextInput
                  style={[styles.input, styles.mono]}
                  value={authToken}
                  onChangeText={setAuthToken}
                  placeholder="Ej: 0000 (configúrala en Ajustes -> Red -> Control IP del TV)"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                />
              </>
            )}

            {protocol === 'tuya_lan' && (
              <View style={styles.infoBox}>
                <Text style={styles.infoTitle}>Control Local Tuya / Smart Life (:6668)</Text>
                <Text style={styles.infoDesc}>
                  Los equipos Tuya cifran su conexión Wi‑Fi con una clave de 16 caracteres (puedes
                  obtenerla con Tuya IoT / LocalTuya). Si no la tienes, igual puedes encenderlo o
                  apagarlo vía Google Home tocando &ldquo;Pedir a Gemini&rdquo; en su tarjeta.
                </Text>
                <Text style={styles.label}>Device ID Tuya</Text>
                <TextInput
                  style={[styles.input, styles.mono]}
                  value={tuyaId}
                  onChangeText={setTuyaId}
                  placeholder="Ej: eb1234567890abcdef"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Text style={styles.label}>Local Key (16 caracteres exactos)</Text>
                <TextInput
                  style={[styles.input, styles.mono]}
                  value={tuyaKey}
                  onChangeText={setTuyaKey}
                  placeholder="16 caracteres de clave local"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Text style={styles.label}>Canal DP (opcional: 1 para enchufe, 20 para foco)</Text>
                <TextInput
                  style={[styles.input, styles.mono]}
                  value={tuyaDp}
                  onChangeText={setTuyaDp}
                  placeholder={category === 'light' ? '20' : '1'}
                  placeholderTextColor={Palette.textMuted}
                  keyboardType="number-pad"
                />
              </View>
            )}

            {protocol === 'custom_http' && (
              <View style={styles.infoBox}>
                <Text style={styles.infoTitle}>Peticiones HTTP Personalizadas</Text>
                <Text style={styles.label}>URL para Encender</Text>
                <TextInput
                  style={[styles.input, styles.mono]}
                  value={customOnUrl}
                  onChangeText={setCustomOnUrl}
                  placeholder={`http://${device.ip || '192.168.1.80'}/on`}
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Text style={styles.label}>URL para Apagar</Text>
                <TextInput
                  style={[styles.input, styles.mono]}
                  value={customOffUrl}
                  onChangeText={setCustomOffUrl}
                  placeholder={`http://${device.ip || '192.168.1.80'}/off`}
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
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
              <Text style={styles.saveText}>Guardar Control</Text>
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
    backgroundColor: 'rgba(0,0,0,0.78)',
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
    color: Palette.textMuted,
    fontSize: 11,
    fontFamily: 'monospace',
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
    paddingBottom: 20,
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
    fontSize: 14,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  mono: {
    fontFamily: 'monospace',
    fontSize: 13,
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
  infoBox: {
    marginTop: 14,
    padding: 12,
    borderRadius: 12,
    backgroundColor: Palette.bgCard,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  infoTitle: {
    color: Palette.amber,
    fontSize: 13,
    fontWeight: '700',
  },
  infoDesc: {
    color: Palette.textSecondary,
    fontSize: 11,
    lineHeight: 16,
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
    backgroundColor: Palette.amber,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 11,
    gap: 6,
  },
  saveText: {
    color: '#111315',
    fontSize: 14,
    fontWeight: '800',
  },
});
