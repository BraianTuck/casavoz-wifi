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
  { protocol: 'wiz_lan', label: 'Foco / Enchufe WiZ', defaultCategory: 'light', controllable: true },
  { protocol: 'gree_ac', label: 'Aire Panavox / Gree', defaultCategory: 'climate', controllable: true },
  { protocol: 'midea_ac', label: 'Aire Panavox / Midea', defaultCategory: 'climate', controllable: true },
  { protocol: 'tuya_lan', label: 'Smart Life / Tuya', defaultCategory: 'light', controllable: true },
  { protocol: 'tapo_lan', label: 'TP-Link Tapo', defaultCategory: 'light', controllable: true },
  { protocol: 'kasa_lan', label: 'TP-Link Kasa', defaultCategory: 'switch', controllable: true },
  { protocol: 'yeelight', label: 'Xiaomi / Yeelight', defaultCategory: 'light', controllable: true },
  { protocol: 'shelly', label: 'Shelly Wi‑Fi', defaultCategory: 'switch', controllable: true },
  { protocol: 'tasmota', label: 'Sonoff / Tasmota', defaultCategory: 'switch', controllable: true },
  { protocol: 'sonoff_diy', label: 'Sonoff DIY', defaultCategory: 'switch', controllable: true },
  { protocol: 'wled', label: 'Luz WLED', defaultCategory: 'light', controllable: true },
  { protocol: 'govee_lan', label: 'Luz Govee', defaultCategory: 'light', controllable: true },
  { protocol: 'lifx_lan', label: 'Luz LIFX', defaultCategory: 'light', controllable: true },
  { protocol: 'samsung_tv', label: 'TV Samsung', defaultCategory: 'tv', controllable: true },
  { protocol: 'lg_webos', label: 'TV LG WebOS', defaultCategory: 'tv', controllable: true },
  { protocol: 'chromecast', label: 'TV Panavox / Android TV / Cast', defaultCategory: 'tv', controllable: true },
  { protocol: 'roku', label: 'Roku TV', defaultCategory: 'tv', controllable: true },
  { protocol: 'sony_bravia', label: 'TV Sony Bravia', defaultCategory: 'tv', controllable: true },
  { protocol: 'upnp_tv', label: 'TV UPnP / Hisense / TCL', defaultCategory: 'tv', controllable: true },
  { protocol: 'upnp_speaker', label: 'Parlante Wi‑Fi / Sonos', defaultCategory: 'speaker', controllable: true },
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

export const DeviceConfigModal: React.FC<DeviceConfigModalProps> = ({
  device,
  visible,
  onClose,
  onSave,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [room, setRoom] = useState('Living');
  const [protocol, setProtocol] = useState<DeviceProtocol>('tuya_lan');
  const [category, setCategory] = useState<DeviceCategory>('light');

  useEffect(() => {
    if (!device) return;
    setName(device.name || '');
    setRoom(device.room || 'Living');
    setProtocol(device.protocol);
    setCategory(device.category);
  }, [device]);

  if (!device) return null;

  const handleSelectDriver = (opt: (typeof DRIVER_OPTIONS)[number]) => {
    setProtocol(opt.protocol);
    setCategory(opt.defaultCategory);
  };

  const handleSave = () => {
    onSave({
      ...device,
      name: name.trim() || device.name,
      room: room.trim() || 'Casa',
      protocol,
      category,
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
              <Text style={styles.title}>Personalizar Equipo Wi‑Fi</Text>
              <Text style={styles.sub}>IP: {device.ip || 'Local'} · Sin llaves ni tokens</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeIcon}>
              <Ionicons name="close" size={20} color={Palette.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            <Text style={styles.label}>Nombre del equipo (ej. Luz Dormitorio, Aire Living)</Text>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              placeholder="Ej: Luz Dormitorio, Aire Living, Tele"
              placeholderTextColor={Palette.textMuted}
            />
            <Text style={styles.hint}>
              Si usás Smart Life o Tapo vinculado a Google Home, ponle el mismo nombre para que
              también responda directo con Gemini.
            </Text>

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

            {device.protocol !== 'home_assistant' && device.protocol !== 'hue' && (
              <>
                <Text style={styles.label}>Marca / Modo de Control</Text>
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
    backgroundColor: 'rgba(0,0,0,0.78)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: Palette.bgElevated,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '85%',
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
    paddingBottom: 20,
  },
  label: {
    color: Palette.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 14,
    marginBottom: 6,
  },
  hint: {
    color: Palette.textMuted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 5,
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
