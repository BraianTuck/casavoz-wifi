import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AccountBrandType, AppSettings } from '../types/devices';
import { Palette } from '../theme/colors';
import {
  ImportedMideaDevice,
  ImportedSmartLifeDevice,
  ImportedXiaomiDevice,
  openSmartLifeScannerApp,
  pollSmartLifeQrLogin,
  pollXiaomiQrLogin,
  startSmartLifeQrLogin,
  startXiaomiQrLogin,
  syncMideaAccountDevices,
  syncSmartLifeAccountDevices,
  syncXiaomiPasswordDevices,
} from '../services/directControlDrivers';
import { QrCodeMatrix } from './QrCodeMatrix';

interface BrandAccountModalProps {
  visible: boolean;
  initialBrand?: AccountBrandType;
  settings: AppSettings;
  onClose: () => void;
  onSmartLifeLinked: (payload: {
    userCode: string;
    sessionJson: string;
    accountName: string;
    devices: ImportedSmartLifeDevice[];
  }) => Promise<void>;
  onTapoLinked: (email: string, password: string) => Promise<void>;
  onXiaomiLinked: (payload: {
    email: string;
    password: string;
    devices: ImportedXiaomiDevice[];
  }) => Promise<void>;
  onMideaLinked: (payload: {
    email: string;
    password: string;
    devices: ImportedMideaDevice[];
  }) => Promise<void>;
}

const BRAND_TABS: Array<{ id: AccountBrandType; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { id: 'smartlife', label: 'Smart Life', icon: 'flash-outline' },
  { id: 'tapo', label: 'Tapo', icon: 'bulb-outline' },
  { id: 'xiaomi', label: 'Xiaomi', icon: 'hardware-chip-outline' },
  { id: 'midea', label: 'Midea AC', icon: 'snow-outline' },
];

export const BrandAccountModal: React.FC<BrandAccountModalProps> = ({
  visible,
  initialBrand = 'smartlife',
  settings,
  onClose,
  onSmartLifeLinked,
  onTapoLinked,
  onXiaomiLinked,
  onMideaLinked,
}) => {
  const [brand, setBrand] = useState<AccountBrandType>(initialBrand);
  const [busy, setBusy] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Smart Life QR state
  const [tuyaUserCode, setTuyaUserCode] = useState(settings.tuyaUserCode || '');
  const [tuyaQrToken, setTuyaQrToken] = useState('');
  const [tuyaQrContent, setTuyaQrContent] = useState('');
  const [showCodeHelp, setShowCodeHelp] = useState(false);

  // Tapo state
  const [tapoEmail, setTapoEmail] = useState(settings.tapoEmail || '');
  const [tapoPassword, setTapoPassword] = useState(settings.tapoPassword || '');

  // Xiaomi state
  const [xiaomiEmail, setXiaomiEmail] = useState(settings.xiaomiEmail || '');
  const [xiaomiPassword, setXiaomiPassword] = useState(settings.xiaomiPassword || '');
  const [xiaomiPollState, setXiaomiPollState] = useState('');
  const [xiaomiLoginUrl, setXiaomiLoginUrl] = useState('');

  // Midea state
  const [mideaEmail, setMideaEmail] = useState(settings.mideaEmail || '');
  const [mideaPassword, setMideaPassword] = useState(settings.mideaPassword || '');

  const tuyaTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const xiaomiTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (tuyaTimerRef.current) {
      clearInterval(tuyaTimerRef.current);
      tuyaTimerRef.current = null;
    }
    if (xiaomiTimerRef.current) {
      clearInterval(xiaomiTimerRef.current);
      xiaomiTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (visible) {
      setBrand(initialBrand);
      setTuyaUserCode(settings.tuyaUserCode || '');
      setTapoEmail(settings.tapoEmail || '');
      setTapoPassword(settings.tapoPassword || '');
      setXiaomiEmail(settings.xiaomiEmail || '');
      setXiaomiPassword(settings.xiaomiPassword || '');
      setMideaEmail(settings.mideaEmail || '');
      setMideaPassword(settings.mideaPassword || '');
      setFeedback(null);
      setTuyaQrToken('');
      setTuyaQrContent('');
      setXiaomiPollState('');
      setXiaomiLoginUrl('');
    } else {
      stopPolling();
    }
    return stopPolling;
  }, [visible, initialBrand, settings]);

  // Automatic polling for Smart Life QR authorization
  useEffect(() => {
    if (!visible || brand !== 'smartlife' || !tuyaQrToken || !tuyaUserCode.trim()) return;

    let active = true;
    const timer = setInterval(async () => {
      if (!active) return;
      const res = await pollSmartLifeQrLogin(tuyaUserCode, tuyaQrToken);
      if (!active) return;
      if (res.ok) {
        stopPolling();
        setTuyaQrToken('');
        setTuyaQrContent('');
        await onSmartLifeLinked({
          userCode: tuyaUserCode.trim(),
          sessionJson: res.sessionJson,
          accountName: res.accountName,
          devices: res.devices,
        });
        setFeedback({ ok: true, text: res.message });
        setTimeout(() => onClose(), 1100);
      }
    }, 2400);
    tuyaTimerRef.current = timer;

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [visible, brand, tuyaQrToken, tuyaUserCode, onSmartLifeLinked, onClose]);

  // Automatic polling for Xiaomi QR / Web authorization
  useEffect(() => {
    if (!visible || brand !== 'xiaomi' || !xiaomiPollState) return;

    let active = true;
    const timer = setInterval(async () => {
      if (!active) return;
      const res = await pollXiaomiQrLogin(xiaomiPollState);
      if (!active) return;
      if (res.ok) {
        stopPolling();
        setXiaomiPollState('');
        setXiaomiLoginUrl('');
        await onXiaomiLinked({
          email: xiaomiEmail.trim() || 'Cuenta Xiaomi QR',
          password: xiaomiPassword,
          devices: res.devices,
        });
        setFeedback({ ok: true, text: res.message });
        setTimeout(() => onClose(), 1100);
      }
    }, 2600);
    xiaomiTimerRef.current = timer;

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [visible, brand, xiaomiPollState, xiaomiEmail, xiaomiPassword, onXiaomiLinked, onClose]);

  const handleStartTuyaQr = async () => {
    setBusy(true);
    setFeedback(null);
    stopPolling();
    try {
      const res = await startSmartLifeQrLogin(tuyaUserCode);
      if (res.ok) {
        setTuyaQrToken(res.qrToken);
        setTuyaQrContent(res.qrContent);
      } else {
        setFeedback({ ok: false, text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResyncSmartLife = async () => {
    if (!settings.tuyaSharingSession) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await syncSmartLifeAccountDevices(settings.tuyaSharingSession);
      if (res.ok) {
        await onSmartLifeLinked({
          userCode: settings.tuyaUserCode,
          sessionJson: res.sessionJson,
          accountName: settings.tuyaAccountName || 'Smart Life',
          devices: res.devices,
        });
      }
      setFeedback({ ok: res.ok, text: res.message });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectTapo = async () => {
    if (!tapoEmail.trim() || !tapoPassword) {
      setFeedback({ ok: false, text: 'Ingresa el email y la contraseña de tu app Tapo.' });
      return;
    }
    setBusy(true);
    try {
      await onTapoLinked(tapoEmail.trim(), tapoPassword);
      setFeedback({
        ok: true,
        text: '¡Cuenta Tapo guardada! Tus focos y enchufes Tapo ya se pueden prender y apagar.',
      });
      setTimeout(() => onClose(), 1000);
    } finally {
      setBusy(false);
    }
  };

  const handleStartXiaomiQr = async () => {
    setBusy(true);
    setFeedback(null);
    stopPolling();
    try {
      const res = await startXiaomiQrLogin();
      if (res.ok) {
        setXiaomiPollState(res.pollStateJson);
        setXiaomiLoginUrl(res.loginUrl);
      } else {
        setFeedback({ ok: false, text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleXiaomiPassword = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await syncXiaomiPasswordDevices(xiaomiEmail, xiaomiPassword);
      if (res.ok) {
        await onXiaomiLinked({
          email: xiaomiEmail.trim(),
          password: xiaomiPassword,
          devices: res.devices,
        });
        setFeedback({ ok: true, text: res.message });
        setTimeout(() => onClose(), 1100);
      } else {
        setFeedback({ ok: false, text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConnectMidea = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await syncMideaAccountDevices(mideaEmail, mideaPassword);
      if (res.ok) {
        await onMideaLinked({
          email: mideaEmail.trim(),
          password: mideaPassword,
          devices: res.devices,
        });
        setFeedback({ ok: true, text: res.message });
        setTimeout(() => onClose(), 1100);
      } else {
        setFeedback({ ok: false, text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide">
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Vincular Marca (1 sola vez)</Text>
              <Text style={styles.sub}>
                Como en Alexa · Sin llaves raras ni cuentas de desarrollador
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color={Palette.textSecondary} />
            </Pressable>
          </View>

          {/* Brand Selector Tabs */}
          <View style={styles.brandTabs}>
            {BRAND_TABS.map((t) => {
              const active = brand === t.id;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => {
                    stopPolling();
                    setFeedback(null);
                    setBrand(t.id);
                  }}
                  style={[styles.brandTab, active && styles.brandTabActive]}
                >
                  <Ionicons
                    name={t.icon}
                    size={14}
                    color={active ? '#111315' : Palette.textSecondary}
                  />
                  <Text style={[styles.brandTabText, active && styles.brandTabTextActive]}>
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            {feedback && (
              <View
                style={[
                  styles.feedbackBox,
                  { backgroundColor: feedback.ok ? Palette.emeraldSoft : Palette.coralSoft },
                ]}
              >
                <Ionicons
                  name={feedback.ok ? 'checkmark-circle' : 'alert-circle'}
                  size={18}
                  color={feedback.ok ? Palette.emerald : Palette.coral}
                />
                <Text
                  style={[
                    styles.feedbackText,
                    { color: feedback.ok ? Palette.emerald : Palette.coral },
                  ]}
                >
                  {feedback.text}
                </Text>
              </View>
            )}

            {/* 1. SMART LIFE / TUYA QR LOGIN */}
            {brand === 'smartlife' && (
              <View style={styles.cardBox}>
                <View style={styles.rowBetween}>
                  <Text style={styles.brandHeading}>Smart Life / Tuya</Text>
                  {settings.tuyaSharingSession ? (
                    <View style={styles.linkedPill}>
                      <Text style={styles.linkedPillText}>Conectada</Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.desc}>
                  Vincula tu app Smart Life escaneando un QR oficial. CasaVoz traerá todos tus focos,
                  enchufes y aires con sus nombres reales automáticamente.
                </Text>

                {settings.tuyaSharingSession ? (
                  <Pressable
                    disabled={busy}
                    onPress={handleResyncSmartLife}
                    style={styles.secondaryBtn}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={Palette.emerald} />
                    ) : (
                      <Ionicons name="sync-outline" size={17} color={Palette.emerald} />
                    )}
                    <Text style={styles.secondaryBtnText}>
                      Actualizar equipos de Smart Life ahora
                    </Text>
                  </Pressable>
                ) : null}

                <Text style={styles.label}>Código de Usuario de tu app Smart Life</Text>
                <TextInput
                  style={styles.input}
                  value={tuyaUserCode}
                  onChangeText={setTuyaUserCode}
                  placeholder="Ej: aBc123XyZ"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <Pressable
                  onPress={() => setShowCodeHelp((prev) => !prev)}
                  style={styles.helpToggle}
                >
                  <Ionicons name="help-circle-outline" size={16} color={Palette.amber} />
                  <Text style={styles.helpToggleText}>
                    ¿Dónde veo mi Código de Usuario en Smart Life?
                  </Text>
                </Pressable>

                {showCodeHelp && (
                  <View style={styles.helpBox}>
                    <Text style={styles.helpStep}>
                      1. Abre la app <Text style={styles.bold}>Smart Life</Text> → toca{' '}
                      <Text style={styles.bold}>Yo</Text> (abajo a la derecha).
                    </Text>
                    <Text style={styles.helpStep}>
                      2. Toca la tuerca de <Text style={styles.bold}>Ajustes (⚙️)</Text> arriba a la
                      derecha → <Text style={styles.bold}>Cuenta y seguridad</Text>.
                    </Text>
                    <Text style={styles.helpStep}>
                      3. Copia el <Text style={styles.bold}>Código de usuario</Text> y pégalo arriba.
                    </Text>
                  </View>
                )}

                {!tuyaQrContent ? (
                  <Pressable
                    disabled={busy}
                    onPress={handleStartTuyaQr}
                    style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color="#111315" />
                    ) : (
                      <Ionicons name="qr-code-outline" size={18} color="#111315" />
                    )}
                    <Text style={styles.primaryBtnText}>Generar QR para Vincular Smart Life</Text>
                  </Pressable>
                ) : (
                  <View style={styles.qrSection}>
                    <QrCodeMatrix value={tuyaQrContent} size={204} />

                    <View style={styles.waitingRow}>
                      <ActivityIndicator size="small" color={Palette.emerald} />
                      <Text style={styles.waitingText}>
                        Esperando que autorices el QR en Smart Life...
                      </Text>
                    </View>

                    <View style={styles.samePhoneTip}>
                      <Text style={styles.samePhoneTitle}>
                        ¿Tenés Smart Life en este mismo celular?
                      </Text>
                      <Text style={styles.samePhoneDesc}>
                        1. Sácale una <Text style={styles.bold}>captura de pantalla</Text> a este QR.
                        {'\n'}2. Toca <Text style={styles.bold}>Abrir Smart Life</Text> abajo → toca{' '}
                        <Text style={styles.bold}>+</Text> → <Text style={styles.bold}>Escanear</Text>
                        .{'\n'}3. Toca <Text style={styles.bold}>Álbum / Galería</Text> arriba a la
                        derecha, elige la captura y toca Confirmar.
                      </Text>
                    </View>

                    <Pressable
                      onPress={() => openSmartLifeScannerApp()}
                      style={styles.primaryBtn}
                    >
                      <Ionicons name="open-outline" size={18} color="#111315" />
                      <Text style={styles.primaryBtnText}>Abrir App Smart Life</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            )}

            {/* 2. TP-LINK TAPO */}
            {brand === 'tapo' && (
              <View style={styles.cardBox}>
                <View style={styles.rowBetween}>
                  <Text style={styles.brandHeading}>TP-Link Tapo</Text>
                  {settings.tapoEmail && settings.tapoPassword ? (
                    <View style={styles.linkedPill}>
                      <Text style={styles.linkedPillText}>Conectada</Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.desc}>
                  Ingresa el email y la contraseña que usas en la app Tapo. CasaVoz controlará todos
                  tus focos y enchufes Tapo directo por tu Wi‑Fi.
                </Text>

                <Text style={styles.label}>Email de tu cuenta Tapo</Text>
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
                    placeholder="Contraseña normal de Tapo"
                    placeholderTextColor={Palette.textMuted}
                    secureTextEntry={!showPass}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Pressable onPress={() => setShowPass((p) => !p)} style={styles.eyeBtn}>
                    <Ionicons
                      name={showPass ? 'eye-off-outline' : 'eye-outline'}
                      size={18}
                      color={Palette.textSecondary}
                    />
                  </Pressable>
                </View>

                <Pressable
                  disabled={busy}
                  onPress={handleConnectTapo}
                  style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
                >
                  <Ionicons name="checkmark-circle" size={18} color="#111315" />
                  <Text style={styles.primaryBtnText}>Guardar Cuenta Tapo</Text>
                </Pressable>
              </View>
            )}

            {/* 3. XIAOMI MI HOME */}
            {brand === 'xiaomi' && (
              <View style={styles.cardBox}>
                <View style={styles.rowBetween}>
                  <Text style={styles.brandHeading}>Xiaomi Mi Home</Text>
                  {settings.xiaomiLinkedCount > 0 ? (
                    <View style={styles.linkedPill}>
                      <Text style={styles.linkedPillText}>
                        {settings.xiaomiLinkedCount} equipos
                      </Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.desc}>
                  Inicia sesión una sola vez con tu cuenta Xiaomi para habilitar el control Wi‑Fi
                  directo de tus equipos Mi Home (sin copiar tokens a mano).
                </Text>

                {!xiaomiLoginUrl ? (
                  <Pressable
                    disabled={busy}
                    onPress={handleStartXiaomiQr}
                    style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color="#111315" />
                    ) : (
                      <Ionicons name="qr-code-outline" size={18} color="#111315" />
                    )}
                    <Text style={styles.primaryBtnText}>
                      Vincular Xiaomi con Acceso Directo / QR
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.qrSection}>
                    <QrCodeMatrix value={xiaomiLoginUrl} size={196} />
                    <View style={styles.waitingRow}>
                      <ActivityIndicator size="small" color={Palette.emerald} />
                      <Text style={styles.waitingText}>
                        Esperando confirmación de tu cuenta Xiaomi...
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => Linking.openURL(xiaomiLoginUrl)}
                      style={styles.primaryBtn}
                    >
                      <Ionicons name="open-outline" size={18} color="#111315" />
                      <Text style={styles.primaryBtnText}>
                        Autorizar en este celular (Cuenta Xiaomi)
                      </Text>
                    </Pressable>
                  </View>
                )}

                <Text style={[styles.label, { marginTop: 16 }]}>
                  O inicia sesión con Email / ID Xiaomi y Contraseña
                </Text>
                <TextInput
                  style={styles.input}
                  value={xiaomiEmail}
                  onChangeText={setXiaomiEmail}
                  placeholder="Email o ID de Xiaomi"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <View style={[styles.secretRow, { marginTop: 8 }]}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    value={xiaomiPassword}
                    onChangeText={setXiaomiPassword}
                    placeholder="Contraseña de Xiaomi"
                    placeholderTextColor={Palette.textMuted}
                    secureTextEntry={!showPass}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Pressable onPress={() => setShowPass((p) => !p)} style={styles.eyeBtn}>
                    <Ionicons
                      name={showPass ? 'eye-off-outline' : 'eye-outline'}
                      size={18}
                      color={Palette.textSecondary}
                    />
                  </Pressable>
                </View>

                <Pressable
                  disabled={busy}
                  onPress={handleXiaomiPassword}
                  style={styles.secondaryBtn}
                >
                  <Ionicons name="log-in-outline" size={17} color={Palette.emerald} />
                  <Text style={styles.secondaryBtnText}>Conectar Xiaomi con Contraseña</Text>
                </Pressable>
              </View>
            )}

            {/* 4. MIDEA / SMARTHOME / NETHOME PLUS */}
            {brand === 'midea' && (
              <View style={styles.cardBox}>
                <View style={styles.rowBetween}>
                  <Text style={styles.brandHeading}>Aires Midea / SmartHome</Text>
                  {settings.mideaEmail && settings.mideaPassword ? (
                    <View style={styles.linkedPill}>
                      <Text style={styles.linkedPillText}>Conectada</Text>
                    </View>
                  ) : null}
                </View>

                <Text style={styles.desc}>
                  Los aires Panavox / Gree y Midea V2 andan solos sin cuenta. Si tenés un aire Midea
                  nuevo (SmartHome / NetHome Plus), inicia sesión aquí una sola vez con tu email y
                  contraseña normal.
                </Text>

                <Text style={styles.label}>Email de SmartHome / NetHome Plus</Text>
                <TextInput
                  style={styles.input}
                  value={mideaEmail}
                  onChangeText={setMideaEmail}
                  placeholder="tuemail@ejemplo.com"
                  placeholderTextColor={Palette.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                />

                <Text style={styles.label}>Contraseña</Text>
                <View style={styles.secretRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    value={mideaPassword}
                    onChangeText={setMideaPassword}
                    placeholder="Contraseña de tu app del aire"
                    placeholderTextColor={Palette.textMuted}
                    secureTextEntry={!showPass}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Pressable onPress={() => setShowPass((p) => !p)} style={styles.eyeBtn}>
                    <Ionicons
                      name={showPass ? 'eye-off-outline' : 'eye-outline'}
                      size={18}
                      color={Palette.textSecondary}
                    />
                  </Pressable>
                </View>

                <Pressable
                  disabled={busy}
                  onPress={handleConnectMidea}
                  style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#111315" />
                  ) : (
                    <Ionicons name="snow-outline" size={18} color="#111315" />
                  )}
                  <Text style={styles.primaryBtnText}>Conectar Cuenta del Aire</Text>
                </Pressable>
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: Palette.bgElevated,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '90%',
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
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Palette.bgInput,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTabs: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 6,
  },
  brandTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: Palette.bgCard,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  brandTabActive: {
    backgroundColor: Palette.amber,
    borderColor: Palette.amber,
  },
  brandTabText: {
    color: Palette.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  brandTabTextActive: {
    color: '#111315',
    fontWeight: '800',
  },
  scroll: {
    paddingHorizontal: 16,
  },
  scrollContent: {
    paddingBottom: 26,
  },
  feedbackBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    marginBottom: 10,
  },
  feedbackText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 17,
  },
  cardBox: {
    backgroundColor: Palette.bgCard,
    borderRadius: 16,
    padding: 15,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandHeading: {
    color: Palette.textPrimary,
    fontSize: 16,
    fontWeight: '800',
  },
  linkedPill: {
    backgroundColor: Palette.emeraldSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Palette.emerald,
  },
  linkedPillText: {
    color: Palette.emerald,
    fontSize: 11,
    fontWeight: '800',
  },
  desc: {
    color: Palette.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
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
  helpToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  helpToggleText: {
    color: Palette.amber,
    fontSize: 12,
    fontWeight: '700',
  },
  helpBox: {
    marginTop: 8,
    padding: 11,
    borderRadius: 10,
    backgroundColor: Palette.bgInput,
    gap: 6,
  },
  helpStep: {
    color: Palette.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  bold: {
    color: Palette.textPrimary,
    fontWeight: '700',
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 15,
    backgroundColor: Palette.amber,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  primaryBtnText: {
    color: '#111315',
    fontSize: 13,
    fontWeight: '800',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 12,
    backgroundColor: Palette.emeraldSoft,
    borderWidth: 1,
    borderColor: Palette.emerald,
    paddingVertical: 11,
    borderRadius: 11,
  },
  secondaryBtnText: {
    color: Palette.emerald,
    fontSize: 12,
    fontWeight: '800',
  },
  qrSection: {
    marginTop: 16,
    alignItems: 'center',
  },
  waitingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  waitingText: {
    color: Palette.emerald,
    fontSize: 12,
    fontWeight: '700',
  },
  samePhoneTip: {
    width: '100%',
    marginTop: 12,
    padding: 12,
    borderRadius: 11,
    backgroundColor: Palette.bgInput,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  samePhoneTitle: {
    color: Palette.amber,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },
  samePhoneDesc: {
    color: Palette.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
});
