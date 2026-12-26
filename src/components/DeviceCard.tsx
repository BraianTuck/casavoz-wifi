import React, { useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppSettings, DeviceCategory, DeviceCommand, SmartDevice } from '../types/devices';
import { Palette } from '../theme/colors';
import { deviceMissingCredentials } from '../services/directControlDrivers';

interface DeviceCardProps {
  device: SmartDevice;
  settings?: AppSettings;
  busy?: boolean;
  onCommand: (cmd: DeviceCommand) => void;
  onEditDevice: (device: SmartDevice) => void;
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
  if (!device.isOn && device.controllable && device.category !== 'sensor' && device.category !== 'scene') {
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
  if (device.protocol === 'hue_bridge') {
    return 'Puente Philips Hue · Toca para cargar tus luces';
  }
  if (!device.controllable && device.category !== 'sensor') {
    return [device.manufacturer, device.model].filter(Boolean).join(' · ') || 'Router / Red Wi‑Fi';
  }
  switch (device.category) {
    case 'light':
      return device.isOn
        ? `Encendida${device.brightness !== undefined ? ` · ${device.brightness}%` : ''}`
        : `Apagada · ${device.manufacturer || 'Wi‑Fi'}`;
    case 'switch':
      return device.isOn
        ? `Encendido${device.powerWatts ? ` · ${device.powerWatts} W` : ''}`
        : `Apagado · ${device.manufacturer || 'Wi‑Fi'}`;
    case 'tv':
    case 'speaker':
      if (!device.isOn) return `En espera · ${device.manufacturer || 'TV'}`;
      return [
        device.manufacturer,
        device.appName || 'Activo',
        device.volume !== undefined ? `Vol ${device.volume}%` : null,
      ]
        .filter(Boolean)
        .join(' · ');
    case 'climate':
      return device.isOn
        ? `Encendido · ${device.temperature ?? 23} °C (${
            device.hvacMode === 'heat' ? 'Calor' : device.hvacMode === 'auto' ? 'Auto' : 'Frío'
          })`
        : `Apagado · ${device.manufacturer || 'Aire Wi‑Fi'}`;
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
  { label: 'Violeta', hex: '#AB47BC' },
];

export const DeviceCard: React.FC<DeviceCardProps> = ({
  device,
  settings,
  busy = false,
  onCommand,
  onEditDevice,
  onUseHaHubIp,
}) => {
  const [expanded, setExpanded] = useState(false);
  const accent = getAccentForDevice(device);
  const missingKeyLabel = deviceMissingCredentials(device, settings);

  const isHaHub = device.id.startsWith('ha_hub:') && Boolean(device.ip);
  const isHueBridge = device.protocol === 'hue_bridge';
  const hasDpad =
    device.protocol === 'roku' ||
    device.protocol === 'samsung_tv' ||
    device.protocol === 'lg_webos';
  const hasWebAdmin =
    Boolean(device.ip) &&
    (device.openPorts?.includes(80) ||
      device.openPorts?.includes(8080) ||
      device.openPorts?.includes(443));

  const handlePrimaryAction = () => {
    if (isHueBridge) {
      onCommand({ deviceId: device.id, command: 'pair' });
      return;
    }
    if (missingKeyLabel) {
      onEditDevice(device);
      return;
    }
    if (!device.controllable) {
      setExpanded((prev) => !prev);
      return;
    }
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
          onPress={() => setExpanded((prev) => !prev)}
        >
          <View style={[styles.iconWrap, { backgroundColor: accent.bg }]}>
            <Ionicons
              name={getCategoryIcon(device.category, device.isOn)}
              size={21}
              color={accent.fg}
            />
          </View>
          <View style={styles.titleCol}>
            <View style={styles.nameRow}>
              <Text style={styles.name} numberOfLines={1}>
                {device.name}
              </Text>
              <Ionicons
                name={expanded ? 'chevron-up' : 'chevron-down'}
                size={15}
                color={Palette.textMuted}
              />
            </View>
            <Text
              style={[styles.subtitle, missingKeyLabel ? { color: Palette.amber } : null]}
              numberOfLines={1}
            >
              {missingKeyLabel ? `Requiere clave: ${missingKeyLabel}` : getSubtitle(device)}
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
          <Pressable onPress={() => onUseHaHubIp(device.ip!)} style={styles.linkHaBtn}>
            <Text style={styles.linkHaText}>Conectar</Text>
          </Pressable>
        ) : isHueBridge ? (
          <Pressable
            disabled={busy}
            onPress={handlePrimaryAction}
            style={[styles.linkHaBtn, { borderColor: Palette.amber, backgroundColor: Palette.amberSoft }]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={Palette.amber} />
            ) : (
              <Text style={[styles.linkHaText, { color: Palette.amber }]}>Cargar Luces</Text>
            )}
          </Pressable>
        ) : device.controllable && device.category !== 'sensor' ? (
          <View style={styles.rightActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Prender o apagar ${device.name}`}
              disabled={busy}
              onPress={handlePrimaryAction}
              style={({ pressed }) => [
                styles.powerBtn,
                device.category === 'scene'
                  ? styles.sceneBtn
                  : missingKeyLabel
                  ? styles.keyRequiredPowerBtn
                  : device.isOn
                  ? styles.powerBtnOn
                  : styles.powerBtnOff,
                pressed && { opacity: 0.78 },
              ]}
            >
              {busy ? (
                <ActivityIndicator
                  size="small"
                  color={device.isOn ? '#111315' : Palette.amber}
                />
              ) : device.category === 'scene' ? (
                <Text style={styles.sceneBtnText}>Activar</Text>
              ) : missingKeyLabel ? (
                <Ionicons name="key-outline" size={19} color={Palette.amber} />
              ) : (
                <Ionicons
                  name="power"
                  size={20}
                  color={device.isOn ? '#111315' : Palette.textPrimary}
                />
              )}
            </Pressable>
          </View>
        ) : (
          <View style={styles.routerBadge}>
            <Text style={styles.routerBadgeText}>Router</Text>
          </View>
        )}
      </View>

      {/* Direct Quick Prender / Apagar / Clave Strip right on controllable cards! */}
      {device.controllable &&
        device.category !== 'scene' &&
        device.category !== 'sensor' &&
        !isHueBridge && (
          <View style={styles.quickActionStrip}>
            {missingKeyLabel ? (
              <Pressable
                onPress={() => onEditDevice(device)}
                style={({ pressed }) => [styles.quickKeyBtn, pressed && { opacity: 0.85 }]}
              >
                <Ionicons name="key" size={14} color="#111315" />
                <Text style={styles.quickKeyText}>Configurar Clave para Prender / Apagar</Text>
              </Pressable>
            ) : (
              <>
                <Pressable
                  disabled={busy}
                  onPress={() => onCommand({ deviceId: device.id, command: 'turn_on' })}
                  style={({ pressed }) => [styles.quickOnBtn, pressed && { opacity: 0.8 }]}
                >
                  <Ionicons name="power" size={14} color="#111315" />
                  <Text style={styles.quickOnText}>Prender</Text>
                </Pressable>

                <Pressable
                  disabled={busy}
                  onPress={() => onCommand({ deviceId: device.id, command: 'turn_off' })}
                  style={({ pressed }) => [styles.quickOffBtn, pressed && { opacity: 0.8 }]}
                >
                  <Ionicons name="power-outline" size={14} color={Palette.textPrimary} />
                  <Text style={styles.quickOffText}>Apagar</Text>
                </Pressable>

                <Pressable
                  onPress={() => onEditDevice(device)}
                  style={styles.moreControlsBtn}
                >
                  <Ionicons name="key-outline" size={15} color={Palette.amber} />
                </Pressable>
              </>
            )}

            <Pressable
              onPress={() => setExpanded((prev) => !prev)}
              style={styles.moreControlsBtn}
            >
              <Ionicons
                name={expanded ? 'chevron-up' : 'options-outline'}
                size={15}
                color={Palette.amber}
              />
            </Pressable>
          </View>
        )}

      {expanded && (
        <View style={styles.controlsDrawer}>
          {/* LIGHT CONTROLS: Brightness & RGB Colors */}
          {device.controllable && device.category === 'light' && !isHueBridge && (
            <View style={styles.subSection}>
              <Text style={styles.drawerLabel}>Brillo</Text>
              <View style={styles.pillRow}>
                {[15, 35, 60, 80, 100].map((pct) => (
                  <Pressable
                    key={pct}
                    onPress={() =>
                      onCommand({
                        deviceId: device.id,
                        command: 'set_brightness',
                        numericValue: pct,
                      })
                    }
                    style={[
                      styles.smallPill,
                      device.brightness === pct && styles.smallPillSelected,
                    ]}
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

              {device.protocol !== 'shelly' && (
                <>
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
                </>
              )}
            </View>
          )}

          {/* AIR CONDITIONER / CLIMATE CONTROLS */}
          {device.controllable && device.category === 'climate' && (
            <View style={styles.subSection}>
              <Text style={styles.drawerLabel}>Temperatura y Modo del Aire</Text>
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
                  { id: 'fan_only', label: 'Ventilador' },
                ].map((m) => (
                  <Pressable
                    key={m.id}
                    onPress={() =>
                      onCommand({
                        deviceId: device.id,
                        command: 'set_hvac_mode',
                        textValue: m.id,
                      })
                    }
                    style={[
                      styles.smallPill,
                      device.hvacMode === m.id && styles.smallPillSelected,
                    ]}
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

          {/* TV & SPEAKER CONTROLS: Volume, Mute, Play/Pause, D-Pad & Apps */}
          {device.controllable &&
            (device.category === 'tv' || device.category === 'speaker') && (
              <View style={styles.subSection}>
                <Text style={styles.drawerLabel}>Volumen y Reproducción</Text>
                <View style={styles.pillRow}>
                  <Pressable
                    onPress={() => onCommand({ deviceId: device.id, command: 'volume_down' })}
                    style={styles.smallPill}
                  >
                    <Text style={styles.smallPillText}>Vol -</Text>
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
                    <Text
                      style={[
                        styles.smallPillText,
                        device.muted && styles.smallPillTextSelected,
                      ]}
                    >
                      {device.muted ? 'Activar Sonido' : 'Silenciar'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => onCommand({ deviceId: device.id, command: 'volume_up' })}
                    style={styles.smallPill}
                  >
                    <Text style={styles.smallPillText}>Vol +</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => onCommand({ deviceId: device.id, command: 'media_play' })}
                    style={styles.smallPill}
                  >
                    <Text style={styles.smallPillText}>Play</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => onCommand({ deviceId: device.id, command: 'media_pause' })}
                    style={styles.smallPill}
                  >
                    <Text style={styles.smallPillText}>Pausa</Text>
                  </Pressable>
                </View>

                {hasDpad && (
                  <>
                    <Text style={[styles.drawerLabel, { marginTop: 12 }]}>
                      Control Remoto TV
                    </Text>
                    <View style={styles.dpadContainer}>
                      <View style={styles.dpadRow}>
                        <Pressable
                          onPress={() => onCommand({ deviceId: device.id, command: 'nav_back' })}
                          style={styles.dpadAuxBtn}
                        >
                          <Ionicons name="arrow-back" size={16} color={Palette.textSecondary} />
                          <Text style={styles.dpadAuxText}>Atrás</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => onCommand({ deviceId: device.id, command: 'nav_up' })}
                          style={styles.dpadBtn}
                        >
                          <Ionicons name="chevron-up" size={20} color={Palette.textPrimary} />
                        </Pressable>
                        <Pressable
                          onPress={() => onCommand({ deviceId: device.id, command: 'nav_home' })}
                          style={styles.dpadAuxBtn}
                        >
                          <Ionicons name="home-outline" size={15} color={Palette.amber} />
                          <Text style={[styles.dpadAuxText, { color: Palette.amber }]}>Inicio</Text>
                        </Pressable>
                      </View>
                      <View style={styles.dpadRow}>
                        <Pressable
                          onPress={() => onCommand({ deviceId: device.id, command: 'nav_left' })}
                          style={styles.dpadBtn}
                        >
                          <Ionicons name="chevron-back" size={20} color={Palette.textPrimary} />
                        </Pressable>
                        <Pressable
                          onPress={() => onCommand({ deviceId: device.id, command: 'nav_select' })}
                          style={[styles.dpadBtn, styles.dpadOkBtn]}
                        >
                          <Text style={styles.dpadOkText}>OK</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => onCommand({ deviceId: device.id, command: 'nav_right' })}
                          style={styles.dpadBtn}
                        >
                          <Ionicons name="chevron-forward" size={20} color={Palette.textPrimary} />
                        </Pressable>
                      </View>
                      <View style={styles.dpadRow}>
                        <View style={styles.dpadSpacer} />
                        <Pressable
                          onPress={() => onCommand({ deviceId: device.id, command: 'nav_down' })}
                          style={styles.dpadBtn}
                        >
                          <Ionicons name="chevron-down" size={20} color={Palette.textPrimary} />
                        </Pressable>
                        <View style={styles.dpadSpacer} />
                      </View>
                    </View>
                  </>
                )}

                {device.category === 'tv' && (
                  <>
                    <Text style={[styles.drawerLabel, { marginTop: 12 }]}>Abrir App en TV</Text>
                    <View style={styles.pillRow}>
                      {(
                        device.sources || ['YouTube', 'Netflix', 'Disney+', 'Prime', 'Spotify']
                      ).map((src) => (
                        <Pressable
                          key={src}
                          onPress={() =>
                            onCommand({
                              deviceId: device.id,
                              command: 'launch_app',
                              textValue: src,
                            })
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

          {/* Footer Utilities: Key / Brand / Rename, Wake-on-LAN, Web Admin */}
          <View style={styles.utilityRow}>
            <Pressable onPress={() => onEditDevice(device)} style={styles.utilityBtn}>
              <Ionicons name="key-outline" size={15} color={Palette.amber} />
              <Text style={[styles.utilityText, { color: Palette.amber }]}>
                Clave / Marca / Nombre
              </Text>
            </Pressable>

            {device.mac && (
              <Pressable
                onPress={() => onCommand({ deviceId: device.id, command: 'wake_on_lan' })}
                style={styles.utilityBtn}
              >
                <Ionicons name="flash-outline" size={15} color={Palette.emerald} />
                <Text style={[styles.utilityText, { color: Palette.emerald }]}>Wake-on-LAN</Text>
              </Pressable>
            )}

            {hasWebAdmin && device.ip && (
              <Pressable
                onPress={() => Linking.openURL(`http://${device.ip}`)}
                style={styles.utilityBtn}
              >
                <Ionicons name="open-outline" size={15} color={Palette.textSecondary} />
                <Text style={styles.utilityText}>Panel Web</Text>
              </Pressable>
            )}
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
    fontWeight: '700',
    flexShrink: 1,
  },
  subtitle: {
    color: Palette.textSecondary,
    fontSize: 12,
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
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  powerBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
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
  keyRequiredPowerBtn: {
    backgroundColor: Palette.amberSoft,
    borderWidth: 1,
    borderColor: Palette.amber,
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
  routerBadge: {
    backgroundColor: Palette.bgInput,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  routerBadgeText: {
    color: Palette.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  quickActionStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 11,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
    gap: 8,
  },
  quickKeyBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.amber,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 9,
    gap: 6,
  },
  quickKeyText: {
    color: '#111315',
    fontSize: 12,
    fontWeight: '800',
  },
  quickOnBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.emerald,
    paddingVertical: 8,
    borderRadius: 9,
    gap: 5,
  },
  quickOnText: {
    color: '#111315',
    fontSize: 12,
    fontWeight: '800',
  },
  quickOffBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.bgInput,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    gap: 5,
  },
  quickOffText: {
    color: Palette.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  moreControlsBtn: {
    width: 36,
    height: 34,
    borderRadius: 9,
    backgroundColor: Palette.amberSoft,
    borderWidth: 1,
    borderColor: Palette.amber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlsDrawer: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
    gap: 12,
  },
  subSection: {
    gap: 4,
  },
  drawerLabel: {
    color: Palette.textMuted,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  smallPill: {
    backgroundColor: Palette.bgInput,
    paddingHorizontal: 12,
    paddingVertical: 8,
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
  dpadContainer: {
    alignItems: 'center',
    backgroundColor: Palette.bgElevated,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    gap: 6,
  },
  dpadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  dpadBtn: {
    width: 46,
    height: 40,
    borderRadius: 10,
    backgroundColor: Palette.bgInput,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dpadOkBtn: {
    backgroundColor: Palette.amberSoft,
    borderColor: Palette.amber,
  },
  dpadOkText: {
    color: Palette.amber,
    fontSize: 13,
    fontWeight: '800',
  },
  dpadAuxBtn: {
    width: 64,
    height: 36,
    borderRadius: 9,
    backgroundColor: Palette.bgCard,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  dpadAuxText: {
    color: Palette.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  dpadSpacer: {
    width: 64,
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
  utilityRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
  },
  utilityBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.bgElevated,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    gap: 5,
  },
  utilityText: {
    color: Palette.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
});
