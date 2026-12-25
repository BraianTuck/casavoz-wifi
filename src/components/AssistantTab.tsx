import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { Ionicons } from '@expo/vector-icons';
import { AppSettings, ChatMessage, SmartDevice } from '../types/devices';
import { Palette } from '../theme/colors';
import { speakAssistantReply, stopSpeaking } from '../services/audioUtils';
import {
  checkGeminiAppInstalled,
  launchOfficialGeminiVoice,
  sendDevicesToOfficialGeminiApp,
} from '../services/geminiAppBridge';

interface AssistantTabProps {
  messages: ChatMessage[];
  devices: SmartDevice[];
  settings: AppSettings;
  busy: boolean;
  activeDevicesCount: number;
  totalDevicesCount: number;
  onSendText: (text: string, isVoice?: boolean) => Promise<void>;
}

const QUICK_PROMPTS = [
  'Prende la tele',
  'Apaga la tele',
  'Prende las luces',
  'Apaga todas las luces',
  'Sube el volumen',
  'Abre YouTube en la tele',
  'Escanear Wi‑Fi',
];

export const AssistantTab: React.FC<AssistantTabProps> = ({
  messages,
  devices,
  settings,
  busy,
  activeDevicesCount,
  totalDevicesCount,
  onSendText,
}) => {
  const [inputText, setInputText] = useState('');
  const [recognizing, setRecognizing] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [micError, setMicError] = useState<string | null>(null);
  const [geminiInstalled, setGeminiInstalled] = useState(false);
  const [bridgeNotice, setBridgeNotice] = useState<string | null>(null);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const latestTranscriptRef = useRef('');

  useEffect(() => {
    checkGeminiAppInstalled().then(setGeminiInstalled);
  }, []);

  useSpeechRecognitionEvent('start', () => {
    setRecognizing(true);
    setLiveTranscript('');
    latestTranscriptRef.current = '';
    setMicError(null);
  });

  useSpeechRecognitionEvent('end', () => {
    setRecognizing(false);
  });

  useSpeechRecognitionEvent('result', (event) => {
    const text = event.results?.[0]?.transcript || '';
    setLiveTranscript(text);
    latestTranscriptRef.current = text;
    if (event.isFinal && text.trim()) {
      setRecognizing(false);
      setLiveTranscript('');
      latestTranscriptRef.current = '';
      onSendText(text.trim(), true);
    }
  });

  useSpeechRecognitionEvent('error', (event) => {
    setRecognizing(false);
    if (event.error !== 'aborted' && event.error !== 'no-speech') {
      setMicError(
        `Micrófono (${event.error}): ${
          event.message || 'Verifica los permisos de voz en tu celular.'
        }`
      );
    }
  });

  useEffect(() => {
    if (recognizing) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1.2,
            duration: 600,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 600,
            useNativeDriver: true,
          }),
        ])
      );
      loop.start();
      return () => loop.stop();
    } else {
      pulseAnim.setValue(1);
    }
  }, [recognizing, pulseAnim]);

  useEffect(() => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
  }, [messages.length, busy]);

  const handleToggleNativeSpeech = async () => {
    if (busy) return;
    setMicError(null);
    setBridgeNotice(null);
    stopSpeaking();

    if (recognizing) {
      ExpoSpeechRecognitionModule.stop();
      return;
    }

    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        setMicError('Permiso de micrófono/voz denegado en el celular.');
        return;
      }
      ExpoSpeechRecognitionModule.start({
        lang: 'es-419',
        interimResults: true,
        maxAlternatives: 1,
        continuous: false,
      });
    } catch (err: any) {
      setMicError(
        err?.message ||
          'El reconocimiento de voz nativo requiere ejecutar la app en tu celular Android o iPhone.'
      );
    }
  };

  const handleOpenGeminiOverlay = async () => {
    stopSpeaking();
    const res = await launchOfficialGeminiVoice();
    setBridgeNotice(res.message);
  };

  const handleSendWifiToGemini = async () => {
    stopSpeaking();
    const res = await sendDevicesToOfficialGeminiApp(devices);
    setBridgeNotice(res.message);
  };

  const handleSubmitText = async () => {
    const clean = inputText.trim();
    if (!clean || busy) return;
    setInputText('');
    await onSendText(clean, false);
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Direct Official Gemini App Bridge Strip (Zero API Key!) */}
      <View style={styles.geminiBridgeBar}>
        <View style={styles.bridgeHeaderRow}>
          <View style={styles.bridgeTitleWrap}>
            <View
              style={[
                styles.liveDot,
                { backgroundColor: geminiInstalled ? Palette.emerald : Palette.sky },
              ]}
            />
            <Text style={styles.bridgeTitle}>
              {geminiInstalled
                ? 'Conectado con tu App Gemini del celular (Sin API Key)'
                : 'Puente Directo a tu App Gemini (Sin API Key)'}
            </Text>
          </View>
          <Text style={styles.countMeta}>
            {totalDevicesCount} Wi‑Fi · {activeDevicesCount} activos
          </Text>
        </View>

        <View style={styles.bridgeActions}>
          <Pressable
            id="open-gemini-voice-button"
            onPress={handleOpenGeminiOverlay}
            style={({ pressed }) => [styles.geminiPrimaryBtn, pressed && { opacity: 0.82 }]}
          >
            <Ionicons name="sparkles" size={15} color="#111315" />
            <Text style={styles.geminiPrimaryBtnText}>Abrir Gemini Voz del Cel</Text>
          </Pressable>

          <Pressable
            id="send-wifi-to-gemini-button"
            onPress={handleSendWifiToGemini}
            style={({ pressed }) => [styles.geminiSecondaryBtn, pressed && { opacity: 0.82 }]}
          >
            <Ionicons name="share-outline" size={15} color={Palette.sky} />
            <Text style={styles.geminiSecondaryBtnText}>Enviar Wi‑Fi a Gemini</Text>
          </Pressable>
        </View>
        {bridgeNotice ? <Text style={styles.bridgeNotice}>{bridgeNotice}</Text> : null}
      </View>

      {/* In-App Native On-Device Voice Control Orb */}
      <View style={styles.voiceHero}>
        <View style={styles.micContainer}>
          <Animated.View
            style={[
              styles.pulseRing,
              recognizing && styles.pulseRingActive,
              { transform: [{ scale: pulseAnim }] },
            ]}
          />
          <Pressable
            id="voice-mic-button"
            accessibilityRole="button"
            accessibilityLabel={recognizing ? 'Detener escucha' : 'Hablar orden directa'}
            onPress={handleToggleNativeSpeech}
            disabled={busy}
            style={({ pressed }) => [
              styles.micButton,
              recognizing && styles.micButtonRecording,
              busy && styles.micButtonBusy,
              pressed && { transform: [{ scale: 0.95 }] },
            ]}
          >
            {busy ? (
              <ActivityIndicator size="large" color="#111315" />
            ) : (
              <Ionicons
                name={recognizing ? 'stop' : 'mic'}
                size={32}
                color={recognizing ? '#FFFFFF' : '#111315'}
              />
            )}
          </Pressable>
        </View>

        <Text style={styles.voiceHeadline}>
          {busy
            ? 'Ejecutando orden en tu red Wi‑Fi...'
            : recognizing
            ? liveTranscript
              ? `"${liveTranscript}"`
              : 'Escuchando tu voz en español...'
            : `Voz Rápida Local (${settings.assistantName})`}
        </Text>
        <Text style={styles.voiceSubhead}>
          Usa el motor de voz nativo de tu celular gratis y sin API Keys
        </Text>

        {micError ? <Text style={styles.errorText}>{micError}</Text> : null}
      </View>

      {/* Quick Command Chips */}
      <View style={styles.chipsContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          {QUICK_PROMPTS.map((prompt) => (
            <Pressable
              key={prompt}
              disabled={busy}
              onPress={() => onSendText(prompt, false)}
              style={({ pressed }) => [styles.promptChip, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.promptChipText}>{prompt}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {/* Conversation & Device Execution Feed */}
      <ScrollView
        ref={scrollRef}
        style={styles.feed}
        contentContainerStyle={styles.feedContent}
        keyboardShouldPersistTaps="handled"
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <View
              key={msg.id}
              style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowAssistant]}
            >
              <View
                style={[
                  styles.msgBubble,
                  isUser ? styles.msgBubbleUser : styles.msgBubbleAssistant,
                ]}
              >
                <View style={styles.msgHeader}>
                  <Text style={[styles.msgAuthor, isUser && { color: '#111315' }]}>
                    {isUser ? 'Tú' : settings.assistantName}
                  </Text>
                  {msg.isVoice && (
                    <Ionicons name="mic" size={12} color={isUser ? '#111315' : Palette.amber} />
                  )}
                  {!isUser && (
                    <Pressable
                      onPress={() => speakAssistantReply(msg.text, true)}
                      hitSlop={8}
                      style={styles.replayBtn}
                    >
                      <Ionicons
                        name="volume-medium-outline"
                        size={15}
                        color={Palette.textSecondary}
                      />
                    </Pressable>
                  )}
                </View>

                <Text style={[styles.msgText, isUser && styles.msgTextUser]}>{msg.text}</Text>

                {msg.actions && msg.actions.length > 0 && (
                  <View style={styles.actionsBox}>
                    {msg.actions.map((act, idx) => (
                      <View key={`${act.deviceId}-${idx}`} style={styles.actionItem}>
                        <Ionicons
                          name={act.success ? 'checkmark-circle' : 'alert-circle'}
                          size={15}
                          color={act.success ? Palette.emerald : Palette.amber}
                        />
                        <Text
                          style={[
                            styles.actionSummary,
                            !act.success && { color: Palette.amber },
                          ]}
                        >
                          {act.summary}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>

      {/* Text Input Bar */}
      <View style={styles.inputBar}>
        <TextInput
          id="assistant-text-input"
          style={styles.textInput}
          placeholder="Escribe una orden (ej. escanear wifi, apaga luces)..."
          placeholderTextColor={Palette.textMuted}
          value={inputText}
          onChangeText={setInputText}
          onSubmitEditing={handleSubmitText}
          returnKeyType="send"
          editable={!busy}
        />
        <Pressable
          id="assistant-send-button"
          onPress={handleSubmitText}
          disabled={!inputText.trim() || busy}
          style={[styles.sendBtn, (!inputText.trim() || busy) && { opacity: 0.45 }]}
        >
          <Ionicons name="arrow-up" size={20} color="#111315" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Palette.bgPrimary,
  },
  geminiBridgeBar: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: Palette.bgElevated,
    borderBottomWidth: 1,
    borderBottomColor: Palette.borderSubtle,
    gap: 8,
  },
  bridgeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bridgeTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  bridgeTitle: {
    color: Palette.textPrimary,
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
  },
  countMeta: {
    color: Palette.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  bridgeActions: {
    flexDirection: 'row',
    gap: 8,
  },
  geminiPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Palette.sky,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  geminiPrimaryBtnText: {
    color: '#111315',
    fontSize: 12,
    fontWeight: '800',
  },
  geminiSecondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: Palette.skySoft,
    borderWidth: 1,
    borderColor: Palette.sky,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  geminiSecondaryBtnText: {
    color: Palette.sky,
    fontSize: 12,
    fontWeight: '700',
  },
  bridgeNotice: {
    color: Palette.emerald,
    fontSize: 11,
    fontWeight: '600',
  },
  voiceHero: {
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 20,
  },
  micContainer: {
    width: 86,
    height: 86,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  pulseRing: {
    position: 'absolute',
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: Palette.amberSoft,
  },
  pulseRingActive: {
    backgroundColor: Palette.coralSoft,
  },
  micButton: {
    width: 66,
    height: 66,
    borderRadius: 33,
    backgroundColor: Palette.amber,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 5,
  },
  micButtonRecording: {
    backgroundColor: Palette.coral,
  },
  micButtonBusy: {
    backgroundColor: Palette.amber,
    opacity: 0.85,
  },
  voiceHeadline: {
    color: Palette.textPrimary,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  voiceSubhead: {
    color: Palette.textMuted,
    fontSize: 12,
    marginTop: 2,
    textAlign: 'center',
  },
  errorText: {
    color: Palette.coral,
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
  },
  chipsContainer: {
    paddingBottom: 6,
  },
  chipsScroll: {
    paddingHorizontal: 14,
    gap: 8,
  },
  promptChip: {
    backgroundColor: Palette.bgCard,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  promptChipText: {
    color: Palette.textPrimary,
    fontSize: 12,
    fontWeight: '500',
  },
  feed: {
    flex: 1,
  },
  feedContent: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  msgRow: {
    flexDirection: 'row',
    width: '100%',
  },
  msgRowUser: {
    justifyContent: 'flex-end',
  },
  msgRowAssistant: {
    justifyContent: 'flex-start',
  },
  msgBubble: {
    maxWidth: '86%',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  msgBubbleUser: {
    backgroundColor: Palette.amber,
    borderBottomRightRadius: 4,
  },
  msgBubbleAssistant: {
    backgroundColor: Palette.bgCard,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    borderBottomLeftRadius: 4,
  },
  msgHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 3,
  },
  msgAuthor: {
    color: Palette.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  replayBtn: {
    marginLeft: 'auto',
  },
  msgText: {
    color: Palette.textPrimary,
    fontSize: 14,
    lineHeight: 20,
  },
  msgTextUser: {
    color: '#111315',
    fontWeight: '600',
  },
  actionsBox: {
    marginTop: 9,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
    gap: 5,
  },
  actionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionSummary: {
    color: Palette.emerald,
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: Palette.bgElevated,
    borderTopWidth: 1,
    borderTopColor: Palette.borderSubtle,
    gap: 8,
  },
  textInput: {
    flex: 1,
    backgroundColor: Palette.bgInput,
    color: Palette.textPrimary,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 14,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Palette.amber,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
