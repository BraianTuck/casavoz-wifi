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
import { AppSettings } from '../types/devices';
import { Palette } from '../theme/colors';
import {
  checkGeminiAppInstalled,
  launchOfficialGeminiVoice,
} from '../services/geminiAppBridge';

interface SettingsTabProps {
  settings: AppSettings;
  nativeEngineAvailable: boolean;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onTestHomeAssistant: (
    url: string,
    token: string
  ) => Promise<{ ok: boolean; message: string }>;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  settings,
  nativeEngineAvailable,
  onSaveSettings,
  onTestHomeAssistant,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showHaToken, setShowHaToken] = useState(false);
  const [testingHa, setTestingHa] = useState(false);
  const [haStatus, setHaStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);
  const [geminiDetected, setGeminiDetected] = useState(false);
  const [showMatterGuide, setShowMatterGuide] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    checkGeminiAppInstalled().then(setGeminiDetected);
  }, []);

  const updateField = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setSavedBanner(false);
  };

  const handleSave = async () => {
    await onSaveSettings(draft);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2800);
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
      {/* Section 1: Direct Connection to Installed Official Gemini Mobile App (Zero API Key) */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="sparkles" size={19} color={Palette.sky} />
          <Text style={styles.sectionTitle}>Tu App Oficial de Gemini (Sin API Key)</Text>
        </View>
        <Text style={styles.sectionHelp}>
          Esta app NO usa ni pide API Keys de Gemini. Se comunica directamente con la app oficial de
          Gemini instalada en tu celular y con el motor de voz nativo de tu teléfono.
        </Text>

        <View style={styles.badgeBox}>
          <Ionicons
            name={geminiDetected ? 'checkmark-circle' : 'information-circle'}
            size={18}
            color={geminiDetected ? Palette.emerald : Palette.sky}
          />
          <Text style={styles.badgeBoxText}>
            {geminiDetected
              ? 'App oficial Google Gemini detectada en este Android (Intents directos activos).'
              : 'En tu celular Android o iPhone se abrirá directamente tu app oficial de Gemini.'}
          </Text>
        </View>

        <Pressable
          onPress={() => launchOfficialGeminiVoice()}
          style={({ pressed }) => [styles.testGeminiBtn, pressed && { opacity: 0.82 }]}
        >
          <Ionicons name="mic-outline" size={18} color="#111315" />
          <Text style={styles.testGeminiBtnText}>Probar abrir Gemini Voz de mi celular</Text>
        </Pressable>

        <Pressable
          onPress={() => setShowMatterGuide((prev) => !prev)}
          style={styles.guideToggle}
        >
          <Text style={styles.guideToggleText}>
            ¿Cómo controlar tus luces directo desde &ldquo;Hey Google / App Gemini&rdquo; sin API Key?
          </Text>
          <Ionicons
            name={showMatterGuide ? 'chevron-up' : 'chevron-down'}
            size={17}
            color={Palette.amber}
          />
        </Pressable>

        {showMatterGuide && (
          <View style={styles.guideBody}>
            <Text style={styles.guideStep}>
              1. En tu <Text style={styles.bold}>App Oficial de Gemini</Text>, toca tu foto de
              perfil → <Text style={styles.bold}>Apps conectadas (Extensiones)</Text> → activa{' '}
              <Text style={styles.bold}>Google Home</Text>.
            </Text>
            <Text style={styles.guideStep}>
              2. En tu <Text style={styles.bold}>Home Assistant</Text>, instala el add-on gratuito{' '}
              <Text style={styles.bold}>Home Assistant Matter Hub</Text>: expone todos tus focos
              (Tuya, Tapo, Shelly, Hue), TVs y aires por tu red Wi‑Fi local como un puente Matter
              (sin pagar suscripción Nabu Casa ni crear API keys).
            </Text>
            <Text style={styles.guideStep}>
              3. Escanea el QR Matter desde <Text style={styles.bold}>Google Home</Text> en tu cel.
              ¡Listo! Cuando abras el overlay de <Text style={styles.bold}>Gemini Voz</Text> desde
              CasaVoz o digas &ldquo;Hey Google&rdquo;, tu app de Gemini controlará toda tu casa
              directamente.
            </Text>
          </View>
        )}
      </View>

      {/* Section 2: Home Assistant Local Hub */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="home-outline" size={19} color={Palette.amber} />
          <Text style={styles.sectionTitle}>Home Assistant en tu Wi‑Fi</Text>
        </View>
        <Text style={styles.sectionHelp}>
          Conecta tu Home Assistant local para ver todos los equipos del router y controlarlos
          desde CasaVoz. Si el escáner Wi‑Fi detecta tu hub en el puerto 8123, puedes tocar
          &ldquo;Vincular&rdquo; para completar la IP automáticamente.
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

      {/* Section 3: Native Wi-Fi Engine & Voice Preferences */}
      <View style={styles.sectionCard}>
        <View style={styles.sectionHeader}>
          <Ionicons name="wifi-outline" size={19} color={Palette.emerald} />
          <Text style={styles.sectionTitle}>Escáner Wi‑Fi Real y Voz</Text>
        </View>

        <Text style={styles.sectionHelp}>
          Estado del motor de red:{' '}
          {nativeEngineAvailable
            ? 'Nativo Kotlin/Swift activo (mDNS + SSDP UPnP + 15 puertos TCP/ICMP).'
            : 'Modo Web/Expo Go (instala el APK nativo para escaneo mDNS/SSDP completo).'}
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

        <Text style={styles.label}>Nombre de Voz Local</Text>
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
        <Text style={styles.saveBtnText}>Guardar Ajustes</Text>
      </Pressable>

      {savedBanner && (
        <Text style={styles.savedFeedback}>Ajustes guardados en el dispositivo.</Text>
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
  badgeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    padding: 11,
    borderRadius: 11,
    backgroundColor: Palette.bgInput,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  badgeBoxText: {
    color: Palette.textPrimary,
    fontSize: 12,
    lineHeight: 17,
    flex: 1,
  },
  testGeminiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 12,
    backgroundColor: Palette.sky,
    paddingVertical: 11,
    borderRadius: 11,
  },
  testGeminiBtnText: {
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
