import { Platform } from 'react-native';
import { File as ExpoFile } from 'expo-file-system';
import * as Speech from 'expo-speech';

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let result = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b1 = bytes[i];
    const b2 = i + 1 < len ? bytes[i + 1] : 0;
    const b3 = i + 2 < len ? bytes[i + 2] : 0;

    result += BASE64_CHARS[b1 >> 2];
    result += BASE64_CHARS[((b1 & 3) << 4) | (b2 >> 4)];
    result += i + 1 < len ? BASE64_CHARS[((b2 & 15) << 2) | (b3 >> 6)] : '=';
    result += i + 2 < len ? BASE64_CHARS[b3 & 63] : '=';
  }
  return result;
}

export async function readRecordedAudioAsBase64(
  uri: string
): Promise<{ base64: string; mimeType: string }> {
  if (Platform.OS === 'web') {
    const res = await fetch(uri);
    const blob = await res.blob();
    const rawType = (blob.type || 'audio/webm').split(';')[0].trim();
    const buffer = await blob.arrayBuffer();
    return {
      base64: arrayBufferToBase64(buffer),
      mimeType: rawType || 'audio/webm',
    };
  }

  const file = new ExpoFile(uri);
  const buffer = await file.arrayBuffer();
  const lower = uri.toLowerCase();
  let mimeType = 'audio/mp4';
  if (lower.endsWith('.webm')) mimeType = 'audio/webm';
  else if (lower.endsWith('.wav')) mimeType = 'audio/wav';
  else if (lower.endsWith('.ogg')) mimeType = 'audio/ogg';
  else if (lower.endsWith('.mp3')) mimeType = 'audio/mp3';

  return {
    base64: arrayBufferToBase64(buffer),
    mimeType,
  };
}

export function speakAssistantReply(text: string, enabled: boolean): void {
  if (!enabled || !text.trim()) return;
  try {
    Speech.stop();
    const cleanText = text
      .replace(/[*_`#]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    Speech.speak(cleanText, {
      language: 'es-419',
      pitch: 1.0,
      rate: 1.03,
    });
  } catch {
    // ignore TTS error on unsupported devices
  }
}

export function stopSpeaking(): void {
  try {
    Speech.stop();
  } catch {
    // ignore
  }
}
