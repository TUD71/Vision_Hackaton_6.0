# Vision – Voice-First Visual Assistant

A React Native Expo app that provides real-time scene analysis, spoken descriptions, and multi-modal feedback for visual accessibility. Vision combines live camera analysis, speech recognition, and AI-powered scene understanding to deliver fast, natural responses about what's in front of you.

## Features

### Core Capabilities

- **Spoken Scene Descriptions** – Instant narration of what the camera sees
- **Person & Expression Analysis** – Identifies facial expressions, gaze direction, body language, and social cues
- **Document Reading** – Scans and reads text from labels, documents, and signs
- **Currency Identification** – Recognizes and announces currency denominations
- **Clothing & Color Descriptions** – Details about clothing, colors, and visual appearance
- **Personal Item Search** – Help locating items in your environment
- **Flashlight Control** – Voice-controlled torch activation
- **Continuous Scanning** – Real-time monitoring with brief periodic updates
- **Adjustable Response Length** – Brief, normal, or detailed explanations
- **Adjustable Speech Speed** – Slow, normal, or fast narration
- **Multi-Modal Feedback** – Haptic vibrations + visual status indicators
- **Real-Time Processing Indicators** – Clear status updates while thinking and responding

### Interaction Model

**Voice-First, Press-and-Hold Interface**
- Hold down to record your question or command
- Release to send your request
- Get spoken responses with haptic feedback
- No menus required—everything is conversation-based

### Feedback System

**Haptic Feedback (Vibration)**
- Light tap: Confirmation or soft acknowledgment
- Medium vibration: Processing initiated or mode change confirmed
- Heavy vibration: Continuous monitoring toggled or major action executed
- Double vibration: Error or warning state

**Audio Feedback**
- Subtle audio cues accompany haptic responses during processing
- Coordinated with voice responses for clear state transitions

**Visual Status Display**
- Status indicators (LISTENING, THINKING, READY, LIVE) appear on screen
- Synchronized with haptic and audio feedback

## Project Structure

```
Vision/
├── App.js                    # Main app component with core logic
├── firebaseConfig.js         # Firebase authentication setup
├── index.js                  # Entry point
├── package.json              # Dependencies and scripts
├── app.json                  # Expo configuration
├── tsconfig.json             # TypeScript config
├── babel.config.js           # Babel presets
├── metro.config.js           # Metro bundler config
├── VISION_GUIDE.md           # User-facing feature guide
├── README.md                 # This file
└── android/                  # Android native files
    └── app/
        └── src/main/         # Android app source
```

## Key Technologies

- **React Native 0.81** – Cross-platform mobile framework
- **Expo SDK 55** – Managed React Native platform
- **Firebase 12.12** – Authentication and backend services
- **Google Generative AI** – AI-powered scene analysis
- **expo-speech** – Text-to-speech narration
- **expo-speech-recognition** – Voice input capture
- **expo-haptics** – Haptic feedback
- **expo-camera** – Camera access and photo capture
- **React 19** – UI component framework

## Usage Guide

### Taking a Scene Reading

1. **Hold down** the center action button
2. Ask a question or say a command (e.g., "What's on the table?", "Read the sign")
3. **Release** to send
4. Feel the haptic feedback—the app is processing
5. Listen to the spoken response

### Continuous Monitoring

1. Say **"Start monitoring"** or activate from settings
2. The app scans the scene every few seconds
3. Hear brief updates about people, expressions, and activities
4. Say **"Stop monitoring"** to disable

### Adjusting Settings

- **Speech Speed:** Tap settings to choose slow, normal, or fast narration
- **Response Length:** Select brief, normal, or detailed explanations
- **Flashlight:** Say "Torch on" or "Torch off"

## Troubleshooting

### General Issues

**App won't start**
- Close the app completely and reopen
- Ensure you have an active internet connection
- Check that all permissions are granted (camera, microphone, location if used)

**Camera not working**
- Grant camera permission in device settings
- Restart the app
- Try restarting your device

**Speech not working**
- Grant microphone permission in device settings
- Ensure your device is not in silent/mute mode
- Check internet connection (required for speech recognition)

### Feedback Issues

**Haptic feedback not working**
- Check that device vibration is enabled in system settings
- Some devices have variable haptic intensity

**Audio cues not playing**
- Ensure device volume is not muted
- Check that system sound volume is adequate
- Restart the app

**Speech narration is choppy or delayed**
- This is normal during heavy scene analysis
- Internet latency affects response time
- Try reducing response length in settings

### Authentication Issues

**Firebase login fails**
- Verify your Firebase credentials in `.env.local`
- Ensure email/password authentication is enabled in Firebase Console
- Check internet connection

**API errors or "Daily limit exceeded"**
- Google Generative AI has daily request limits
- Wait until the next day, or upgrade your API quota in Google Cloud Console

### Device Behavior

- Vision follows your device's normal screen timeout instead of forcing the display to stay awake
- This keeps power consumption reasonable for extended use
- You can adjust screen timeout in device settings if needed

## Performance Tips

- **Keep updates concise** – Brief responses use less processing time
- **Use continuous monitoring wisely** – It runs every few seconds and uses battery
- **Close unused apps** – More RAM available for scene analysis
- **Strong internet connection** – Faster responses and more reliable API access

## Development Notes

### Build Output

- First build on Android/iOS may take 5-10 minutes
- Subsequent hot reloads are much faster
- Clear the cache if experiencing strange behavior: `npx expo start --clear`

### Firebase Emulator (Optional)

For local development without hitting Firebase production:

```bash
firebase emulators:start
```

Then configure in `firebaseConfig.js`:

```javascript
if (__DEV__) {
  connectAuthEmulator(auth, 'http://localhost:9099');
}
```

### Debugging

- Use `console.log()` and check Expo CLI output
- Enable Chrome DevTools: Press `d` in Expo CLI
- Use React Native Debugger for advanced inspection

## Contributing

This is a personal project. Modifications and improvements are welcome for your own use.

## License

MIT License – See LICENSE file for details (if included)

## Support

For issues, questions, or feature requests:
1. Check this README and VISION_GUIDE.md
2. Review error messages in Expo CLI output
3. Check Firebase Console for account/quota issues
4. Test permissions on your device

---

**Vision v1.0** – May 2026  
Built with React Native, Expo, and powered by Google Generative AI
