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
  onSaveGlobalTapo?: (email: string, password: string) => void;
  onPairDevice?: (device: SmartDevice) => void;
  onDelete?: (deviceId: string) => void;
}

const DRIVER_OPTIONS: Array<{
  protocol: DeviceProtocol;
  label: string;
  defaultCategory: DeviceCategory;
  controllable: boolean;
}> = [
  { protocol: 'tuya_lan', label: 'Smart Life / Tuya', defaultCategory: 'light', controllable: true },
  { protocol: 'tapo_lan', label: 'TP-Link Tapo', defaultCategory: 'light', controllable: true },
  { protocol: 'wiz_lan', label: 'Foco / Enchufe WiZ', defaultCategory: 'light', controllable: true },
  { protocol: 'gree_ac', label: 'Aire Panavox / Gree', defaultCategory: 'climate', controllable: true },
  { protocol: 'midea_ac', label: 'Aire Panavox / Midea', defaultCategory: 'climate', controllable: true },
  { protocol: 'kasa_lan', label: 'TP-Link Kasa', defaultCategory: 'switch', controllable: true },
  { protocol: 'miio_lan', label: 'Xiaomi Mi Home (Token)', defaultCategory: 'light', controllable: true },
  { protocol: 'yeelight', label: 'Xiaomi / Yeelight', defaultCategory: 'light', controllable: true },
  { protocol: 'shelly', label: 'Shelly Wi‑Fi', defaultCategory: 'switch', controllable: true },
  { protocol: 'tasmota', label: 'Sonoff / Tasmota', defaultCategory: 'switch', controllable: true },
  { protocol: 'sonoff_diy', label: 'Sonoff DIY', defaultCategory: 'switch', controllable: true },
  { protocol: 'wled', label: 'Luz WLED', defaultCategory: 'light', controllable: true },
  { protocol: 'govee_lan', label: 'Luz Govee', defaultCategory: 'light', controllable: true },
  { protocol: 'lifx_lan', label: 'Luz LIFX', defaultCategory: 'light', controllable: true },
  { protocol: 'hue_bridge', label: 'Puente Philips Hue', defaultCategory: 'light', controllable: true },
  { protocol: 'samsung_tv', label: 'TV Samsung', defaultCategory: 'tv', controllable: true },
  { protocol: 'lg_webos', label: 'TV LG WebOS', defaultCategory: 'tv', controllable: true },
  { protocol: 'sony_bravia', label: 'TV Sony Bravia (PSK)', defaultCategory: 'tv', controllable: true },
  { protocol: 'chromecast', label: 'TV Panavox / Android TV / Cast', defaultCategory: 'tv', controllable: true },
  { protocol: 'roku', label: 'Roku TV', defaultCategory: 'tv', controllable: true },
  { protocol: 'upnp_tv', label: 'TV UPnP / Hisense / TCL', defaultCategory: 'tv', controllable: true },
  { protocol: 'upnp_speaker', label: 'Parlante Wi‑Fi / Sonos', defaultCategory: 'speaker', controllable: true },
  { protocol: 'esphome', label: 'Nodo ESPHome', defaultCategory: 'switch', controllable: true },
  { protocol: 'custom_http', label: 'HTTP Personalizado', defaultCategory: 'switch', controllable: true },
  { protocol: 'wol_pc', label: 'PC (Wake-on-LAN)', defaultCategory: 'switch', controllable: true },
];

const ROOM_PRESETS = ['Living', 'Dormitorio', 'Cocina', 'Clima', 'TV y Audio', 'Luces y Enchufes'];

const CATEGORY_OPTIONS: Array<{ id: DeviceCategory; label: string }> = [
  { id: 'light', label: 'Luz / Foco' },
  { id: 'switch', label: 'Enchufe / Switch' },
  { id: 'climate', label: 'Aire Acondicionado' },
  { id: 'tv', label: 'Smart TV' },
  { id: 'speaker', label: 'Parlante' },
];

const TUYA_VERSIONS: Array<NonNullable<SmartDevice['tuyaVersion']>> = [
  'auto',
  '3.3',
  '3.4',
  '3.5',
  '3.1',
];

export const DeviceConfigModal: React.FC<DeviceConfigModalProps> = ({
  device,
  settings,
  visible,
  onClose,
  onSave,
  onSaveGlobalTapo,
  onPairDevice,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [room, setRoom] = useState('Living');
  const [protocol, setProtocol] = useState<DeviceProtocol>('tuya_lan');
  const [category, setCategory] = useState<DeviceCategory>('light');
  const [mac, setMac] = useState('');

  // Credentials state
  const [showSecret, setShowSecret] = useState(false);
  const [tapoEmail, setTapoEmail] = useState('');
  const [tapoPassword, setTapoPassword] = useState('');
  const [tuyaDeviceId, setTuyaDeviceId] = useState('');
  const [tuyaLocalKey, setTuyaLocalKey] = useState('');
  const [tuyaVersion, setTuyaVersion] = useState<NonNullable<SmartDevice['tuyaVersion']>>('auto');
  const [tuyaDpId, setTuyaDpId] = useState('');
  const [miioToken, setMiioToken] = useState('');
  const [mideaDeviceId, setMideaDeviceId] = useState('');
  const [mideaToken, setMideaToken] = useState('');
  const [mideaKey, setMideaKey] = useState('');
  const [authToken, setAuthToken] = useState('');
  const [httpUser, setHttpUser] = useState('');
  const [httpPassword, setHttpPassword] = useState('');
  const [entityId, setEntityId] = useState('');
  const [customOnUrl, setCustomOnUrl] = useState('');
  const [customOffUrl, setCustomOffUrl] = useState('');

  useEffect(() => {
    if (!device) return;
    setName(device.name || '');
    setRoom(device.room || 'Living');
    setProtocol(device.protocol === 'lan_host' ? 'tuya_lan' : device.protocol);
    setCategory(device.category === 'network' ? 'switch' : device.category);
    setMac(device.mac || '');

    setTapoEmail(device.tapoEmail || settings?.tapoEmail || '');
    setTapoPassword(device.tapoPassword || settings?.tapoPassword || '');
    setTuyaDeviceId(device.tuyaDeviceId || '');
    setTuyaLocalKey(device.tuyaLocalKey || '');
    setTuyaVersion(device.tuyaVersion || 'auto');
    setTuyaDpId(device.tuyaDpId || '');
    setMiioToken(device.miioToken || '');
    setMideaDeviceId(device.mideaDeviceId || '');
    setMideaToken(device.mideaToken || '');
    setMideaKey(device.mideaKey || '');
    setAuthToken(device.authToken || '');
    setHttpUser(device.httpUser || '');
    setHttpPassword(device.httpPassword || '');
    setEntityId(device.entityId || '');
    setCustomOnUrl(device.customOnUrl || (device.ip ? `http://${device.ip}/on` : ''));
    setCustomOffUrl(device.customOffUrl || (device.ip ? `http://${device.ip}/off` : ''));
    setShowSecret(false);
  }, [device, settings]);

  if (!device) return null;

  const handleSelectDriver = (opt: (typeof DRIVER_OPTIONS)[number]) => {
    setProtocol(opt.protocol);
    setCategory(opt.defaultCategory);
  };

  const handleSave = () => {
    const cleanTuyaKey = tuyaLocalKey.trim();
    const cleanMiio = miioToken.replace(/[^0-9a-fA-F]/g, '');
    const cleanTapoEmail = tapoEmail.trim();

    if (protocol === 'tapo_lan' && cleanTapoEmail && tapoPassword && onSaveGlobalTapo) {
      onSaveGlobalTapo(cleanTapoEmail, tapoPassword);
    }

    const needsPairing =
      protocol === 'tuya_lan'
        ? !(
            tuyaDeviceId.trim() &&
            (cleanTuyaKey.length === 16 ||
              Boolean(settings?.tuyaAccessId?.trim() && settings?.tuyaAccessSecret?.trim()))
          )
        : protocol === 'tapo_lan'
        ? !(cleanTapoEmail && tapoPassword)
        : protocol === 'miio_lan'
        ? cleanMiio.length !== 32
        : false;

    onSave({
      ...device,
      name: name.trim() || device.name,
      room: room.trim() || 'Casa',
      protocol,
      category,
      mac: mac.trim() || undefined,
      tapoEmail: cleanTapoEmail || undefined,
      tapoPassword: tapoPassword || undefined,
      tuyaDeviceId: tuyaDeviceId.trim() || undefined,
      tuyaLocalKey: cleanTuyaKey || undefined,
      tuyaVersion,
      tuyaDpId: tuyaDpId.trim() || undefined,
      miioToken: cleanMiio || undefined,
      mideaDeviceId: mideaDeviceId.trim() || undefined,
      mideaToken: mideaToken.replace(/[^0-9a-fA-F]/g, '') || undefined,
      mideaKey: mideaKey.replace(/[^0-9a-fA-F]/g, '') || undefined,
      authToken: authToken.trim() || undefined,
      httpUser: httpUser.trim() || undefined,
      httpPassword: httpPassword || undefined,
      entityId: entityId.trim() || undefined,
      customOnUrl: customOnUrl.trim() || undefined,
      customOffUrl: customOffUrl.trim() || undefined,
      controllable: true,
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
              <Text style={styles.title}>Clave y Marca del Equipo</Text>
              <Text style={styles.sub}>
                IP: {device.ip || 'Local'} · Control 100% dentro de CasaVoz
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeIcon}>
              <Ionicons name="close" size={20} color={Palette.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <Text style={styles.label}>Nombre del equipo</Text>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder="Ej: Luz Dormitorio, Aire Living, Tele"
              placeholderTextColor={Palette.textMuted}
            />

            {device.protocol !== 'home_assistant' && device.protocol !== 'hue' && (
              <>
                <Text style={styles.label}>Marca / Protocolo</Text>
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

            {/* CREDENTIAL BOX BY PROTOCOL */}
            {protocol === 'tapo_lan' && (
              <View style={styles.keyBox}>
                <View style={styles.keyBoxHeader}>
                  <Ionicons name="key-outline" size={16} color={Palette.amber} />
                  <Text style={styles.keyBoxTitle}>Cuenta TP-Link Tapo (Control Local)</Text>
                </View>
                <Text style={styles.hint}>
                  Ingresa el mismo email y contraseña que usas en la app Tapo. Se guardará en tu
                  celular para controlar todos tus focos y enchufes Tapo directo por Wi‑Fi.
                </Text>
                <Text style={styles.label}>Email de TP-Link / Tapo</Text>
                <TextInput
                  style={styles.input}
                  value={tapoEmail}
                  onChangeText={setTapoEmail}
                  placeholder="tuemail@ejemplo.com"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                />
                <Text style={styles.label}>Contraseña de Tapo</Text>
                <View style={styles.secretRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    value={tapoPassword}
                    onChangeText={setTapoPassword}
                    placeholder="Contraseña de tu cuenta Tapo"
                    placeholderTextColor={Palette.textMuted}
                    secureTextEntry={!showSecret}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Pressable onPress={() => setShowSecret((s) => !s)} style={styles.eyeBtn}>
                    <Ionicons
                      name={showSecret ? 'eye-off-outline' : 'eye-outline'}
                      size={18}
                      color={Palette.textSecondary}
                    />
                  </Pressable>
                </View>
              </View>
            )}

            {protocol === 'tuya_lan' && (
              <View style={styles.keyBox}>
                <View style={styles.keyBoxHeader}>
                  <Ionicons name="key-outline" size={16} color={Palette.amber} />
                  <Text style={styles.keyBoxTitle}>Clave Local Smart Life / Tuya</Text>
                </View>
                <Text style={styles.hint}>
                  Soporta protocolos Tuya 3.1, 3.3, 3.4 y 3.5 directo por Wi‑Fi. También puedes
                  importar todas las claves juntas en la pestaña Claves → Smart Life / Tuya IoT.
                </Text>
                <Text style={styles.label}>Device ID (ID Virtual del equipo)</Text>
                <TextInput
                  style={styles.input}
                  value={tuyaDeviceId}
                  onChangeText={setTuyaDeviceId}
                  placeholder="Ej: eb1234567890abcdef1234"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Text style={styles.label}>
                  Local Key (16 caracteres · actual: {tuyaLocalKey.trim().length}/16)
                </Text>
                <View style={styles.secretRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    value={tuyaLocalKey}
                    onChangeText={setTuyaLocalKey}
                    placeholder="Clave Local Key de 16 caracteres"
                    placeholderTextColor={Palette.textMuted}
                    secureTextEntry={!showSecret}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Pressable onPress={() => setShowSecret((s) => !s)} style={styles.eyeBtn}>
                    <Ionicons
                      name={showSecret ? 'eye-off-outline' : 'eye-outline'}
                      size={18}
                      color={Palette.textSecondary}
                    />
                  </Pressable>
                </View>

                <Text style={styles.label}>Versión de Protocolo Tuya</Text>
                <View style={styles.chipsWrap}>
                  {TUYA_VERSIONS.map((ver) => (
                    <Pressable
                      key={ver}
                      onPress={() => setTuyaVersion(ver)}
                      style={[styles.chip, tuyaVersion === ver && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, tuyaVersion === ver && styles.chipTextActive]}>
                        {ver === 'auto' ? 'Auto (3.3 / 3.4 / 3.5)' : `v${ver}`}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.label}>Canal DP (opcional: vacío = automático 1 / 20)</Text>
                <TextInput
                  style={styles.input}
                  value={tuyaDpId}
                  onChangeText={setTuyaDpId}
                  placeholder="Ej: 1 (enchufe) o 20 (foco)"
                  placeholderTextColor={Palette.textMuted}
                  keyboardType="number-pad"
                />
              </View>
            )}

            {protocol === 'midea_ac' && (
              <View style={styles.keyBox}>
                <View style={styles.keyBoxHeader}>
                  <Ionicons name="snow-outline" size={16} color={Palette.sky} />
                  <Text style={styles.keyBoxTitle}>Clave Aire Midea / Panavox (:6444)</Text>
                </View>
                <Text style={styles.hint}>
                  Los aires Midea V2 funcionan sin clave. Si tu aire es Midea V3 (8370), pega aquí
                  su Token (128 hex) y su Key (64 hex).
                </Text>
                <Text style={styles.label}>ID del Aire (detectado automáticamente si respondió UDP)</Text>
                <TextInput
                  style={styles.input}
                  value={mideaDeviceId}
                  onChangeText={setMideaDeviceId}
                  placeholder="Ej: 17592186044416"
                  placeholderTextColor={Palette.textMuted}
                  keyboardType="number-pad"
                />
                <Text style={styles.label}>
                  Token V3 (128 hex · {mideaToken.replace(/[^0-9a-fA-F]/g, '').length}/128)
                </Text>
                <TextInput
                  style={styles.input}
                  value={mideaToken}
                  onChangeText={setMideaToken}
                  placeholder="Opcional en V2 · 128 caracteres hex en V3"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Text style={styles.label}>
                  Key V3 (64 hex · {mideaKey.replace(/[^0-9a-fA-F]/g, '').length}/64)
                </Text>
                <TextInput
                  style={styles.input}
                  value={mideaKey}
                  onChangeText={setMideaKey}
                  placeholder="Opcional en V2 · 64 caracteres hex en V3"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            )}

            {protocol === 'miio_lan' && (
              <View style={styles.keyBox}>
                <View style={styles.keyBoxHeader}>
                  <Ionicons name="key-outline" size={16} color={Palette.amber} />
                  <Text style={styles.keyBoxTitle}>Token Local Xiaomi Mi Home</Text>
                </View>
                <Text style={styles.label}>
                  Token de 32 caracteres hex ({miioToken.replace(/[^0-9a-fA-F]/g, '').length}/32)
                </Text>
                <TextInput
                  style={styles.input}
                  value={miioToken}
                  onChangeText={setMiioToken}
                  placeholder="Ej: 4b6f39614d524c31746439486b426a71"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            )}

            {protocol === 'sony_bravia' && (
              <View style={styles.keyBox}>
                <View style={styles.keyBoxHeader}>
                  <Ionicons name="tv-outline" size={16} color={Palette.amber} />
                  <Text style={styles.keyBoxTitle}>Clave PSK de TV Sony Bravia</Text>
                </View>
                <Text style={styles.hint}>
                  En tu TV Sony ve a Ajustes → Red → Configuración de red doméstica → Control IP →
                  Autenticación: Normal y Clave precompartida (ej. 0000).
                </Text>
                <Text style={styles.label}>Clave Precompartida (PSK)</Text>
                <TextInput
                  style={styles.input}
                  value={authToken}
                  onChangeText={setAuthToken}
                  placeholder="Ej: 0000"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                />
              </View>
            )}

            {(protocol === 'samsung_tv' || protocol === 'lg_webos') && (
              <View style={styles.keyBox}>
                <View style={styles.keyBoxHeader}>
                  <Ionicons name="tv-outline" size={16} color={Palette.emerald} />
                  <Text style={styles.keyBoxTitle}>
                    Vínculo Directo {protocol === 'samsung_tv' ? 'TV Samsung' : 'TV LG WebOS'}
                  </Text>
                </View>
                <Text style={styles.hint}>
                  Con la TV encendida, toca &ldquo;Vincular con la TV&rdquo; y acepta el cartel en
                  la pantalla de la tele. CasaVoz guardará la clave automáticamente.
                </Text>
                {onPairDevice && (
                  <Pressable
                    onPress={() => {
                      onPairDevice({ ...device, protocol, authToken });
                    }}
                    style={styles.pairTvBtn}
                  >
                    <Ionicons name="link-outline" size={16} color="#111315" />
                    <Text style={styles.pairTvBtnText}>Vincular y Guardar Clave de la TV</Text>
                  </Pressable>
                )}
                <Text style={styles.label}>Token / Client-Key guardado</Text>
                <TextInput
                  style={styles.input}
                  value={authToken}
                  onChangeText={setAuthToken}
                  placeholder="Se completa automáticamente al aceptar en la TV"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                />
                <Text style={styles.label}>MAC Wi‑Fi / Ethernet (para prender la TV apagada)</Text>
                <TextInput
                  style={styles.input}
                  value={mac}
                  onChangeText={setMac}
                  placeholder="AA:BB:CC:DD:EE:FF"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="characters"
                />
              </View>
            )}

            {(protocol === 'shelly' ||
              protocol === 'tasmota' ||
              protocol === 'esphome' ||
              protocol === 'custom_http') && (
              <View style={styles.keyBox}>
                <View style={styles.keyBoxHeader}>
                  <Ionicons name="lock-closed-outline" size={16} color={Palette.amber} />
                  <Text style={styles.keyBoxTitle}>Clave HTTP Local (si tiene contraseña)</Text>
                </View>
                {protocol === 'esphome' && (
                  <>
                    <Text style={styles.label}>ID de entidad ESPHome</Text>
                    <TextInput
                      style={styles.input}
                      value={entityId}
                      onChangeText={setEntityId}
                      placeholder="Ej: luz_living o relay_1"
                      placeholderTextColor={Palette.textMuted}
                      autoCapitalize="none"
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
                <Text style={styles.label}>Usuario HTTP (opcional)</Text>
                <TextInput
                  style={styles.input}
                  value={httpUser}
                  onChangeText={setHttpUser}
                  placeholder="admin"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                />
                <Text style={styles.label}>Contraseña HTTP (opcional)</Text>
                <TextInput
                  style={styles.input}
                  value={httpPassword}
                  onChangeText={setHttpPassword}
                  placeholder="Dejar vacío si no tiene clave"
                  placeholderTextColor={Palette.textMuted}
                  secureTextEntry={!showSecret}
                  autoCapitalize="none"
                />
              </View>
            )}

            {protocol === 'wol_pc' && (
              <View style={styles.keyBox}>
                <Text style={styles.label}>Dirección MAC (para Wake-on-LAN)</Text>
                <TextInput
                  style={styles.input}
                  value={mac}
                  onChangeText={setMac}
                  placeholder="AA:BB:CC:DD:EE:FF"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="characters"
                />
              </View>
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
              <Text style={styles.saveText}>Guardar Clave</Text>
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
  keyBox: {
    marginTop: 14,
    padding: 13,
    borderRadius: 14,
    backgroundColor: Palette.bgCard,
    borderWidth: 1,
    borderColor: Palette.amber,
  },
  keyBoxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: 4,
  },
  keyBoxTitle: {
    color: Palette.amber,
    fontSize: 13,
    fontWeight: '800',
  },
  pairTvBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: Palette.emerald,
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: 10,
  },
  pairTvBtnText: {
    color: '#111315',
    fontSize: 13,
    fontWeight: '800',
  },
  label: {
    color: Palette.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 12,
    marginBottom: 6,
  },
  hint: {
    color: Palette.textMuted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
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
  secretRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  eyeBtn: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: Palette.bgInput,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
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
