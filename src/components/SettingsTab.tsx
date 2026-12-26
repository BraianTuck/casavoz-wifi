import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppSettings, TuyaCloudRegion } from '../types/devices';
import { Palette } from '../theme/colors';

interface SettingsTabProps {
  settings: AppSettings;
  nativeEngineAvailable: boolean;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onSyncTuyaKeys: (
    accessId: string,
    accessSecret: string,
    region: TuyaCloudRegion
  ) => Promise<{ ok: boolean; message: string }>;
  onTestHomeAssistant: (
    url: string,
    token: string
  ) => Promise<{ ok: boolean; message: string }>;
}

const TUYA_REGIONS: Array<{ id: TuyaCloudRegion; label: string }> = [
  { id: 'us', label: 'América (US)' },
  { id: 'eu', label: 'Europa (EU)' },
  { id: 'cn', label: 'China (CN)' },
  { id: 'in', label: 'India (IN)' },
];

export const SettingsTab: React.FC<SettingsTabProps> = ({
  settings,
  nativeEngineAvailable,
  onSaveSettings,
  onSyncTuyaKeys,
  onTestHomeAssistant,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showTapoPass, setShowTapoPass] = useState(false);
  const [showTuyaSecret, setShowTuyaSecret] = useState(false);
  const [showHaToken, setShowHaToken] = useState(false);
  const [syncingTuya, setSyncingTuya] = useState(false);
  const [tuyaStatus, setTuyaStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingHa, setTestingHa] = useState(false);
  const [haStatus, setHaStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);
  const [showTuyaGuide, setShowTuyaGuide] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const updateField = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setSavedBanner(false);
  };

  const handleSave = async () => {
    await onSaveSettings(draft);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2800);
  };

  const handleImportTuya = async () => {
    setSyncingTuya(true);
    setTuyaStatus(null);
    try {
      await onSaveSettings(draft);
      const res = await onSyncTuyaKeys(
        draft.tuyaAccessId,
        draft.tuyaAccessSecret,
        draft.tuyaRegion || 'us'
      );
      setTuyaStatus(res);
    } finally {
      setSyncingTuya(false);
    }
  };

  const handleTestHa = async () => {
    setTestingHa(true);
    setHaStatus(null);
    try {
      await onSaveSettings(draft);
      const res = await onTestHomeAssistant(draft.haUrl, draft.haToken);
      setHaStatus(res);
    } finally {
      setTestingHa(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Section 1: TP-Link Tapo Global Account (Local Wi-Fi KLAP / Passthrough) */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="key-outline" size={19} color={Palette.amber} />
          <Text style={styles.sectionTitle}>Cuenta TP-Link Tapo (Control Local)</Text>
        </View>
        <Text style={styles.sectionHelp}>
          Ingresa el email y contraseña de tu app Tapo una sola vez aquí. CasaVoz controlará todos
          tus focos y enchufes Tapo directo por tu Wi‑Fi (KLAP v2/v1 y Passthrough) sin salir de
          esta app.
        </Text>

        <Text style={styles.label}>Email de cuenta Tapo / TP-Link</Text>
        <TextInput
          style={styles.input}
          value={draft.tapoEmail}
          onChangeText={(v) => updateField('tapoEmail', v)}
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
            value={draft.tapoPassword}
            onChangeText={(v) => updateField('tapoPassword', v)}
            placeholder="Contraseña de tu cuenta Tapo"
            placeholderTextColor={Palette.textMuted}
            secureTextEntry={!showTapoPass}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Pressable onPress={() => setShowTapoPass((s) => !s)} style={styles.eyeBtn}>
            <Ionicons
              name={showTapoPass ? 'eye-off-outline' : 'eye-outline'}
              size={19}
              color={Palette.textSecondary}
            />
          </Pressable>
        </View>
      </View>

      {/* Section 2: Smart Life / Tuya Local Keys & Tuya IoT Auto-Import */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="flash-outline" size={19} color={Palette.emerald} />
          <Text style={styles.sectionTitle}>Smart Life / Tuya (Claves en CasaVoz)</Text>
        </View>
        <Text style={styles.sectionHelp}>
          Puedes pegar la <Text style={styles.bold}>Local Key (16 caracteres)</Text> directamente en
          cada tarjeta de la pestaña Red Wi‑Fi, o ingresar aquí tu Access ID y Secret de Tuya IoT
          para importar automáticamente todos tus equipos y sus Local Keys en un toque.
        </Text>

        <Text style={styles.label}>Región del Servidor Tuya / Smart Life</Text>
        <View style={styles.chipsRow}>
          {TUYA_REGIONS.map((r) => {
            const active = (draft.tuyaRegion || 'us') === r.id;
            return (
              <Pressable
                key={r.id}
                onPress={() => updateField('tuyaRegion', r.id)}
                style={[styles.regionChip, active && styles.regionChipActive]}
              >
                <Text style={[styles.regionChipText, active && styles.regionChipTextActive]}>
                  {r.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.label}>Tuya IoT Access ID / Client ID</Text>
        <TextInput
          style={styles.input}
          value={draft.tuyaAccessId}
          onChangeText={(v) => updateField('tuyaAccessId', v)}
          placeholder="Access ID de iot.tuya.com"
          placeholderTextColor={Palette.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
        />

        <Text style={styles.label}>Tuya IoT Access Secret / Client Secret</Text>
        <View style={styles.secretRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            value={draft.tuyaAccessSecret}
            onChangeText={(v) => updateField('tuyaAccessSecret', v)}
            placeholder="Access Secret de iot.tuya.com"
            placeholderTextColor={Palette.textMuted}
            secureTextEntry={!showTuyaSecret}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Pressable onPress={() => setShowTuyaSecret((s) => !s)} style={styles.eyeBtn}>
            <Ionicons
              name={showTuyaSecret ? 'eye-off-outline' : 'eye-outline'}
              size={19}
              color={Palette.textSecondary}
            />
          </Pressable>
        </View>

        <Pressable
          disabled={syncingTuya}
          onPress={handleImportTuya}
          style={({ pressed }) => [styles.tuyaSyncBtn, pressed && { opacity: 0.82 }]}
        >
          {syncingTuya ? (
            <ActivityIndicator size="small" color="#111315" />
          ) : (
            <Ionicons name="cloud-download-outline" size={18} color="#111315" />
          )}
          <Text style={styles.tuyaSyncBtnText}>Importar Equipos y Local Keys de Tuya</Text>
        </Pressable>

        {tuyaStatus && (
          <View
            style={[
              styles.statusBox,
              { backgroundColor: tuyaStatus.ok ? Palette.emeraldSoft : Palette.dangerSoft },
            ]}
          >
            <Text
              style={{
                color: tuyaStatus.ok ? Palette.emerald : Palette.danger,
                fontSize: 12,
                fontWeight: '600',
              }}
            >
              {tuyaStatus.message}
            </Text>
          </View>
        )}

        <Pressable
          onPress={() => setShowTuyaGuide((prev) => !prev)}
          style={styles.guideToggle}
        >
          <Text style={styles.guideToggleText}>
            ¿Cómo sacar el Access ID o las Local Keys de Smart Life?
          </Text>
          <Ionicons
            name={showTuyaGuide ? 'chevron-up' : 'chevron-down'}
            size={17}
            color={Palette.amber}
          />
        </Pressable>

        {showTuyaGuide && (
          <View style={styles.guideBody}>
            <Text style={styles.guideStep}>
              1. Entra gratis a <Text style={styles.bold}>iot.tuya.com</Text> → Cloud → Create Cloud
              Project (elige Data Center <Text style={styles.bold}>Western America</Text> para
              Uruguay / Argentina).
            </Text>
            <Text style={styles.guideStep}>
              2. En la pestaña <Text style={styles.bold}>Devices → Link Tuya App Account</Text>,
              escanea el QR desde tu app <Text style={styles.bold}>Smart Life</Text> (Yo → ícono de
              escáner arriba a la derecha).
            </Text>
            <Text style={styles.guideStep}>
              3. Copia el <Text style={styles.bold}>Access ID</Text> y{' '}
              <Text style={styles.bold}>Access Secret</Text> de Overview, pégalos arriba y toca{' '}
              <Text style={styles.bold}>Importar Equipos y Local Keys</Text>. CasaVoz guardará todas
              las claves para prender y apagar directo en esta app.
            </Text>
          </View>
        )}
      </View>

      {/* Section 3: Home Assistant Local Hub */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="home-outline" size={19} color={Palette.sky} />
          <Text style={styles.sectionTitle}>Home Assistant Local (Opcional)</Text>
        </View>
        <Text style={styles.sectionHelp}>
          Si tienes un servidor Home Assistant en tu Wi‑Fi (:8123), ingresa su URL y Token para
          controlar también todas sus entidades desde CasaVoz.
        </Text>

        <Text style={styles.label}>URL Local de Home Assistant</Text>
        <TextInput
          id="ha-url-input"
          style={styles.input}
          value={draft.haUrl}
          onChangeText={(v) => updateField('haUrl', v)}
          placeholder="http://192.168.1.50:8123"
          placeholderTextColor={Palette.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
        />

        <Text style={styles.label}>Token de Acceso de Home Assistant</Text>
        <View style={styles.secretRow}>
          <TextInput
            id="ha-token-input"
            style={[styles.input, { flex: 1 }]}
            value={draft.haToken}
            onChangeText={(v) => updateField('haToken', v)}
            placeholder="Perfil de Home Assistant -> Seguridad -> Crear Token"
            placeholderTextColor={Palette.textMuted}
            secureTextEntry={!showHaToken}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Pressable onPress={() => setShowHaToken((s) => !s)} style={styles.eyeBtn}>
            <Ionicons
              name={showHaToken ? 'eye-off-outline' : 'eye-outline'}
              size={19}
              color={Palette.textSecondary}
            />
          </Pressable>
        </View>

        <Pressable
          disabled={testingHa}
          onPress={handleTestHa}
          style={({ pressed }) => [styles.haTestBtn, pressed && { opacity: 0.8 }]}
        >
          {testingHa ? (
            <ActivityIndicator size="small" color={Palette.amber} />
          ) : (
            <Ionicons name="sync-outline" size={17} color={Palette.amber} />
          )}
          <Text style={styles.haTestText}>Probar y Sincronizar Home Assistant</Text>
        </Pressable>

        {haStatus && (
          <View
            style={[
              styles.statusBox,
              { backgroundColor: haStatus.ok ? Palette.emeraldSoft : Palette.dangerSoft },
            ]}
          >
            <Text
              style={{
                color: haStatus.ok ? Palette.emerald : Palette.danger,
                fontSize: 12,
                fontWeight: '600',
              }}
            >
              {haStatus.message}
            </Text>
          </View>
        )}
      </View>

      {/* Section 4: Native Wi-Fi Engine & Voice Preferences */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="wifi-outline" size={19} color={Palette.emerald} />
          <Text style={styles.sectionTitle}>Escáner Wi‑Fi Real y Voz</Text>
        </View>

        <Text style={styles.sectionHelp}>
          Estado del motor de red:{' '}
          {nativeEngineAvailable
            ? 'Nativo Android activo (TCP + ICMP + UDP + KLAP + Tuya v3.1-v3.5 + Midea + Gree).'
            : 'Modo Web (instala el APK en tu celular Android para control local completo).'}
        </Text>

        <Text style={styles.label}>Subred Wi‑Fi (/24)</Text>
        <TextInput
          style={styles.input}
          value={draft.subnetPrefix}
          onChangeText={(v) => updateField('subnetPrefix', v)}
          placeholder="192.168.1"
          placeholderTextColor={Palette.textMuted}
          keyboardType="numbers-and-punctuation"
        />

        <Text style={styles.label}>Nombre del Asistente de Voz</Text>
        <TextInput
          style={styles.input}
          value={draft.assistantName}
          onChangeText={(v) => updateField('assistantName', v)}
          placeholder="Nova"
          placeholderTextColor={Palette.textMuted}
        />

        <View style={styles.switchRow}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={styles.switchTitle}>Respuesta Hablada (TTS)</Text>
            <Text style={styles.switchDesc}>Confirmar acciones hablando por el altavoz</Text>
          </View>
          <Switch
            value={draft.ttsEnabled}
            onValueChange={(v) => updateField('ttsEnabled', v)}
            trackColor={{ false: Palette.bgInput, true: Palette.amber }}
            thumbColor="#FFFFFF"
          />
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={styles.switchTitle}>Mostrar Dispositivos de Prueba (Demo)</Text>
            <Text style={styles.switchDesc}>
              Desactivado por defecto para mostrar solo tus equipos Wi‑Fi reales
            </Text>
          </View>
          <Switch
            value={draft.demoMode}
            onValueChange={(v) => updateField('demoMode', v)}
            trackColor={{ false: Palette.bgInput, true: Palette.emerald }}
            thumbColor="#FFFFFF"
          />
        </View>
      </View>

      <Pressable
        id="save-settings-button"
        onPress={handleSave}
        style={({ pressed }) => [styles.saveBtn, pressed && { opacity: 0.85 }]}
      >
        <Ionicons name="checkmark-circle" size={19} color="#111315" />
        <Text style={styles.saveBtnText}>Guardar Claves y Ajustes</Text>
      </Pressable>

      {savedBanner && (
        <Text style={styles.savedFeedback}>Claves y ajustes guardados de forma segura.</Text>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Palette.bgPrimary,
  },
  content: {
    padding: 14,
    paddingBottom: 36,
    gap: 14,
  },
  sectionCard: {
    backgroundColor: Palette.bgElevated,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    color: Palette.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  sectionHelp: {
    color: Palette.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  regionChip: {
    backgroundColor: Palette.bgInput,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  regionChipActive: {
    backgroundColor: Palette.amberSoft,
    borderColor: Palette.amber,
  },
  regionChipText: {
    color: Palette.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  regionChipTextActive: {
    color: Palette.amber,
    fontWeight: '700',
  },
  tuyaSyncBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 14,
    backgroundColor: Palette.emerald,
    paddingVertical: 11,
    borderRadius: 11,
  },
  tuyaSyncBtnText: {
    color: '#111315',
    fontSize: 13,
    fontWeight: '800',
  },
  guideToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
    gap: 8,
  },
  guideToggleText: {
    color: Palette.amber,
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  guideBody: {
    marginTop: 10,
    padding: 12,
    borderRadius: 11,
    backgroundColor: Palette.bgInput,
    gap: 8,
  },
  guideStep: {
    color: Palette.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  bold: {
    color: Palette.textPrimary,
    fontWeight: '700',
  },
  label: {
    color: Palette.textSecondary,
    fontSize: 12,
    fontWeight: '600',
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
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
  },
  switchTitle: {
    color: Palette.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  switchDesc: {
    color: Palette.textSecondary,
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  haTestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 14,
    paddingVertical: 11,
    borderRadius: 11,
    backgroundColor: Palette.amberSoft,
    borderWidth: 1,
    borderColor: Palette.amber,
  },
  haTestText: {
    color: Palette.amber,
    fontSize: 13,
    fontWeight: '700',
  },
  statusBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.amber,
    paddingVertical: 14,
    borderRadius: 14,
    gap: 8,
  },
  saveBtnText: {
    color: '#111315',
    fontSize: 15,
    fontWeight: '800',
  },
  savedFeedback: {
    color: Palette.emerald,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
});
