import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DeviceCategory, DeviceCommand, SmartDevice } from '../types/devices';
import { Palette } from '../theme/colors';

interface DeviceCardProps {
  device: SmartDevice;
  onCommand: (cmd: DeviceCommand) => void;
  onUseHaHubIp?: (ip: string) => void;
}

function getCategoryIcon(category: DeviceCategory, isOn: boolean): keyof typeof Ionicons.glyphMap {
  switch (category) {
    case 'light':
      return isOn ? 'bulb' : 'bulb-outline';
    case 'switch':
      return isOn ? 'flash' : 'power-outline';
    case 'tv':
      return 'tv-outline';
    case 'speaker':
      return 'volume-high-outline';
    case 'climate':
      return 'snow-outline';
    case 'sensor':
      return 'thermometer-outline';
    case 'fan':
      return 'aperture-outline';
    case 'cover':
      return 'albums-outline';
    case 'scene':
      return 'sparkles-outline';
    default:
      return 'hardware-chip-outline';
  }
}

function getAccentForDevice(device: SmartDevice): { fg: string; bg: string } {
  if (!device.isOn && device.category !== 'sensor' && device.category !== 'scene') {
    return { fg: Palette.textSecondary, bg: Palette.bgInput };
  }
  switch (device.category) {
    case 'light':
      return { fg: device.colorHex || Palette.amber, bg: Palette.amberSoft };
    case 'climate':
      return { fg: Palette.sky, bg: Palette.skySoft };
    case 'tv':
    case 'speaker':
      return { fg: Palette.emerald, bg: Palette.emeraldSoft };
    case 'scene':
      return { fg: Palette.coral, bg: Palette.coralSoft };
    default:
      return { fg: Palette.emerald, bg: Palette.emeraldSoft };
  }
}

function getSubtitle(device: SmartDevice): string {
  if (!device.online) return 'Fuera de línea';
  if (!device.controllable && device.category !== 'sensor') {
    const brandModel = [device.manufacturer, device.model].filter(Boolean).join(' · ');
    return brandModel || 'Conectado a tu Wi‑Fi';
  }
  switch (device.category) {
    case 'light':
      return device.isOn
        ? `Encendida${device.brightness !== undefined ? ` · ${device.brightness}%` : ''}`
        : 'Apagada';
    case 'switch':
      return device.isOn
        ? `Activo${device.powerWatts ? ` · ${device.powerWatts} W` : ''}`
        : 'Apagado';
    case 'tv':
    case 'speaker':
      if (!device.isOn) return 'En espera';
      return [
        device.appName || 'Activo',
        device.volume !== undefined ? `Vol ${device.volume}%` : null,
        device.mediaTitle || null,
      ]
        .filter(Boolean)
        .join(' · ');
    case 'climate':
      return device.isOn
        ? `${device.temperature ?? 23} °C (${device.hvacMode || 'cool'})`
        : `Apagado${device.currentTemperature ? ` · Actual ${device.currentTemperature} °C` : ''}`;
    case 'sensor':
      return device.sensorValue || 'En línea';
    case 'scene':
      return 'Toca para ejecutar rutina';
    default:
      return [device.manufacturer, device.model].filter(Boolean).join(' · ') || 'En red Wi‑Fi';
  }
}

const COLOR_PRESETS = [
  { label: 'Cálido', hex: '#FFB74D' },
  { label: 'Blanco', hex: '#FFF8E7' },
  { label: 'Naranja', hex: '#FFA726' },
  { label: 'Azul', hex: '#42A5F5' },
  { label: 'Verde', hex: '#66BB6A' },
  { label: 'Rojo', hex: '#EF5350' },
];

export const DeviceCard: React.FC<DeviceCardProps> = ({ device, onCommand, onUseHaHubIp }) => {
  const [expanded, setExpanded] = useState(false);
  const accent = getAccentForDevice(device);
  const hasExtraControls =
    device.controllable &&
    (device.category === 'light' ||
      device.category === 'tv' ||
      device.category === 'speaker' ||
      device.category === 'climate');

  const isHaHub = device.id.startsWith('ha_hub:') && Boolean(device.ip);

  const handlePrimaryAction = () => {
    if (!device.controllable) return;
    if (device.category === 'scene') {
      onCommand({ deviceId: device.id, command: 'activate' });
    } else {
      onCommand({ deviceId: device.id, command: 'toggle' });
    }
  };

  return (
    <View style={[styles.card, device.isOn && device.controllable && styles.cardActive]}>
      <View style={styles.topRow}>
        <Pressable
          style={styles.infoArea}
          onPress={() => hasExtraControls && setExpanded((prev) => !prev)}
        >
          <View style={[styles.iconWrap, { backgroundColor: accent.bg }]}>
            <Ionicons name={getCategoryIcon(device.category, device.isOn)} size={21} color={accent.fg} />
          </View>
          <View style={styles.titleCol}>
            <View style={styles.nameRow}>
              <Text style={styles.name} numberOfLines={1}>
                {device.name}
              </Text>
              {hasExtraControls && (
                <Ionicons
                  name={expanded ? 'chevron-up' : 'chevron-down'}
                  size={15}
                  color={Palette.textMuted}
                />
              )}
            </View>
            <Text style={styles.subtitle} numberOfLines={1}>
              {getSubtitle(device)}
            </Text>
            <View style={styles.metaRow}>
              <View style={styles.roomBadge}>
                <Text style={styles.roomText}>{device.discoverySource || device.room}</Text>
              </View>
              {device.ip ? (
                <Text style={styles.ipText}>
                  {device.ip}
                  {device.latencyMs !== undefined && device.latencyMs > 0
                    ? ` · ${device.latencyMs}ms`
                    : ''}
                </Text>
              ) : null}
            </View>
          </View>
        </Pressable>

        {isHaHub && onUseHaHubIp && device.ip ? (
          <Pressable
            onPress={() => onUseHaHubIp(device.ip!)}
            style={styles.linkHaBtn}
          >
            <Text style={styles.linkHaText}>Vincular</Text>
          </Pressable>
        ) : device.controllable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Alternar ${device.name}`}
            onPress={handlePrimaryAction}
            style={({ pressed }) => [
              styles.powerBtn,
              device.category === 'scene'
                ? styles.sceneBtn
                : device.isOn
                ? styles.powerBtnOn
                : styles.powerBtnOff,
              pressed && { opacity: 0.78 },
            ]}
          >
            {device.category === 'scene' ? (
              <Text style={styles.sceneBtnText}>Activar</Text>
            ) : (
              <Ionicons
                name="power"
                size={19}
                color={device.isOn ? '#111315' : Palette.textSecondary}
              />
            )}
          </Pressable>
        ) : (
          <View style={styles.onlinePill}>
            <View
              style={[
                styles.dot,
                { backgroundColor: device.online ? Palette.emerald : Palette.danger },
              ]}
            />
            <Text style={styles.onlineText}>{device.online ? 'Wi‑Fi' : 'Off'}</Text>
          </View>
        )}
      </View>

      {expanded && device.category === 'light' && (
        <View style={styles.controlsDrawer}>
          <Text style={styles.drawerLabel}>Brillo</Text>
          <View style={styles.pillRow}>
            {[20, 50, 75, 100].map((pct) => (
              <Pressable
                key={pct}
                onPress={() =>
                  onCommand({ deviceId: device.id, command: 'set_brightness', numericValue: pct })
                }
                style={[styles.smallPill, device.brightness === pct && styles.smallPillSelected]}
              >
                <Text
                  style={[
                    styles.smallPillText,
                    device.brightness === pct && styles.smallPillTextSelected,
                  ]}
                >
                  {pct}%
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={[styles.drawerLabel, { marginTop: 10 }]}>Color</Text>
          <View style={styles.colorRow}>
            {COLOR_PRESETS.map((preset) => (
              <Pressable
                key={preset.label}
                onPress={() =>
                  onCommand({
                    deviceId: device.id,
                    command: 'set_color',
                    textValue: preset.hex,
                  })
                }
                style={[
                  styles.colorDotWrap,
                  device.colorHex?.toLowerCase() === preset.hex.toLowerCase() &&
                    styles.colorDotSelected,
                ]}
              >
                <View style={[styles.colorDot, { backgroundColor: preset.hex }]} />
                <Text style={styles.colorLabel}>{preset.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {expanded && (device.category === 'tv' || device.category === 'speaker') && (
        <View style={styles.controlsDrawer}>
          <Text style={styles.drawerLabel}>Volumen y Reproducción</Text>
          <View style={styles.pillRow}>
            <Pressable
              onPress={() =>
                onCommand({
                  deviceId: device.id,
                  command: 'set_volume',
                  numericValue: Math.max(0, (device.volume ?? 25) - 10),
                })
              }
              style={styles.smallPill}
            >
              <Text style={styles.smallPillText}>Vol -10</Text>
            </Pressable>
            <Pressable
              onPress={() =>
                onCommand({
                  deviceId: device.id,
                  command: device.muted ? 'unmute' : 'mute',
                })
              }
              style={[styles.smallPill, device.muted && styles.smallPillSelected]}
            >
              <Text style={[styles.smallPillText, device.muted && styles.smallPillTextSelected]}>
                {device.muted ? 'Unmute' : 'Mute'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() =>
                onCommand({
                  deviceId: device.id,
                  command: 'set_volume',
                  numericValue: Math.min(100, (device.volume ?? 25) + 10),
                })
              }
              style={styles.smallPill}
            >
              <Text style={styles.smallPillText}>Vol +10</Text>
            </Pressable>
            <Pressable
              onPress={() => onCommand({ deviceId: device.id, command: 'media_play' })}
              style={styles.smallPill}
            >
              <Text style={styles.smallPillText}>Play/Pausa</Text>
            </Pressable>
          </View>

          {device.category === 'tv' && (
            <>
              <Text style={[styles.drawerLabel, { marginTop: 10 }]}>Abrir App</Text>
              <View style={styles.pillRow}>
                {(device.sources || ['YouTube', 'Netflix', 'Spotify', 'Disney+']).map((src) => (
                  <Pressable
                    key={src}
                    onPress={() =>
                      onCommand({ deviceId: device.id, command: 'launch_app', textValue: src })
                    }
                    style={[
                      styles.smallPill,
                      device.appName?.toLowerCase() === src.toLowerCase() &&
                        styles.smallPillSelected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.smallPillText,
                        device.appName?.toLowerCase() === src.toLowerCase() &&
                          styles.smallPillTextSelected,
                      ]}
                    >
                      {src}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
        </View>
      )}

      {expanded && device.category === 'climate' && (
        <View style={styles.controlsDrawer}>
          <View style={styles.climateRow}>
            <Pressable
              onPress={() =>
                onCommand({
                  deviceId: device.id,
                  command: 'set_temperature',
                  numericValue: Math.max(16, (device.temperature ?? 23) - 1),
                })
              }
              style={styles.tempStepBtn}
            >
              <Ionicons name="remove" size={18} color={Palette.textPrimary} />
            </Pressable>
            <Text style={styles.tempDisplay}>{device.temperature ?? 23} °C</Text>
            <Pressable
              onPress={() =>
                onCommand({
                  deviceId: device.id,
                  command: 'set_temperature',
                  numericValue: Math.min(30, (device.temperature ?? 23) + 1),
                })
              }
              style={styles.tempStepBtn}
            >
              <Ionicons name="add" size={18} color={Palette.textPrimary} />
            </Pressable>
          </View>
          <View style={[styles.pillRow, { marginTop: 10 }]}>
            {[
              { id: 'cool', label: 'Frío' },
              { id: 'heat', label: 'Calor' },
              { id: 'auto', label: 'Auto' },
              { id: 'off', label: 'Apagar' },
            ].map((m) => (
              <Pressable
                key={m.id}
                onPress={() =>
                  onCommand({ deviceId: device.id, command: 'set_hvac_mode', textValue: m.id })
                }
                style={[styles.smallPill, device.hvacMode === m.id && styles.smallPillSelected]}
              >
                <Text
                  style={[
                    styles.smallPillText,
                    device.hvacMode === m.id && styles.smallPillTextSelected,
                  ]}
                >
                  {m.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: Palette.bgCard,
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  cardActive: {
    backgroundColor: Palette.bgCardActive,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  infoArea: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  titleCol: {
    flex: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  name: {
    color: Palette.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
  subtitle: {
    color: Palette.textSecondary,
    fontSize: 13,
    marginTop: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    gap: 8,
    flexWrap: 'wrap',
  },
  roomBadge: {
    backgroundColor: Palette.bgInput,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  roomText: {
    color: Palette.textSecondary,
    fontSize: 11,
    fontWeight: '500',
  },
  ipText: {
    color: Palette.textMuted,
    fontSize: 11,
    fontFamily: 'monospace',
  },
  powerBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  powerBtnOn: {
    backgroundColor: Palette.amber,
  },
  powerBtnOff: {
    backgroundColor: Palette.bgInput,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  sceneBtn: {
    width: 'auto',
    paddingHorizontal: 14,
    height: 36,
    borderRadius: 10,
    backgroundColor: Palette.coralSoft,
    borderWidth: 1,
    borderColor: Palette.coral,
  },
  sceneBtnText: {
    color: Palette.coral,
    fontSize: 12,
    fontWeight: '700',
  },
  linkHaBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: Palette.skySoft,
    borderWidth: 1,
    borderColor: Palette.sky,
  },
  linkHaText: {
    color: Palette.sky,
    fontSize: 12,
    fontWeight: '700',
  },
  onlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.bgInput,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    gap: 5,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  onlineText: {
    color: Palette.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  controlsDrawer: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
  },
  drawerLabel: {
    color: Palette.textMuted,
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 7,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  smallPill: {
    backgroundColor: Palette.bgInput,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  smallPillSelected: {
    backgroundColor: Palette.amberSoft,
    borderColor: Palette.amber,
  },
  smallPillText: {
    color: Palette.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  smallPillTextSelected: {
    color: Palette.amber,
  },
  colorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  colorDotWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.bgInput,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    gap: 6,
  },
  colorDotSelected: {
    borderColor: Palette.textPrimary,
  },
  colorDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  colorLabel: {
    color: Palette.textSecondary,
    fontSize: 12,
  },
  climateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
  },
  tempStepBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Palette.bgInput,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tempDisplay: {
    color: Palette.textPrimary,
    fontSize: 22,
    fontWeight: '700',
  },
});
