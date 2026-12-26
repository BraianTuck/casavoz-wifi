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
import { AccountBrandType, AppSettings, TuyaCloudRegion } from '../types/devices';
import { Palette } from '../theme/colors';

interface SettingsTabProps {
  settings: AppSettings;
  nativeEngineAvailable: boolean;
  smartLifeDeviceCount: number;
  onOpenBrandAccount: (brand: AccountBrandType) => void;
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
  smartLifeDeviceCount,
  onOpenBrandAccount,
  onSaveSettings,
  onSyncTuyaKeys,
  onTestHomeAssistant,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showHaToken, setShowHaToken] = useState(false);
  const [showTuyaSecret, setShowTuyaSecret] = useState(false);
  const [syncingTuya, setSyncingTuya] = useState(false);
  const [tuyaStatus, setTuyaStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingHa, setTestingHa] = useState(false);
  const [haStatus, setHaStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);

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
    setTimeout(() => setSavedBanner(false), 2600);
  };

  const handleImportTuyaDev = async () => {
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

  const smartLifeConnected = Boolean(settings.tuyaSharingSession);
  const tapoConnected = Boolean(settings.tapoEmail && settings.tapoPassword);
  const xiaomiConnected = settings.xiaomiLinkedCount > 0;
  const mideaConnected = Boolean(settings.mideaEmail && settings.mideaPassword);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Zero-Config Open Wi-Fi Info Card */}
      <View style={styles.autoCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="sparkles" size={18} color={Palette.emerald} />
          <Text style={styles.autoTitle}>Equipos que andan solos al escanear Wi‑Fi</Text>
        </View>
        <Text style={styles.autoDesc}>
          TVs Samsung, LG, Panavox, Roku, Sony y Chromecast, Aires Panavox/Gree y Midea V2, y focos o
          enchufes WiZ, Kasa, Yeelight, Shelly, Sonoff y WLED funcionan directo sin iniciar sesión.
        </Text>
      </View>

      {/* Consumer Account Linking Section (like Alexa) */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="link-outline" size={19} color={Palette.amber} />
          <Text style={styles.sectionTitle}>Vincular tus Marcas (1 sola vez)</Text>
        </View>
        <Text style={styles.sectionHelp}>
          Para marcas con app propia (Smart Life, Tapo o Xiaomi), conecta tu cuenta normal una sola
          vez igual que en Alexa. No necesitas llaves de 16 dígitos ni cuentas de programador.
        </Text>

        {/* Smart Life / Tuya */}
        <Pressable
          onPress={() => onOpenBrandAccount('smartlife')}
          style={styles.brandRow}
        >
          <View style={[styles.brandIcon, { backgroundColor: Palette.amberSoft }]}>
            <Ionicons name="flash" size={19} color={Palette.amber} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.brandName}>Smart Life / Tuya</Text>
            <Text style={styles.brandMeta}>
              {smartLifeConnected
                ? `Conectada${smartLifeDeviceCount > 0 ? ` · ${smartLifeDeviceCount} equipos listos` : ''}`
                : 'Focos, enchufes y aires Smart Life (con QR)'}
            </Text>
          </View>
          <View style={[styles.statusPill, smartLifeConnected && styles.statusPillOk]}>
            <Text style={[styles.statusPillText, smartLifeConnected && styles.statusPillTextOk]}>
              {smartLifeConnected ? 'Conectada' : 'Vincular'}
            </Text>
          </View>
        </Pressable>

        {/* TP-Link Tapo */}
        <Pressable
          onPress={() => onOpenBrandAccount('tapo')}
          style={styles.brandRow}
        >
          <View style={[styles.brandIcon, { backgroundColor: Palette.skySoft }]}>
            <Ionicons name="bulb" size={19} color={Palette.sky} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.brandName}>TP-Link Tapo</Text>
            <Text style={styles.brandMeta}>
              {tapoConnected ? settings.tapoEmail : 'Email y contraseña de tu app Tapo'}
            </Text>
          </View>
          <View style={[styles.statusPill, tapoConnected && styles.statusPillOk]}>
            <Text style={[styles.statusPillText, tapoConnected && styles.statusPillTextOk]}>
              {tapoConnected ? 'Conectada' : 'Vincular'}
            </Text>
          </View>
        </Pressable>

        {/* Xiaomi Mi Home */}
        <Pressable
          onPress={() => onOpenBrandAccount('xiaomi')}
          style={styles.brandRow}
        >
          <View style={[styles.brandIcon, { backgroundColor: Palette.emeraldSoft }]}>
            <Ionicons name="hardware-chip" size={19} color={Palette.emerald} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.brandName}>Xiaomi Mi Home</Text>
            <Text style={styles.brandMeta}>
              {xiaomiConnected
                ? `${settings.xiaomiLinkedCount} equipos sincronizados`
                : 'Focos, enchufes y equipos Xiaomi Wi‑Fi'}
            </Text>
          </View>
          <View style={[styles.statusPill, xiaomiConnected && styles.statusPillOk]}>
            <Text style={[styles.statusPillText, xiaomiConnected && styles.statusPillTextOk]}>
              {xiaomiConnected ? 'Conectada' : 'Vincular'}
            </Text>
          </View>
        </Pressable>

        {/* Midea / SmartHome / NetHome Plus */}
        <Pressable
          onPress={() => onOpenBrandAccount('midea')}
          style={styles.brandRow}
        >
          <View style={[styles.brandIcon, { backgroundColor: Palette.skySoft }]}>
            <Ionicons name="snow" size={19} color={Palette.sky} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.brandName}>Midea / SmartHome (Opcional)</Text>
            <Text style={styles.brandMeta}>
              {mideaConnected
                ? settings.mideaEmail
                : 'Solo si tu aire Midea nuevo usa SmartHome / NetHome'}
            </Text>
          </View>
          <View style={[styles.statusPill, mideaConnected && styles.statusPillOk]}>
            <Text style={[styles.statusPillText, mideaConnected && styles.statusPillTextOk]}>
              {mideaConnected ? 'Conectada' : 'Conectar'}
            </Text>
          </View>
        </Pressable>
      </View>

      {/* Voice & App Preferences */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="mic-outline" size={19} color={Palette.emerald} />
          <Text style={styles.sectionTitle}>Voz y Preferencias</Text>
        </View>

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
            <Text style={styles.switchDesc}>Confirmar en voz alta cuando prendes o apagas algo</Text>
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
              Desactivado por defecto para ver solo tus equipos Wi‑Fi reales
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

      {/* Collapsed Advanced Options (Home Assistant, Subnet, Optional Dev API) */}
      <View style={styles.sectionCard}>
        <Pressable
          onPress={() => setShowAdvanced((s) => !s)}
          style={styles.advancedHeader}
        >
          <View style={styles.sectionHeader}>
            <Ionicons name="construct-outline" size={18} color={Palette.textSecondary} />
            <Text style={styles.advancedTitle}>
              Opciones Avanzadas (Home Assistant / Red)
            </Text>
          </View>
          <Ionicons
            name={showAdvanced ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={Palette.textSecondary}
          />
        </Pressable>

        {showAdvanced && (
          <View style={{ marginTop: 10 }}>
            <Text style={styles.sectionHelp}>
              Motor de red:{' '}
              {nativeEngineAvailable
                ? 'Android Nativo activo.'
                : 'Vista previa web (instala el APK en Android para escanear tu Wi‑Fi).'}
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

            <Text style={[styles.label, { marginTop: 18 }]}>
              Home Assistant Local (Opcional)
            </Text>
            <TextInput
              style={styles.input}
              value={draft.haUrl}
              onChangeText={(v) => updateField('haUrl', v)}
              placeholder="http://192.168.1.50:8123"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={[styles.secretRow, { marginTop: 8 }]}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                value={draft.haToken}
                onChangeText={(v) => updateField('haToken', v)}
                placeholder="Token de Home Assistant"
                placeholderTextColor={Palette.textMuted}
                secureTextEntry={!showHaToken}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Pressable onPress={() => setShowHaToken((s) => !s)} style={styles.eyeBtn}>
                <Ionicons
                  name={showHaToken ? 'eye-off-outline' : 'eye-outline'}
                  size={18}
                  color={Palette.textSecondary}
                />
              </Pressable>
            </View>
            <Pressable
              disabled={testingHa}
              onPress={handleTestHa}
              style={styles.haTestBtn}
            >
              {testingHa ? (
                <ActivityIndicator size="small" color={Palette.amber} />
              ) : (
                <Ionicons name="sync-outline" size={16} color={Palette.amber} />
              )}
              <Text style={styles.haTestText}>Sincronizar Home Assistant</Text>
            </Pressable>
            {haStatus && (
              <Text
                style={{
                  color: haStatus.ok ? Palette.emerald : Palette.danger,
                  fontSize: 12,
                  marginTop: 8,
                }}
              >
                {haStatus.message}
              </Text>
            )}

            <Text style={[styles.label, { marginTop: 18 }]}>
              Tuya Cloud API (Solo usuarios avanzados · opcional)
            </Text>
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
            <TextInput
              style={[styles.input, { marginTop: 8 }]}
              value={draft.tuyaAccessId}
              onChangeText={(v) => updateField('tuyaAccessId', v)}
              placeholder="Access ID (opcional)"
              placeholderTextColor={Palette.textMuted}
              autoCapitalize="none"
            />
            <View style={[styles.secretRow, { marginTop: 8 }]}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                value={draft.tuyaAccessSecret}
                onChangeText={(v) => updateField('tuyaAccessSecret', v)}
                placeholder="Access Secret (opcional)"
                placeholderTextColor={Palette.textMuted}
                secureTextEntry={!showTuyaSecret}
                autoCapitalize="none"
              />
              <Pressable onPress={() => setShowTuyaSecret((s) => !s)} style={styles.eyeBtn}>
                <Ionicons
                  name={showTuyaSecret ? 'eye-off-outline' : 'eye-outline'}
                  size={18}
                  color={Palette.textSecondary}
                />
              </Pressable>
            </View>
            {draft.tuyaAccessId.trim() && draft.tuyaAccessSecret.trim() ? (
              <Pressable
                disabled={syncingTuya}
                onPress={handleImportTuyaDev}
                style={styles.haTestBtn}
              >
                <Text style={styles.haTestText}>Importar desde Tuya IoT</Text>
              </Pressable>
            ) : null}
            {tuyaStatus && (
              <Text
                style={{
                  color: tuyaStatus.ok ? Palette.emerald : Palette.danger,
                  fontSize: 12,
                  marginTop: 8,
                }}
              >
                {tuyaStatus.message}
              </Text>
            )}
          </View>
        )}
      </View>

      <Pressable
        id="save-settings-button"
        onPress={handleSave}
        style={({ pressed }) => [styles.saveBtn, pressed && { opacity: 0.85 }]}
      >
        <Ionicons name="checkmark-circle" size={19} color="#111315" />
        <Text style={styles.saveBtnText}>Guardar Preferencias</Text>
      </Pressable>

      {savedBanner && (
        <Text style={styles.savedFeedback}>Preferencias guardadas en tu dispositivo.</Text>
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
  autoCard: {
    backgroundColor: Palette.emeraldSoft,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: Palette.emerald,
  },
  autoTitle: {
    color: Palette.emerald,
    fontSize: 14,
    fontWeight: '800',
  },
  autoDesc: {
    color: Palette.textPrimary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 5,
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
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginTop: 12,
    padding: 12,
    borderRadius: 13,
    backgroundColor: Palette.bgCard,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  brandIcon: {
    width: 40,
    height: 40,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandName: {
    color: Palette.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  brandMeta: {
    color: Palette.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  statusPill: {
    backgroundColor: Palette.amberSoft,
    borderWidth: 1,
    borderColor: Palette.amber,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 10,
  },
  statusPillOk: {
    backgroundColor: Palette.emeraldSoft,
    borderColor: Palette.emerald,
  },
  statusPillText: {
    color: Palette.amber,
    fontSize: 11,
    fontWeight: '800',
  },
  statusPillTextOk: {
    color: Palette.emerald,
  },
  advancedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  advancedTitle: {
    color: Palette.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  regionChip: {
    backgroundColor: Palette.bgInput,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  regionChipActive: {
    backgroundColor: Palette.amberSoft,
    borderColor: Palette.amber,
  },
  regionChipText: {
    color: Palette.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  regionChipTextActive: {
    color: Palette.amber,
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
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: Palette.amberSoft,
    borderWidth: 1,
    borderColor: Palette.amber,
  },
  haTestText: {
    color: Palette.amber,
    fontSize: 12,
    fontWeight: '700',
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
