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
import { DeviceCategory, DeviceCommand, SmartDevice } from '../types/devices';
import { Palette } from '../theme/colors';
import { sendDirectOrderToGeminiApp } from '../services/geminiAppBridge';

interface DeviceCardProps {
  device: SmartDevice;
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
    return device.needsPairing
      ? 'Puente Hue detectado · Toca Vincular'
      : 'Puente Philips Hue vinculado';
  }
  if (device.needsPairing && device.pairingHint) {
    return device.pairingHint;
  }
  if (!device.controllable && device.category !== 'sensor') {
    const brandModel = [device.manufacturer, device.model].filter(Boolean).join(' · ');
    return `${brandModel || 'En tu Wi‑Fi'} · Toca para configurar control`;
  }
  switch (device.category) {
    case 'light':
      return device.isOn
        ? `Encendida${device.brightness !== undefined ? ` · ${device.brightness}%` : ''}`
        : 'Apagada';
    case 'switch':
      if (device.protocol === 'wol_pc') {
        return device.mac ? `Wake-on-LAN listo (${device.mac})` : 'PC en red · Configura MAC';
      }
      return device.isOn
        ? `Encendido${device.powerWatts ? ` · ${device.powerWatts} W` : ''}`
        : 'Apagado';
    case 'tv':
    case 'speaker':
      if (!device.isOn) return 'Apagado / En espera';
      return [
        device.manufacturer,
        device.appName || 'Listo para controlar',
        device.volume !== undefined ? `Vol ${device.volume}%` : null,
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
  { label: 'Violeta', hex: '#AB47BC' },
];

export const DeviceCard: React.FC<DeviceCardProps> = ({
  device,
  busy = false,
  onCommand,
  onEditDevice,
  onUseHaHubIp,
}) => {
  const [expanded, setExpanded] = useState(false);
  const accent = getAccentForDevice(device);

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
    if (!device.controllable) {
      setExpanded((prev) => !prev);
      return;
    }
    if (device.protocol === 'tuya_lan' && device.needsPairing) {
      setExpanded(true);
      return;
    }
    if (device.protocol === 'wol_pc') {
      if (!device.mac) {
        onEditDevice(device);
      } else {
        onCommand({ deviceId: device.id, command: 'wake_on_lan' });
      }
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
            <Text style={styles.subtitle} numberOfLines={2}>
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
          <Pressable onPress={() => onUseHaHubIp(device.ip!)} style={styles.linkHaBtn}>
            <Text style={styles.linkHaText}>Vincular</Text>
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
              <Text style={[styles.linkHaText, { color: Palette.amber }]}>Vincular Hue</Text>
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
              ) : (
                <Ionicons
                  name="power"
                  size={19}
                  color={device.isOn ? '#111315' : Palette.textPrimary}
                />
              )}
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={() => setExpanded((prev) => !prev)}
            style={styles.configurePill}
          >
            <Ionicons name="options-outline" size={14} color={Palette.amber} />
            <Text style={styles.configurePillText}>Control</Text>
          </Pressable>
        )}
      </View>

      {expanded && (
        <View style={styles.controlsDrawer}>
          {/* Pairing / First-time Authorization Helper */}
          {device.needsPairing && (
            <View style={styles.pairingBox}>
              <View style={styles.pairingHeader}>
                <Ionicons name="link-outline" size={16} color={Palette.amber} />
                <Text style={styles.pairingTitle}>
                  {device.protocol === 'samsung_tv' || device.protocol === 'lg_webos'
                    ? 'Vinculación con tu Smart TV (solo la primera vez)'
                    : device.protocol === 'hue_bridge'
                    ? 'Vinculación con Puente Philips Hue'
                    : 'Configuración de control directo'}
                </Text>
              </View>
              <Text style={styles.pairingDesc}>
                {device.protocol === 'samsung_tv'
                  ? 'Con la TV encendida, toca "Vincular con TV" y selecciona "Permitir" en el cartel que aparecerá arriba en tu televisor Samsung.'
                  : device.protocol === 'lg_webos'
                  ? 'Con la TV encendida, toca "Vincular con TV" y presiona "Aceptar" en tu televisor LG.'
                  : device.protocol === 'hue_bridge'
                  ? 'Presiona el botón redondo de tu puente Philips Hue y luego toca "Vincular Hue" para importar todas tus luces.'
                  : device.protocol === 'tuya_lan'
                  ? 'Puedes ingresar su Local Key Tuya para control Wi‑Fi sin internet, o usar los botones de abajo para prenderlo/apagarlo directo con tu app de Gemini / Google Home.'
                  : device.pairingHint || 'Configura este dispositivo para habilitar el control completo.'}
              </Text>

              <View style={[styles.pillRow, { marginTop: 8 }]}>
                {(device.protocol === 'samsung_tv' ||
                  device.protocol === 'lg_webos' ||
                  device.protocol === 'hue_bridge') && (
                  <Pressable
                    disabled={busy}
                    onPress={() => onCommand({ deviceId: device.id, command: 'pair' })}
                    style={styles.primaryActionBtn}
                  >
                    <Ionicons name="tv-outline" size={15} color="#111315" />
                    <Text style={styles.primaryActionText}>
                      {device.protocol === 'hue_bridge' ? 'Vincular Hue' : 'Vincular con TV'}
                    </Text>
                  </Pressable>
                )}

                {(device.protocol === 'tuya_lan' ||
                  device.protocol === 'sony_bravia' ||
                  device.protocol === 'wol_pc') && (
                  <Pressable
                    onPress={() => onEditDevice(device)}
                    style={styles.primaryActionBtn}
                  >
                    <Ionicons name="key-outline" size={15} color="#111315" />
                    <Text style={styles.primaryActionText}>
                      {device.protocol === 'wol_pc' ? 'Ingresar MAC' : 'Configurar Clave'}
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}

          {/* Explicit Prender / Apagar Buttons for all controllable switches, lights, TVs, speakers */}
          {device.controllable &&
            device.category !== 'scene' &&
            device.category !== 'sensor' &&
            !isHueBridge && (
              <View style={styles.explicitPowerRow}>
                <Pressable
                  disabled={busy}
                  onPress={() => onCommand({ deviceId: device.id, command: 'turn_on' })}
                  style={({ pressed }) => [
                    styles.onBtn,
                    pressed && { opacity: 0.82 },
                  ]}
                >
                  <Ionicons name="power" size={16} color="#111315" />
                  <Text style={styles.onBtnText}>Prender</Text>
                </Pressable>

                {device.protocol !== 'wol_pc' && (
                  <Pressable
                    disabled={busy}
                    onPress={() => onCommand({ deviceId: device.id, command: 'turn_off' })}
                    style={({ pressed }) => [
                      styles.offBtn,
                      pressed && { opacity: 0.82 },
                    ]}
                  >
                    <Ionicons name="power-outline" size={16} color={Palette.textPrimary} />
                    <Text style={styles.offBtnText}>Apagar</Text>
                  </Pressable>
                )}
              </View>
            )}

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

          {/* CLIMATE CONTROLS */}
          {device.controllable && device.category === 'climate' && (
            <View style={styles.subSection}>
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

          {/* Unclassified / Cloud-locked device helper + Gemini Google Home actions */}
          {(!device.controllable ||
            device.protocol === 'tuya_lan' ||
            device.protocol === 'tapo_lan') && (
            <View style={styles.subSection}>
              <Text style={styles.drawerLabel}>
                {!device.controllable
                  ? 'Activar control para este equipo'
                  : 'Opciones adicionales (Google Home / Gemini)'}
              </Text>
              <View style={styles.pillRow}>
                {!device.controllable && (
                  <Pressable
                    onPress={() => onEditDevice(device)}
                    style={styles.primaryActionBtn}
                  >
                    <Ionicons name="construct-outline" size={14} color="#111315" />
                    <Text style={styles.primaryActionText}>Elegir Marca / Tipo</Text>
                  </Pressable>
                )}
                <Pressable
                  onPress={() =>
                    sendDirectOrderToGeminiApp(`@Google Home Enciende ${device.name}`)
                  }
                  style={styles.geminiActionPill}
                >
                  <Ionicons name="sparkles" size={13} color={Palette.sky} />
                  <Text style={styles.geminiActionText}>Prender con Gemini</Text>
                </Pressable>
                <Pressable
                  onPress={() =>
                    sendDirectOrderToGeminiApp(`@Google Home Apaga ${device.name}`)
                  }
                  style={styles.geminiActionPill}
                >
                  <Ionicons name="sparkles-outline" size={13} color={Palette.sky} />
                  <Text style={styles.geminiActionText}>Apagar con Gemini</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Footer Utilities: Edit Name/Brand, Wake-on-LAN, Open Web UI */}
          <View style={styles.utilityRow}>
            <Pressable onPress={() => onEditDevice(device)} style={styles.utilityBtn}>
              <Ionicons name="create-outline" size={15} color={Palette.textSecondary} />
              <Text style={styles.utilityText}>Editar / Marca</Text>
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
    lineHeight: 16,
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
    gap: 8,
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
  configurePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.amberSoft,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.amber,
    gap: 5,
  },
  configurePillText: {
    color: Palette.amber,
    fontSize: 12,
    fontWeight: '700',
  },
  controlsDrawer: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
    gap: 12,
  },
  pairingBox: {
    backgroundColor: Palette.bgInput,
    padding: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Palette.amber,
  },
  pairingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pairingTitle: {
    color: Palette.amber,
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  pairingDesc: {
    color: Palette.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    marginTop: 4,
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.amber,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
    gap: 6,
  },
  primaryActionText: {
    color: '#111315',
    fontSize: 12,
    fontWeight: '800',
  },
  explicitPowerRow: {
    flexDirection: 'row',
    gap: 10,
  },
  onBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.emerald,
    paddingVertical: 10,
    borderRadius: 10,
    gap: 6,
  },
  onBtnText: {
    color: '#111315',
    fontSize: 13,
    fontWeight: '800',
  },
  offBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.bgInput,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    gap: 6,
  },
  offBtnText: {
    color: Palette.textPrimary,
    fontSize: 13,
    fontWeight: '700',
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
  geminiActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.skySoft,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: Palette.sky,
    gap: 5,
  },
  geminiActionText: {
    color: Palette.sky,
    fontSize: 12,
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
