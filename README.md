# CasaVoz Wi‑Fi (Android · iOS) — Escáner Real + Puente App Oficial de Gemini (Sin API Key)

Aplicación móvil nativa en **React Native + Expo + Módulos Nativos Kotlin/Swift (`modules/lan-scanner`)** que escanea **todos los dispositivos reales conectados al Wi‑Fi de tu celular** y funciona **100% sin API Key de Gemini**, conectándose directamente con la **app oficial de Gemini instalada en tu teléfono** y con el motor de voz nativo del sistema.

---

## Cómo funciona sin API Key

1. **Puente Directo con tu App Oficial de Gemini (`com.google.android.apps.bard` / iOS Universal Link)**
   - **Abrir Gemini Voz del Cel**: Lanza directamente el overlay nativo de voz de tu app oficial de Gemini instalada en el teléfono (`Intent.ACTION_VOICE_COMMAND` / `ACTION_ASSIST`).
   - **Enviar Wi‑Fi a App Gemini**: Comparte en 1 toque el inventario real de equipos detectados en tu Wi‑Fi (IPs, puertos abiertos, fabricantes, modelos y estados) directo al chat de tu app oficial de Gemini.
   - **Control por voz directo desde "Hey Google / App Gemini"**: Incluye guía paso a paso integrada para exponer tu **Home Assistant** vía **Matter Local** (`Home Assistant Matter Hub`) hacia la extensión **Google Home** de tu app oficial de Gemini (100% gratis, por red local, sin suscripciones ni API Keys).

2. **Voz Rápida Local dentro de CasaVoz (`expo-speech-recognition` + `expo-speech`)**
   - Usa el motor de reconocimiento de voz nativo integrado en tu Android (Google Speech Services) o iPhone (Apple Speech) **sin API Keys ni costos**, transcribiendo tu voz en español en tiempo real y respondiendo por altavoz.

3. **Escáner Nativo de Red Wi‑Fi Real (`modules/lan-scanner`)**
   - **mDNS / Bonjour (`NsdManager` con `MulticastLock`)**: Descubre Chromecast, Google Nest, Home Assistant, Shelly, Apple HomeKit, Matter, Philips Hue, ESPHome, AirPlay e impresoras.
   - **SSDP / UPnP Multicast (`239.255.255.250:1900`)**: Descubre Smart TVs Samsung (Tizen), LG (WebOS), Sony Bravia, Roku, routers y equipos DLNA leyendo su descriptor XML real.
   - **Barrido Paralelo Nativo (48 hilos TCP + ICMP en `.1`..`.254`)**: Detecta focos y enchufes **Tuya / Smart Life** (`:6668`), **TP-Link Tapo / Kasa** (`:9999`, `:20002`), **Roku** (`:8060`), **Chromecast** (`:8008/:8009`), **Sonos** (`:1400`), **Home Assistant** (`:8123`), cámaras IP (`:554`), PCs (`:445`) e iPhones (`:62078`).

---

## Cómo instalarla en tu celular para escanear tu Wi‑Fi real

> **Importante**: Como el escáner mDNS/SSDP/TCP usa código nativo en Kotlin (`LanScannerModule.kt`) y Swift (`LanScannerModule.swift`), debes compilar la app nativa (Development Build o APK) en lugar de usar Expo Go estándar:

### En Android (Generar o instalar APK nativo)
```bash
npm install
npx expo run:android
# O para generar un APK instalable en la nube con EAS:
npx eas-cli build -p android --profile preview
```

### En iPhone (iOS)
```bash
npm install
npx expo run:ios --device
# O con EAS Build:
npx eas-cli build -p ios --profile preview
```
