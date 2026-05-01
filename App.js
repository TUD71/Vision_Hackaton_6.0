import React, { useEffect, useRef, useState, useCallback } from 'react';
import { StyleSheet, View, TouchableOpacity, Animated, StatusBar, Text, TextInput, Platform, Dimensions, KeyboardAvoidingView, TouchableWithoutFeedback, Keyboard, ScrollView, AppState } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { GoogleGenAI } from "@google/genai";
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { Eye, Mic, ShieldAlert, CheckCircle2, Settings, X, LogOut, Sliders, Zap, Lightbulb } from 'lucide-react-native';
import { auth, createUserWithEmailAndPassword, signInWithEmailAndPassword, onAuthStateChanged, signOut, sendPasswordResetEmail } from './firebaseConfig';

const { width: SCREEN_W } = Dimensions.get('window');
const SETTINGS_WIDTH = SCREEN_W * 0.7;

const THEME = {
  bg: '#000000',
  accent: '#FFFFFF',
  inputBg: '#121212',
  radius: 28,
  font: Platform.OS === 'ios' ? 'ui-rounded' : 'sans-serif-medium',
  splashFont: Platform.OS === 'ios' ? 'AvenirNext-Heavy' : 'sans-serif-black',
  gradient: ['#4FACFE', '#00F2FE'],
  gradientAlt: ['#8E2DE2', '#4A00E0'],
};

const apiKey = process.env.EXPO_PUBLIC_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
const genAI = new GoogleGenAI({ apiKey: apiKey });

function extractGeminiText(resp) {
  try {
    if (!resp) return '';

    if (typeof resp.text === 'string') return resp.text;
    if (typeof resp.text === 'function') return resp.text();

    const inner = resp.response;
    if (typeof inner?.text === 'string') return inner.text;
    if (typeof inner?.text === 'function') return inner.text();

    const candidates = resp.candidates || inner?.candidates;
    if (Array.isArray(candidates)) {
      const texts = [];
      for (const cand of candidates) {
        const parts = cand?.content?.parts;
        if (Array.isArray(parts)) {
          for (const p of parts) {
            if (typeof p?.text === 'string' && p.text.trim().length > 0) {
              texts.push(p.text.trim());
            }
          }
        }
      }
      if (texts.length > 0) return texts.join(' ');
    }
  } catch (_) {}

  return '';
}

const RETRY_CONFIG = { maxRetries: 3, baseDelayMs: 2000 };
let lastRequestTimestamp = 0;
const MIN_REQUEST_GAP_MS = 1500;

async function callGeminiWithRetry(requestFn, retries = RETRY_CONFIG.maxRetries) {
  const now = Date.now();
  const elapsed = now - lastRequestTimestamp;
  if (elapsed < MIN_REQUEST_GAP_MS) {
    await new Promise(r => setTimeout(r, MIN_REQUEST_GAP_MS - elapsed));
  }
  lastRequestTimestamp = Date.now();

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await requestFn();
    } catch (err) {
      const is429 = err?.status === 429
        || err?.message?.includes('429')
        || err?.message?.includes('RESOURCE_EXHAUSTED')
        || err?.message?.includes('quota');

      if (is429) {
        const isDailyLimit = err?.message?.includes('RequestsPerDay') || err?.message?.includes('daily');

        if (isDailyLimit) {
          console.error("[Vision] Daily Quota Exhausted. Retries stopped.");
          throw new Error("DAILY_QUOTA_EXHAUSTED");
        }

        if (attempt < retries) {
          let delayMs = RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt);
          const retryMatch = err?.message?.match(/retry in ([\d.]+)s/i);
          if (retryMatch) {
            delayMs = Math.max(delayMs, parseFloat(retryMatch[1]) * 1000 + 500);
          }
          console.warn(`[Vision] Rate limited (RPM). Retrying in ${(delayMs / 1000).toFixed(1)}s (attempt ${attempt + 1}/${retries})`);
          await new Promise(r => setTimeout(r, delayMs));
          continue;
        }
      }
      throw err;
    }
  }
}

const ONBOARDING_STEPS = [
  {
    title: 'Vision',
    narration: 'Welcome to Vision. I provide spoken situational guidance about your nearby surroundings, including people, objects, text, and spatial layout.',
    icon: 'Eye',
  },
  {
    title: 'Tactile Interface',
    narration: 'To ask a question, press and hold anywhere on the screen, speak clearly, then release. You can say quick commands like continuous monitoring, daily mode, flashlight on, or stop.',
    icon: 'Mic',
  },
  {
    title: 'Smart Assistance',
    narration: 'Continuous monitoring emphasizes expressions, gaze direction, and body language. Daily mode emphasizes labels, documents, products, currency, and personal item searches nearby.',
    icon: 'Lightbulb',
  },
  {
    title: 'Settings',
    narration: 'Open Settings from the gear icon anytime. You can adjust response detail level and scan interval. Use shorter intervals for faster updates, or longer intervals for fewer interruptions.',
    icon: 'Settings',
  },
  {
    title: 'Begin Journey',
    narration: 'You are ready. Tap anywhere to continue to login and start using Vision today.',
    icon: 'CheckCircle2',
  },
];

const MODES = {
  DAILY: 'DAILY',
};

const CMD_REGEX = /\[\[CMD:(\w+)\]\]/g;
const ASK_REGEX = /\[\[ASK:(\w+)\]\]/g;

function detectIntent(text) {
  if (!text || text.trim().length === 0) return { intent: 'NATURAL_QUESTION' };
  const lower = text.toLowerCase().trim();

  // Social mode removed; use continuous scanning instead.
  if (/(daily|autonomy)\s*mode/.test(lower)) return { intent: 'SWITCH_MODE', mode: MODES.DAILY };

  if (/^(yes|yeah|confirm|do it|go ahead|sure|ok|okay)$/.test(lower)) return { intent: 'CONFIRM' };
  if (/^(no|cancel|stop|deny|nevermind|never mind)$/.test(lower)) return { intent: 'DENY' };

  if (/(log\s*out|sign\s*out)/.test(lower)) return { intent: 'LOGOUT' };

  if (/(speech\s*rate|vocal)/.test(lower)) return { intent: 'SPEECH_RATE_DIALOG' };

  if (/(expression|emotion|feeling|mood|skeptical|happy|sad|angry)/.test(lower)) return { intent: 'SOCIAL_EXPRESSION' };
  if (/(looking at me|gaze|staring|watching me|eye contact)/.test(lower)) return { intent: 'SOCIAL_GAZE' };
  if (/(body language|gesture|nodding|shrugging|pointing|posture)/.test(lower)) return { intent: 'SOCIAL_BODY' };
  if (/(who is|recognize|identify.*person|face)/.test(lower)) return { intent: 'SOCIAL_IDENTIFY' };
  if (/(how many people|group|crowd|people.*room|layout.*people)/.test(lower)) return { intent: 'SOCIAL_GROUP' };



  if (/(scan.*document|read.*document|frame.*document|paper|page)/.test(lower)) return { intent: 'DAILY_DOCUMENT' };
  if (/(find my|where.*my|locate.*my|search.*for)/.test(lower)) {
    const match = lower.match(/(?:find my|where.*my|locate.*my|search.*for)\s+(.+)/);
    return { intent: 'DAILY_FINDMY', target: match ? match[1] : 'item' };
  }
  if (/(label|product|grocery|ingredient|expire|nutrition|package)/.test(lower)) return { intent: 'DAILY_LABEL' };
  if (/(currency|money|bill|denomination|dollar|euro|cash|how much.*worth)/.test(lower)) return { intent: 'DAILY_CURRENCY' };
  if (/(color|pattern|outfit|wearing|stripe|fabric|texture|match.*cloth)/.test(lower)) return { intent: 'DAILY_COLOR' };


  if (/(continuous|keep.*scanning|watch.*continuously|monitor)/.test(lower)) return { intent: 'CONTINUOUS_TOGGLE' };
  if (/^(stop|cancel|never\s*mind)$/.test(lower)) return { intent: 'STOP' };

  if (/(turn on.*light|flashlight on|torch on)/.test(lower)) return { intent: 'TORCH_ON' };
  if (/(turn off.*light|flashlight off|torch off)/.test(lower)) return { intent: 'TORCH_OFF' };

  if (/^(slow|slower)$/.test(lower) || /(slow.*speech|slow.*rate|slow down)/.test(lower)) return { intent: 'SPEECH_SLOW' };
  if (/^(normal|medium|default)$/.test(lower) || /(normal.*speech|normal.*rate|medium.*speech)/.test(lower)) return { intent: 'SPEECH_NORMAL' };
  if (/^(fast|faster)$/.test(lower) || /(fast.*speech|fast.*rate|speed.*up)/.test(lower)) return { intent: 'SPEECH_FAST' };

  return { intent: 'NATURAL_QUESTION' };
}

function buildPrompt(intent, userText, currentMode, findTarget, responseLength = 'normal', isContinuous = false) {
  const baseRules = `You are a warm, calm, and highly efficient voice assistant designed for visually impaired users. You are genuinely caring and always prioritise the user's safety and confidence. 
  
  CRITICAL: 
  1. IMAGE ANALYSIS: Only describe the image if it is relevant to the user's question or if they asked for a description. If the question is general (e.g., "What time is it?"), answer it directly.
  2. SPATIAL CLARITY: Describe positions using left, right, center, near, far.
  3. FORMATTING: Never use special symbols, markdown, formatting, or emojis. Use only standard punctuation.
  4. RESPONSE LENGTH: ${responseLength === 'brief' ? 'Keep responses very short and direct, under 2 sentences.' : responseLength === 'detailed' ? 'Provide thorough and detailed explanations with rich context.' : 'Provide balanced, moderate-length responses.'}`;

  const systemCmdInfo = `
You may embed silent system commands in your response using special syntax. The user will NEVER hear these — they are parsed and executed by the app.
Available immediate commands (use ONLY for genuine physical danger):
  [[CMD:HAPTIC_WARNING]] - Strong vibration pulse for immediate danger
  [[CMD:HAPTIC_LIGHT]]   - Gentle vibration for soft attention
Available permission-required commands (user must say "yes" to confirm):
  [[ASK:TORCH_ON]]      - Request to turn on flashlight
  [[ASK:TORCH_OFF]]     - Request to turn off flashlight
  [[ASK:CONTINUOUS_ON]] - Request to start continuous monitoring
  [[ASK:CONTINUOUS_OFF]]- Request to stop continuous monitoring
When using [[ASK:...]], you MUST phrase your spoken response as a question asking the user for permission. Example: "It is quite dark here. Would you like me to turn on the flashlight? [[ASK:TORCH_ON]]"
IMPORTANT: Never spam commands. Use [[CMD:HAPTIC_WARNING]] only for real, immediate physical danger.`;

  switch (intent) {
    case 'SOCIAL_EXPRESSION':
      return `Analyze the people visible in this image for micro-expressions and emotional cues. Describe subtle emotional shifts you detect, such as "They look skeptical," "They are smiling genuinely," or "Their brow is slightly furrowed suggesting concern." If multiple people are visible, describe the most prominent first, then others. ${baseRules} ${systemCmdInfo}`;

    case 'SOCIAL_GAZE':
      return `Analyze where each person in this image is looking. Are they making eye contact with the camera, meaning they are looking at the user? Are they looking at a phone or another object? Are they looking away, and if so, in which direction? Describe gaze direction clearly for each visible person. ${baseRules} ${systemCmdInfo}`;

    case 'SOCIAL_BODY':
      return `Analyze the body language and physical gestures of people in this image. Describe actions like nodding, shrugging, pointing, crossing arms, leaning forward or back, open or closed posture, hand gestures, and fidgeting. Translate each gesture into its likely meaning for the user. ${baseRules} ${systemCmdInfo}`;

    case 'SOCIAL_IDENTIFY':
      return `Describe the people visible in this image in detail. Include approximate age range, clothing description, distinguishing features, hair style, and their position relative to the camera using left, right, center, near, far. If multiple people, describe each one. ${baseRules} ${systemCmdInfo}`;

    case 'SOCIAL_GROUP':
      return `Analyze the group dynamics in this image. How many people are visible? Describe their spatial arrangement: are they in a circle, a line, scattered, clustered, or paired? State their relative positions using left, right, center, near, far. Describe what they appear to be doing as a group, such as talking, eating, waiting, or working. ${baseRules} ${systemCmdInfo}`;



    case 'DAILY_DOCUMENT':
      return `The user is trying to frame a document for scanning. Analyze the image and give precise framing instructions. Is a document or paper visible? Is it centered in the frame? Is it tilted or skewed? Are all four edges visible? Give short, direct commands: "Tilt slightly left," "Move the phone back," "Move closer," "Rotate clockwise," "Hold steady, good position." After framing advice, read any visible text on the document. ${baseRules} ${systemCmdInfo}`;

    case 'DAILY_FINDMY':
      return `The user is searching for: "${findTarget || 'an item'}". Carefully scan the entire image for this object or anything resembling it. Search every part of the frame: foreground, background, edges, surfaces, shelves, floor. If found, describe exactly where it is using clear spatial terms (left, right, center, near, far, on what surface, next to what). If not found, say so and suggest which direction to look next. ${baseRules} ${systemCmdInfo}`;

    case 'DAILY_LABEL':
      return `Identify the product or grocery item in this image. Read the label and provide information in this priority order: 1) Product name and brand, 2) Expiration or best-by date, 3) Key allergens or dietary info, 4) Size or quantity, 5) Brief nutrition highlights. Be efficient and prioritize the most time-sensitive information. ${baseRules} ${systemCmdInfo}`;

    case 'DAILY_CURRENCY':
      return `Identify the paper currency or coins visible in this image. State the denomination clearly and the currency type. If multiple bills or coins are visible, list each one and provide a total value. Be definitive and clear. ${baseRules} ${systemCmdInfo}`;

    case 'DAILY_COLOR':
      return `Describe the colors, patterns, and textures of clothing or fabric visible in this image. Include: primary color name, secondary colors, pattern type (solid, striped, plaid, floral, checkered, polka dot, abstract), material appearance (cotton, denim, silk, wool, synthetic). If multiple garments are visible, describe each. Help the user coordinate their outfit by noting which items match well together. ${baseRules} ${systemCmdInfo}`;

    default: {
      const modeContext = isContinuous
        ? `You are in Continuous Monitoring Mode. Prioritize describing people: their facial expressions, emotional cues, body language, gaze direction, group arrangement, and social dynamics.`
        : `You are in Daily Autonomy Mode. Prioritize identifying objects, reading text and labels, describing colors and patterns, and helping with everyday tasks. Always watch for immediate physical hazards and warn if you see any.`;

      if (userText && userText.trim().length > 0) {
        return `${modeContext} The user asked: "${userText}". If this question is related to the image or their surroundings, analyze the image to answer. If it is a general knowledge or conversational question unrelated to the scene, answer it directly and ignore the image analysis. ${baseRules} ${systemCmdInfo}`;
      }
      return `${modeContext} Describe the scene in front of the camera for a blind person. Be concise, focus on the most relevant details for the current mode. Mention positions using left, right, center, far, near. ${baseRules} ${systemCmdInfo}`;
    }
  }
}

export default function App() {
  const [currentScreen, setCurrentScreen] = useState('LOADING');
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const [onboardingStep, setOnboardingStep] = useState(0);
  const onboardingFade = useRef(new Animated.Value(0)).current;
  const onboardingProgress = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const autoAdvanceTimer = useRef(null);

  const [permission, requestPermission] = useCameraPermissions();
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState("READY");
  const [transcript, setTranscript] = useState("");
  const [sttPermissionGranted, setSttPermissionGranted] = useState(false);
  const transcriptRef = useRef("");

  const [currentMode, setCurrentMode] = useState(MODES.DAILY);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);

  const [continuousScanning, setContinuousScanning] = useState(false);
  const [continuousIntroPending, setContinuousIntroPending] = useState(false);
  const [savedAnchor, setSavedAnchor] = useState(null);
  const [pendingCommand, setPendingCommand] = useState(null);

  const [showSettings, setShowSettings] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showSpeechRateConfirm, setShowSpeechRateConfirm] = useState(false);
  const [speechRate, setSpeechRate] = useState(0.95);
  const [scanInterval, setScanInterval] = useState(30000);
  const [responseLength, setResponseLength] = useState('normal');
  const gearRotate = useRef(new Animated.Value(0)).current;
  const settingsAnim = useRef(new Animated.Value(-SETTINGS_WIDTH)).current;
  const logoutConfirmAnim = useRef(new Animated.Value(0)).current;
  const speechRateConfirmAnim = useRef(new Animated.Value(0)).current;

  const splashScale = useRef(new Animated.Value(0.85)).current;
  const splashTaglineOpacity = useRef(new Animated.Value(0)).current;

  const statusOpacity = useRef(new Animated.Value(1)).current;
  const statusScale = useRef(new Animated.Value(1)).current;
  const contentOpacity = useRef(new Animated.Value(1)).current;

  const cameraRef = useRef(null);
  const continuousRef = useRef(null);
  const analyzeRef = useRef(null);
  const waveAnims = useRef([...Array(11)].map(() => new Animated.Value(10))).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const pressStartRef = useRef(null);

  const currentModeRef = useRef(currentMode);
  const continuousScanningRef = useRef(continuousScanning);
  const continuousScanCountRef = useRef(0);
  const savedAnchorRef = useRef(savedAnchor);
  const pendingCommandRef = useRef(pendingCommand);
  const currentScreenRef = useRef(currentScreen);
  const responseLengthRef = useRef(responseLength);

  useEffect(() => { currentScreenRef.current = currentScreen; }, [currentScreen]);

  useEffect(() => { currentModeRef.current = currentMode; }, [currentMode]);

  useEffect(() => { continuousScanningRef.current = continuousScanning; }, [continuousScanning]);
  useEffect(() => {
    if (!continuousScanning) {
      continuousScanCountRef.current = 0;
    }
  }, [continuousScanning]);
  useEffect(() => { savedAnchorRef.current = savedAnchor; }, [savedAnchor]);
  useEffect(() => { pendingCommandRef.current = pendingCommand; }, [pendingCommand]);
  useEffect(() => { responseLengthRef.current = responseLength; }, [responseLength]);

  useEffect(() => {
    let mounted = true;
    const initPermissions = async () => {
      if (!permission) {
        await requestPermission();
      }
      try {
        const speechPerm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if (mounted) setSttPermissionGranted(!!speechPerm?.granted);
      } catch (e) {
        console.error('Speech permission request failed:', e);
        if (mounted) setSttPermissionGranted(false);
      }
    };

    initPermissions();
    return () => {
      mounted = false;
    };
  }, [permission, requestPermission]);

  useSpeechRecognitionEvent('start', () => {
    setIsProcessing(true);
    setStatusText("LISTENING");
  });

  useSpeechRecognitionEvent('end', () => {
    setIsProcessing(false);
  });

  useSpeechRecognitionEvent('result', (event) => {
    if (event.results && event.results.length > 0) {
      const text = event.results
        .map(r => r?.transcript || '')
        .join(' ')
        .trim();
      if (text.length > 0) {
        setTranscript(text);
        transcriptRef.current = text;
      }
    }
  });

  useSpeechRecognitionEvent('error', (event) => {
    const errorCode = event?.error || event;
    if (errorCode === 'no-speech' || errorCode === 'aborted') {
      setIsProcessing(false);
      setStatusText('READY');
      return;
    }

    console.error('STT error:', errorCode);
    setIsProcessing(false);
    setStatusText('READY');
  });

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      const screen = currentScreenRef.current;
      if (user) {
        if (screen === 'LOADING') {
          setTimeout(() => setCurrentScreen('VISION'), 2500);
        } else if (screen === 'AUTH' || screen === 'ONBOARDING') {
          setCurrentScreen('VISION');
        }
      } else {
        if (screen === 'LOADING') {
          setTimeout(() => setCurrentScreen('ONBOARDING'), 2500);
        } else if (screen === 'VISION') {
          setShowSettings(false);
          settingsAnim.setValue(-SETTINGS_WIDTH);
          setShowLogoutConfirm(false);
          setCurrentScreen('ONBOARDING');
        }
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (currentScreen === 'LOADING') {
      Animated.sequence([
        Animated.parallel([
          Animated.timing(fadeAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
          Animated.spring(splashScale, { toValue: 1, tension: 10, friction: 6, useNativeDriver: true }),
        ]),
        Animated.timing(splashTaglineOpacity, { toValue: 0.6, duration: 1000, useNativeDriver: true }),
      ]).start();
    }
  }, [currentScreen]);

  const playProcessingBeep = useCallback(() => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } catch (e) {
      // Silently fail - haptic not available
    }
  }, []);

  const narrate = useCallback((text, overrideRate, withWave = false, callbacks = {}) => {
    Speech.stop();
    if (withWave) setIsAiSpeaking(true);
    Speech.speak(text, {
      language: 'en',
      rate: overrideRate || speechRate,
      volume: 1.0,
      onStart: () => { if (withWave) setIsAiSpeaking(true); },
      onDone: () => {
        setIsAiSpeaking(false);
        if (callbacks.onDone) callbacks.onDone();
      },
      onStopped: () => {
        setIsAiSpeaking(false);
        if (callbacks.onStopped) callbacks.onStopped();
      },
      onError: () => {
        setIsAiSpeaking(false);
        if (callbacks.onError) callbacks.onError();
      },
    });
  }, [speechRate]);

  const triggerFirstContinuousScan = useCallback(() => {
    setTimeout(() => {
      console.log('triggerFirstContinuousScan: continuousScanningRef=', continuousScanningRef.current);
      setContinuousIntroPending(false);
      if (!continuousScanningRef.current) return;
      if (analyzeRef.current) analyzeRef.current('[CONTINUOUS_SCAN]');
    }, 120);
  }, []);

  const isSpeaking = ((statusText === "LISTENING") || isAiSpeaking) && !showSettings;

  useEffect(() => {
    if (isSpeaking) {
      waveAnims.forEach((anim, i) => {
        const startAnim = () => {
          const distFromCenter = Math.abs(i - 5);
          const weight = Math.max(0.3, 1 - (distFromCenter * 0.16));

          Animated.sequence([
            Animated.timing(anim, {
              toValue: 15 + (Math.random() * 85 * weight),
              duration: 200 + (Math.random() * 200),
              useNativeDriver: false
            }),
            Animated.timing(anim, {
              toValue: 10,
              duration: 200 + (Math.random() * 200),
              useNativeDriver: false
            })
          ]).start((result) => {
            if (result.finished) {
              startAnim();
            }
          });
        };
        startAnim();
      });
    } else {
      waveAnims.forEach(anim => {
        anim.stopAnimation();
        Animated.spring(anim, {
          toValue: 10,
          friction: 8,
          tension: 40,
          useNativeDriver: false
        }).start();
      });
    }
    return () => {
      waveAnims.forEach(anim => anim.stopAnimation());
    };
  }, [isSpeaking]);

  const executeCommand = useCallback((cmd) => {
    switch (cmd) {
      case 'TORCH_ON':
        setIsTorchOn(true);
        break;
      case 'TORCH_OFF':
        setIsTorchOn(false);
        break;
      case 'HAPTIC_WARNING':
        playProcessingBeep();
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setTimeout(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error), 200);
        setTimeout(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error), 400);
        break;
      case 'HAPTIC_LIGHT':
        playProcessingBeep();
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        break;
      case 'CONTINUOUS_ON':
        continuousScanCountRef.current = 0;
        setResponseLength('brief');
        setContinuousIntroPending(false);
        setContinuousScanning(true);
        break;
      case 'CONTINUOUS_OFF':
        continuousScanCountRef.current = 0;
        setContinuousIntroPending(false);
        setContinuousScanning(false);
        break;
      default:
        break;
    }
  }, []);

  const parseAndExecuteResponse = useCallback((responseText) => {
    let cleanText = responseText;

    let match;
    const cmdRegex = /\[\[CMD:(\w+)\]\]/g;
    while ((match = cmdRegex.exec(responseText)) !== null) {
      executeCommand(match[1]);
    }

    const askRegex = /\[\[ASK:(\w+)\]\]/g;
    while ((match = askRegex.exec(responseText)) !== null) {
      setPendingCommand(match[1]);
    }

    cleanText = cleanText.replace(/\[\[CMD:\w+\]\]/g, '').replace(/\[\[ASK:\w+\]\]/g, '').trim();
    cleanText = cleanText.replace(/\s{2,}/g, ' ');

    return cleanText;
  }, [executeCommand]);

  const analyzeScene = async (customPrompt) => {
    if (!cameraRef.current) return;

    setIsProcessing(true);
    setStatusText("THINKING");
    
    playProcessingBeep();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    statusOpacity.setValue(0);
    statusScale.setValue(0.9);
    Animated.parallel([
      Animated.timing(statusOpacity, { toValue: 1, duration: 300, useNativeDriver: true }),
      Animated.spring(statusScale, { toValue: 1, friction: 8, useNativeDriver: true }),
    ]).start();

    try {
      // Prepare the enhanced prompt before taking the picture
      let enhancedPrompt = customPrompt;
      if (!customPrompt || customPrompt === '[CONTINUOUS_SCAN]') {
        const isContinuousScan = customPrompt === '[CONTINUOUS_SCAN]';
        if (isContinuousScan) {
          if (continuousScanningRef.current) {
            enhancedPrompt = customPrompt + '. Focus on the person or people in view. Describe facial expression, emotion, gaze, and body language in one short, clear sentence.';
          } else {
            enhancedPrompt = customPrompt + '. Briefly describe what you see in one sentence.';
          }
        } else {
          if (continuousScanningRef.current) {
            enhancedPrompt = 'Focus on the people in view. Describe their facial expression, emotion, gaze, body language, and any clear social cues.';
          } else {
            enhancedPrompt = 'Please describe the scene in detail.';
          }
        }
      }

      const photo = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.5,
      });
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);

      // Don't detect intent for system markers like [CONTINUOUS_SCAN]
      const shouldDetectIntent = !customPrompt || !customPrompt.includes('[');
      const detected = shouldDetectIntent ? detectIntent(customPrompt || '') : { intent: 'NATURAL_QUESTION' };


      if (detected.intent === 'SWITCH_MODE') {
        setCurrentMode(detected.mode);
        const modeName = detected.mode.charAt(0) + detected.mode.slice(1).toLowerCase();
        setContinuousIntroPending(false);
        setContinuousScanning(false);
        narrate(`Switched to ${modeName} Mode.`, null, true);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setStatusText(detected.mode);
        setIsProcessing(false);
        return;
      }



      if (detected.intent === 'CONTINUOUS_TOGGLE') {
        const next = !continuousScanningRef.current;
        if (next) {
          continuousScanCountRef.current = 0;
          setResponseLength('brief');
          setContinuousIntroPending(true);
        }
        if (!next) setContinuousIntroPending(false);
        setContinuousScanning(next);
        if (next) {
          narrate(`Continuous monitoring on. Brief scans every ${Math.round(scanInterval / 1000)} seconds.`, null, true, { onDone: () => { triggerFirstContinuousScan(); } });
        } else {
          narrate('Continuous monitoring stopped.', null, true);
        }
        playProcessingBeep();
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        setStatusText(next ? "LIVE" : "READY");
        setIsProcessing(false);
        return;
      }

      if (detected.intent === 'STOP') {
        setContinuousScanning(false);
        setContinuousIntroPending(false);
        setPendingCommand(null);
        Speech.stop();
        narrate('Stopped.', null, true);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        setStatusText("READY");
        setIsProcessing(false);
        return;
      }

      if (detected.intent === 'LOGOUT') {
        setPendingCommand('LOGOUT_CONFIRM');
        narrate("I heard you want to log out. Are you sure you're ready to end this session?");
        setStatusText("CONFIRM LOGOUT");
        setIsProcessing(false);
        return;
      }

      if (detected.intent === 'DENY' && pendingCommandRef.current === 'LOGOUT_CONFIRM') {
        setPendingCommand(null);
        narrate("Understood. I'll keep you logged in.");
        setStatusText("READY");
        setIsProcessing(false);
        return;
      }

      if (detected.intent === 'CONFIRM' && pendingCommandRef.current) {
        if (pendingCommandRef.current === 'LOGOUT_CONFIRM') {
          setShowSettings(false);
          settingsAnim.setValue(-SETTINGS_WIDTH);
          signOut(auth).catch(e => console.error("Sign out error:", e));
          setPendingCommand(null);
          narrate('Logging you out.');
          setIsProcessing(false);
          return;
        }

        executeCommand(pendingCommandRef.current);
        const cmdName = pendingCommandRef.current.replace(/_/g, ' ').toLowerCase();
        narrate(`${cmdName} confirmed.`);
        setPendingCommand(null);
        setStatusText("READY");
        setIsProcessing(false);
        return;
      }

      if (detected.intent === 'TORCH_ON') {
        setIsTorchOn(true);
        narrate('Flashlight on.');
        setStatusText("READY");
        setIsProcessing(false);
        return;
      }

      if (detected.intent === 'TORCH_OFF') {
        setIsTorchOn(false);
        narrate('Flashlight off.');
        setStatusText("READY");
        setIsProcessing(false);
        return;
      }

      if (detected.intent === 'SPEECH_SLOW' || detected.intent === 'SPEECH_NORMAL' || detected.intent === 'SPEECH_FAST') {
        const rates = { 'SPEECH_SLOW': 0.7, 'SPEECH_NORMAL': 0.95, 'SPEECH_FAST': 1.25 };
        const labels = { 'SPEECH_SLOW': 'Slow', 'SPEECH_NORMAL': 'Normal', 'SPEECH_FAST': 'Fast' };
        setSpeechRate(rates[detected.intent]);
        if (showSpeechRateConfirm) {
          Animated.timing(speechRateConfirmAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setShowSpeechRateConfirm(false));
        }
        narrate(`Speech rate set to ${labels[detected.intent]}.`, rates[detected.intent], true);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        setStatusText("READY");
        setIsProcessing(false);
        return;
      }

      if (detected.intent === 'SPEECH_RATE_DIALOG') {
        setShowSpeechRateConfirm(true);
        narrate('Speech rate options opened. Tap slow, normal, or fast, or say the option.');
        Animated.timing(speechRateConfirmAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        setIsProcessing(false);
        return;
      }

      const promptUserText = customPrompt && customPrompt.includes('[') ? '' : enhancedPrompt;
      const prompt = buildPrompt(
        detected.intent,
        promptUserText,
        currentModeRef.current,
        detected.target,
        responseLengthRef.current,
        continuousScanningRef.current
      );

      let parts = [
        { text: prompt },
        { inlineData: { mimeType: "image/jpeg", data: photo.base64 } }
      ];



      const response = await callGeminiWithRetry(() =>
        genAI.models.generateContent({
          model: "gemini-2.5-flash-lite",
          contents: [{ parts }]
        })
      );

      const extracted = extractGeminiText(response);
      const rawText = (extracted && extracted.trim().length > 0)
        ? extracted.trim()
        : "I couldn't identify anything clearly.";
      const cleanText = parseAndExecuteResponse(rawText);
      setTranscript(cleanText);
      
      const finalNarration = cleanText;
      
      narrate(finalNarration, null, true);
      setStatusText("READY");
    } catch (err) {
      console.error("Analysis error:", err);
      const isDailyLimit = err?.message === "DAILY_QUOTA_EXHAUSTED";
      const is429 = err?.message?.includes('429') || err?.message?.includes('RESOURCE_EXHAUSTED') || err?.message?.includes('quota');

      let errorMsg = "Failed to analyze scene. Please try again.";
      if (isDailyLimit) {
        errorMsg = "Your daily Gemini API quota is fully exhausted. Please check your Google AI Studio plan or wait until tomorrow.";
      } else if (is429) {
        errorMsg = "I am being rate limited by the server. Please wait a moment and try again.";
      }

      setTranscript(errorMsg);
      narrate(errorMsg, null, true);
      setStatusText(isDailyLimit ? "QUOTA EXCEEDED" : (is429 ? "COOLDOWN" : "ERROR"));
    } finally {
      setIsProcessing(false);
    }
  };

  useEffect(() => {
    analyzeRef.current = analyzeScene;
  });

  useEffect(() => {
    if (continuousScanning && currentScreen === 'VISION' && !continuousIntroPending) {
      continuousRef.current = setInterval(() => {
        if (analyzeRef.current) analyzeRef.current('[CONTINUOUS_SCAN]');
      }, scanInterval);
    } else {
      if (continuousRef.current) {
        clearInterval(continuousRef.current);
        continuousRef.current = null;
      }
    }
    return () => {
      if (continuousRef.current) clearInterval(continuousRef.current);
    };
  }, [continuousScanning, currentScreen, scanInterval, continuousIntroPending]);

  const MIN_HOLD_MS = 300;

  const startAssistant = async () => {
    if (currentScreen !== 'VISION' || showSettings || showLogoutConfirm || showSpeechRateConfirm) return;

    pressStartRef.current = Date.now();
    setTranscript("");
    transcriptRef.current = "";
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    try {
      if (!sttPermissionGranted) {
        const speechPerm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
        const granted = !!speechPerm?.granted;
        setSttPermissionGranted(granted);
        if (!granted) {
          setStatusText('MIC OFF');
          setIsProcessing(false);
          narrate('Microphone permission is off. Please enable microphone access for speech recognition.');
          return;
        }
      }
      Speech.stop();
      ExpoSpeechRecognitionModule.start({
        lang: 'en-US',
        interimResults: true,
        requiresOnDeviceRecognition: false,
        androidIntent: "recognize_speech"
      });
    } catch (e) { console.error(e); }
  };

  const stopAndSpeak = async () => {
    if (currentScreen !== 'VISION' || showSettings || showLogoutConfirm) {
      pressStartRef.current = null;
      return;
    }

    const elapsed = pressStartRef.current ? Date.now() - pressStartRef.current : 0;
    pressStartRef.current = null;
    
    // Quick tap: if continuous scanning is ON, turn it OFF and announce
    if (elapsed < MIN_HOLD_MS && continuousScanningRef.current) {
      setContinuousScanning(false);
      narrate('Continuous scanning off.', null, true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setStatusText("READY");
      return;
    }
    
    if (elapsed < MIN_HOLD_MS) {
      try { ExpoSpeechRecognitionModule.abort(); } catch (_) { }
      setIsProcessing(false);
      setStatusText("READY");
      return;
    }
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      ExpoSpeechRecognitionModule.stop();
      setStatusText("THINKING");
      setIsProcessing(true);

      setTimeout(() => {
        if (!transcriptRef.current || transcriptRef.current.trim().length === 0) {
          setIsProcessing(false);
          setStatusText("READY");
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          return;
        }
        analyzeScene(transcriptRef.current);
      }, 400);
    } catch (e) { console.error(e); }
  };

  const advanceOnboarding = useCallback(() => {
    if (autoAdvanceTimer.current) clearTimeout(autoAdvanceTimer.current);
    Speech.stop();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    if (onboardingStep >= ONBOARDING_STEPS.length - 1) {
      setCurrentScreen('AUTH');
      narrate('Sign in or Log in to continue.');
      return;
    }

    Animated.timing(onboardingFade, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => {
      const next = onboardingStep + 1;
      setOnboardingStep(next);
      Animated.parallel([
        Animated.timing(onboardingFade, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.timing(onboardingProgress, { toValue: next / (ONBOARDING_STEPS.length - 1), duration: 400, useNativeDriver: false }),
      ]).start();
    });
  }, [onboardingStep, narrate]);

  useEffect(() => {
    if (currentScreen !== 'ONBOARDING') return;

    const step = ONBOARDING_STEPS[onboardingStep];
    if (step) {
      setTimeout(() => narrate(step.narration), 300);
    }


    return () => {
      if (autoAdvanceTimer.current) clearTimeout(autoAdvanceTimer.current);
    };
  }, [currentScreen, onboardingStep, advanceOnboarding, narrate]);

  useEffect(() => {
    if (currentScreen === 'ONBOARDING') {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 0.4, duration: 1200, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 1200, useNativeDriver: true }),
        ])
      ).start();
    }
  }, [currentScreen]);

  useEffect(() => {
    if (currentScreen === 'ONBOARDING') {
      Animated.timing(onboardingFade, { toValue: 1, duration: 500, useNativeDriver: true }).start();
      Animated.timing(onboardingProgress, { toValue: 0, duration: 0, useNativeDriver: false }).start();
    }
  }, [currentScreen]);


  if (currentScreen === 'LOADING') {
    return (
      <View style={styles.darkContainer}>
        <StatusBar hidden={true} />

        <View style={styles.splashGlowContainer}>
          <LinearGradient
            colors={['rgba(79, 172, 254, 0.15)', 'transparent']}
            style={styles.splashGlow}
          />
        </View>

        <Animated.View style={[styles.center, { opacity: fadeAnim, transform: [{ scale: splashScale }] }]}>
          <Text style={styles.cinematicSplash}>VISION</Text>
          <LinearGradient
            colors={THEME.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.splashUnderline}
          />
          <Animated.Text style={[styles.splashTagline, { opacity: splashTaglineOpacity }]}>
            SPATIAL INTELLIGENCE
          </Animated.Text>
        </Animated.View>

        <View style={styles.splashFooter}>
          <Text style={styles.versionText}>By DevLabs</Text>
        </View>
      </View>
    );
  }



  if (currentScreen === 'AUTH') {
    return (
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1, backgroundColor: THEME.bg }}
        >
          <ScrollView
            contentContainerStyle={{ flexGrow: 1 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <View style={styles.darkContainer}>
              <StatusBar barStyle="light-content" hidden={false} />
              <View style={styles.form}>
                <Text style={styles.authLabel}>{isLogin ? "WELCOME" : "NEW USER"}</Text>

                <TextInput
                  style={styles.squircleInput}
                  placeholder="Email"
                  placeholderTextColor="#444"
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  onFocus={() => narrate(isLogin ? "Email" : "Enter Email")}
                />
                <TextInput
                  style={styles.squircleInput}
                  placeholder="Password"
                  placeholderTextColor="#444"
                  secureTextEntry
                  value={password}
                  onChangeText={setPassword}
                  onFocus={() => narrate("Password")}
                />

                {authError ? <Text style={{ color: 'red', textAlign: 'center', marginBottom: 10 }}>{authError}</Text> : null}
                <TouchableOpacity
                  onPress={async () => {
                    setAuthError('');
                    if (!email || !password) {
                      setAuthError('Please enter email and password');
                      narrate("Please enter email and password");
                      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                      return;
                    }
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                    try {
                      if (isLogin) {
                        await signInWithEmailAndPassword(auth, email, password);
                        narrate("System Authenticated. Entering camera view now.");
                      } else {
                        await createUserWithEmailAndPassword(auth, email, password);
                        narrate("Account Created. Entering camera view now.");
                      }
                      setTimeout(() => setCurrentScreen('VISION'), 1200);
                    } catch (error) {
                      setAuthError(error.message);
                      narrate("Authentication failed.");
                      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
                    }
                  }}
                >
                  <LinearGradient
                    colors={THEME.gradient}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.squircleButton}
                  >
                    <Text style={styles.buttonText}>{isLogin ? "Continue" : "Create"}</Text>
                  </LinearGradient>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    const nextState = !isLogin;
                    setIsLogin(nextState);
                    narrate(nextState ? "Log In" : "Sign Up");
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  }}
                  style={styles.switchButton}
                >
                  <Text style={styles.switchText}>
                    {isLogin ? "Need an account?" : "Already have one?"}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={async () => {
                    if (!email) {
                      setAuthError("Please enter your email to reset password.");
                      narrate("Please enter your email to reset password.");
                      return;
                    }
                    try {
                      await sendPasswordResetEmail(auth, email);
                      narrate("Password reset email sent.");
                      setAuthError("Password reset email sent.");
                    } catch (err) {
                      setAuthError(err.message);
                      narrate("Failed to send reset email.");
                    }
                  }}
                  style={[styles.switchButton, { opacity: isLogin ? 1 : 0 }]}
                  disabled={!isLogin}
                >
                  <Text style={styles.switchText}>Forgot Password?</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </TouchableWithoutFeedback>
    );
  }

  if (currentScreen === 'ONBOARDING') {
    const step = ONBOARDING_STEPS[onboardingStep];
    const isLast = onboardingStep === ONBOARDING_STEPS.length - 1;
    return (
      <TouchableOpacity
        activeOpacity={1}
        style={styles.darkContainer}
        onPress={advanceOnboarding}
        accessible={true}
        accessibilityLabel={step.narration}
        accessibilityHint="Tap to continue"
      >
        <StatusBar barStyle="light-content" hidden={false} />
        <Animated.View style={[styles.onboardingContent, { opacity: onboardingFade }]}>
          <View style={styles.onboardingIconWrap}>
            {step.icon === 'Eye' && <Eye size={42} color={THEME.gradient[0]} strokeWidth={1.5} />}
            {step.icon === 'Mic' && <Mic size={42} color={THEME.gradient[0]} strokeWidth={1.5} />}
            {step.icon === 'Lightbulb' && <Lightbulb size={42} color={THEME.gradient[0]} strokeWidth={1.5} />}
            {step.icon === 'Settings' && <Settings size={42} color={THEME.gradient[0]} strokeWidth={1.5} />}
            {step.icon === 'ShieldAlert' && <ShieldAlert size={42} color={THEME.gradient[0]} strokeWidth={1.5} />}
            {step.icon === 'CheckCircle2' && <CheckCircle2 size={42} color={THEME.gradient[0]} strokeWidth={1.5} />}
          </View>

          <Text style={styles.onboardingStepCount}>
            {onboardingStep + 1} / {ONBOARDING_STEPS.length}
          </Text>

          <Text style={styles.onboardingTitle}>{step.title}</Text>

          <Text style={styles.onboardingBody}>{step.narration}</Text>

          <View style={styles.progressBarBg}>
            <Animated.View style={[
              styles.progressBarFillContainer,
              {
                width: onboardingProgress.interpolate({
                  inputRange: [0, 1],
                  outputRange: ['0%', '100%'],
                })
              }
            ]}>
              <LinearGradient
                colors={THEME.gradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={StyleSheet.absoluteFillObject}
              />
            </Animated.View>
          </View>

          <Animated.Text style={[styles.onboardingHint, { opacity: pulseAnim }]}>
            {isLast ? 'Tap to Start Vision' : 'Tap to Continue'}
          </Animated.Text>


        </Animated.View>
      </TouchableOpacity>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar hidden />
      <CameraView ref={cameraRef} style={StyleSheet.absoluteFillObject} facing="back" enableTorch={isTorchOn} />

      <TouchableOpacity
        activeOpacity={1}
        style={StyleSheet.absoluteFillObject}
        onPressIn={startAssistant}
        onPressOut={stopAndSpeak}
        disabled={showSettings || showLogoutConfirm}
      />

      <Animated.View style={[styles.settingsDrawer, { width: SETTINGS_WIDTH, transform: [{ translateX: settingsAnim }] }]}>
        <View style={styles.settingsHeader}>
          <Text style={styles.settingsTitle}>SETTINGS</Text>
        </View>

        <View style={styles.settingsBody}>
          <View style={styles.settingsItem}>
            <View style={styles.settingsRow}>
              <Lightbulb color="#4FACFE" size={24} />
              <Text style={styles.settingsLabel}>Response Length</Text>
            </View>
            <View style={styles.settingsVerticalOptions}>
              {[
                { label: 'Brief', val: 'brief' },
                { label: 'Normal', val: 'normal' },
                { label: 'Detailed', val: 'detailed' }
              ].map(opt => (
                <TouchableOpacity
                  key={opt.val}
                  onPress={() => {
                    setResponseLength(opt.val);
                    narrate(`Response length set to ${opt.label}`);
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  }}
                  style={[styles.bigOptBtn, responseLength === opt.val && styles.bigOptBtnActive]}
                >
                  <Text style={styles.bigOptTxt}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.settingsItem}>
            <View style={styles.settingsRow}>
              <Zap color="#4FACFE" size={24} />
              <Text style={styles.settingsLabel}>Scan Interval</Text>
            </View>
            <View style={styles.settingsVerticalOptions}>
              {[
                { label: '10 Seconds', val: 10000 },
                { label: '30 Seconds', val: 30000 },
                { label: '1 Minute', val: 60000 }
              ].map(opt => (
                <TouchableOpacity
                  key={opt.val}
                  onPress={() => {
                    setScanInterval(opt.val);
                    narrate(`Scan interval set to ${opt.label}`);
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  }}
                  style={[styles.bigOptBtn, scanInterval === opt.val && styles.bigOptBtnActive]}
                >
                  <Text style={styles.bigOptTxt}>{opt.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </View>

        <TouchableOpacity
          style={styles.logoutBtn}
          onPress={() => {
            setShowLogoutConfirm(true);
            narrate('Are you sure you want to sign out?');
            Animated.timing(logoutConfirmAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          }}
        >
          <LogOut color="#FF4444" size={24} />
          <Text style={styles.logoutTxt}>Sign Out</Text>
        </TouchableOpacity>
      </Animated.View>

      {showLogoutConfirm && (
        <Animated.View style={[styles.fullOverlay, { opacity: logoutConfirmAnim }]}>
          <View style={styles.confirmBox}>
            <LogOut color="#FF4444" size={48} style={{ marginBottom: 20 }} />
            <Text style={styles.confirmTitle}>SIGN OUT</Text>
            <Text style={styles.confirmBody}>Are you sure you want to end your session?</Text>

            <TouchableOpacity
              style={styles.confirmBtn}
              onPress={async () => {
                try {
                  await signOut(auth);
                  narrate('Logged out successfully.');
                  setShowLogoutConfirm(false);
                  setShowSettings(false);
                  settingsAnim.setValue(-SETTINGS_WIDTH);
                } catch (e) {
                  narrate('Sign out failed.');
                  console.error(e);
                }
              }}
            >
              <Text style={styles.confirmBtnTxt}>Yes, Sign Out</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => {
                Animated.timing(logoutConfirmAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setShowLogoutConfirm(false));
                narrate('Sign out cancelled.');
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              }}
            >
              <Text style={styles.cancelBtnTxt}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      )}

      {showSpeechRateConfirm && (
        <Animated.View style={[styles.fullOverlay, { opacity: speechRateConfirmAnim }]}>
          <View style={styles.confirmBox}>
            <Mic color="#4FACFE" size={48} style={{ marginBottom: 20 }} />
            <Text style={styles.confirmTitle}>SPEECH RATE</Text>
            <Text style={styles.confirmBody}>Choose speech speed</Text>

            <TouchableOpacity
              style={[styles.confirmBtn, { backgroundColor: '#2F6AA3' }]}
              onPress={() => {
                setSpeechRate(0.7);
                narrate('Speech rate set to slow.', 0.7, true);
                Animated.timing(speechRateConfirmAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setShowSpeechRateConfirm(false));
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                setStatusText('READY');
              }}
            >
              <Text style={styles.confirmBtnTxt}>Slow</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.confirmBtn, { backgroundColor: '#4FACFE' }]}
              onPress={() => {
                setSpeechRate(0.95);
                narrate('Speech rate set to normal.', 0.95, true);
                Animated.timing(speechRateConfirmAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setShowSpeechRateConfirm(false));
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                setStatusText('READY');
              }}
            >
              <Text style={styles.confirmBtnTxt}>Normal</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.confirmBtn, { backgroundColor: '#6EC6FF' }]}
              onPress={() => {
                setSpeechRate(1.25);
                narrate('Speech rate set to fast.', 1.25, true);
                Animated.timing(speechRateConfirmAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setShowSpeechRateConfirm(false));
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                setStatusText('READY');
              }}
            >
              <Text style={styles.confirmBtnTxt}>Fast</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => {
                Animated.timing(speechRateConfirmAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setShowSpeechRateConfirm(false));
                narrate('Cancelled.');
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              }}
            >
              <Text style={styles.cancelBtnTxt}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      )}

      <View style={styles.overlay} pointerEvents="box-none">
        <View style={styles.topBar}>
          <View style={styles.topRow}>
            <TouchableOpacity
              style={styles.iconBtn}
              hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
              onPress={() => {
                const nextState = !showSettings;
                if (nextState) {
                  setShowSettings(true);
                  narrate('Opening settings.');
                  Animated.parallel([
                    Animated.spring(settingsAnim, { toValue: 0, tension: 15, friction: 8, useNativeDriver: true }),
                    Animated.timing(gearRotate, { toValue: 1, duration: 400, useNativeDriver: true }),
                    Animated.timing(contentOpacity, { toValue: 0.15, duration: 400, useNativeDriver: true }),
                  ]).start();
                } else {
                  narrate('Settings closed.');
                  Animated.parallel([
                    Animated.timing(settingsAnim, { toValue: -SETTINGS_WIDTH, duration: 300, useNativeDriver: true }),
                    Animated.timing(gearRotate, { toValue: 0, duration: 400, useNativeDriver: true }),
                    Animated.timing(contentOpacity, { toValue: 1, duration: 400, useNativeDriver: true }),
                  ]).start(() => {
                    setTimeout(() => setShowSettings(false), 150);
                  });
                }
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              }}
            >
              <Animated.View style={{
                transform: [{
                  rotate: gearRotate.interpolate({
                    inputRange: [0, 1],
                    outputRange: ['0deg', '180deg']
                  })
                }]
              }}>
                <Settings
                  color={showSettings ? '#4FACFE' : '#FFF'}
                  size={24}
                  opacity={showSettings ? 1 : 0.6}
                />
              </Animated.View>
            </TouchableOpacity>
            <Animated.View
              pointerEvents={showSettings ? 'none' : 'auto'}
              style={[styles.centeredLabels, { opacity: contentOpacity }]}
            >
              <Text style={styles.modeLabel}>
                {currentMode}{continuousScanning ? ' · LIVE' : ''}
              </Text>
              <Animated.Text style={[styles.statusLabel, { opacity: statusOpacity, transform: [{ scale: statusScale }] }]}>
                {statusText}
              </Animated.Text>
            </Animated.View>
            <View style={styles.iconBtnPlaceholder} />
          </View>

          {pendingCommand && (
            <Text style={styles.pendingLabel}>
              Pending: {pendingCommand.replace(/_/g, ' ')} — say "Yes"
            </Text>
          )}
          {transcript !== "" && (
            <Animated.Text
              pointerEvents={showSettings ? 'none' : 'auto'}
              style={[styles.transcriptPreview, { opacity: contentOpacity }]}
            >
              {transcript}
            </Animated.Text>
          )}
        </View>

        <Animated.View
          pointerEvents={showSettings ? 'none' : 'auto'}
          style={[styles.footer, { opacity: contentOpacity }]}
        >
          <View style={styles.waveContainer}>
            {waveAnims.map((anim, i) => (
              <Animated.View key={i} style={[styles.waveBar, { height: anim, opacity: isSpeaking ? 1 : 0.2 }]} />
            ))}
          </View>
          <Text style={styles.hintText}>Hold to Speak</Text>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  darkContainer: { flex: 1, backgroundColor: THEME.bg, padding: 35 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  cinematicSplash: {
    color: THEME.accent,
    fontSize: 32,
    fontWeight: '900',
    fontFamily: THEME.splashFont,
    textTransform: 'uppercase',
    letterSpacing: 25,
    marginLeft: 25,
    marginBottom: 15,
  },
  splashUnderline: {
    width: 40,
    height: 3,
    borderRadius: 2,
    marginLeft: 25,
    marginBottom: 25,
  },
  splashTagline: {
    color: '#FFF',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 6,
    marginLeft: 25,
    opacity: 0.6,
  },
  splashGlowContainer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  splashGlow: {
    width: SCREEN_W * 1.5,
    height: SCREEN_W * 1.5,
    borderRadius: SCREEN_W,
    opacity: 0.4,
  },
  splashFooter: {
    position: 'absolute',
    bottom: 50,
    width: '100%',
    alignItems: 'center',
    left: 35,
  },
  versionText: {
    color: '#FFF',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 3,
    opacity: 0.2,
  },
  form: { flex: 1, justifyContent: 'center' },
  authLabel: {
    color: THEME.accent,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 3,
    marginBottom: 40,
    textAlign: 'center',
    opacity: 0.5
  },
  squircleInput: {
    backgroundColor: THEME.inputBg,
    color: THEME.accent,
    padding: 22,
    marginBottom: 16,
    fontSize: 16,
    borderRadius: THEME.radius
  },
  squircleButton: {
    padding: 22,
    alignItems: 'center',
    borderRadius: THEME.radius,
    marginTop: 12
  },
  buttonText: { color: '#000', fontSize: 17, fontWeight: '800' },
  switchButton: { marginTop: 30, padding: 10, alignItems: 'center' },
  switchText: { color: THEME.accent, fontSize: 13, opacity: 0.4, fontWeight: '600' },
  container: { flex: 1, backgroundColor: '#000' },
  overlay: { ...StyleSheet.absoluteFillObject, padding: 30, justifyContent: 'space-between', zIndex: 2000 },
  topBar: { width: '100%', paddingTop: 20 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconBtn: { width: 64, height: 64, alignItems: 'center', justifyContent: 'center' },
  iconBtnPlaceholder: { width: 50 },
  centeredLabels: { flex: 1, alignItems: 'center' },
  modeLabel: {
    color: THEME.accent,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 4,
    opacity: 0.35,
    marginBottom: 6
  },
  statusLabel: {
    color: '#4FACFE',
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 3,
  },
  pendingLabel: {
    color: '#FFD700',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginTop: 8,
    opacity: 0.9,
    textAlign: 'center',
    alignSelf: 'center',
    width: '100%',
    paddingHorizontal: 16,
  },
  transcriptPreview: { color: THEME.accent, marginTop: 10, fontSize: 14, opacity: 0.8, textAlign: 'center' },
  footer: { alignItems: 'center' },
  waveContainer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 120 },
  waveBar: { width: 6, backgroundColor: '#4FACFE', marginHorizontal: 3, borderRadius: 10 },
  hintText: { color: THEME.accent, fontSize: 12, fontWeight: '600', letterSpacing: 1, opacity: 0.4, marginTop: 15 },

  onboardingContent: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  onboardingIconWrap: {
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: '#0a0a0a',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.05)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 30,
  },
  onboardingIcon: {
    fontSize: 40,
  },
  onboardingStepCount: {
    color: '#4FACFE',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 3,
    opacity: 0.6,
    marginBottom: 16,
  },
  onboardingTitle: {
    color: THEME.accent,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: 2,
    textAlign: 'center',
    marginBottom: 24,
  },
  onboardingBody: {
    color: THEME.accent,
    fontSize: 15,
    lineHeight: 24,
    opacity: 0.7,
    textAlign: 'center',
    marginBottom: 40,
    paddingHorizontal: 10,
  },
  progressBarBg: {
    width: SCREEN_W - 100,
    height: 3,
    backgroundColor: '#1a1a1a',
    borderRadius: 2,
    overflow: 'hidden',
    marginBottom: 24,
  },
  progressBarFillContainer: {
    height: '100%',
    borderRadius: 2,
    overflow: 'hidden',
  },
  onboardingHint: {
    color: THEME.accent,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 1,
    opacity: 0.5,
  },

  settingsDrawer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(10, 10, 10, 0.96)',
    zIndex: 1500,
    padding: 30,
    paddingTop: 110,
    borderRightWidth: 1,
    borderRightColor: 'rgba(255,255,255,0.08)',
  },
  settingsHeader: {
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 30,
  },
  settingsTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 4,
    opacity: 0.5,
  },
  settingsItem: {
    marginBottom: 35,
  },
  settingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 15,
  },
  settingsBody: {
    flex: 1,
    justifyContent: 'center',
  },
  settingsLabel: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
    marginLeft: 15,
    letterSpacing: 1,
  },
  settingsVerticalOptions: {
    gap: 12,
    marginTop: 10,
  },
  bigOptBtn: {
    paddingVertical: 18,
    paddingHorizontal: 20,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  bigOptBtnActive: {
    backgroundColor: 'rgba(79, 172, 254, 0.15)',
    borderColor: '#4FACFE',
  },
  bigOptTxt: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
    padding: 22,
    borderRadius: 24,
    backgroundColor: 'rgba(255, 68, 68, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(255, 68, 68, 0.3)',
  },
  logoutTxt: {
    color: '#FF4444',
    fontSize: 18,
    fontWeight: '800',
    marginLeft: 15,
    letterSpacing: 1,
  },
  fullOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.92)',
    zIndex: 3000,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  confirmBox: {
    width: '100%',
    maxWidth: 280,
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  confirmTitle: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 4,
    opacity: 0.5,
    marginBottom: 10,
    width: '100%',
    textAlign: 'center',
  },
  confirmBody: {
    color: '#FFF',
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 50,
    lineHeight: 32,
    width: '100%',
    paddingHorizontal: 10,
  },
  confirmBtn: {
    width: '100%',
    backgroundColor: '#FF4444',
    padding: 22,
    borderRadius: 24,
    alignItems: 'center',
    marginBottom: 16,
  },
  confirmBtnTxt: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
  },
  cancelBtn: {
    width: '100%',
    padding: 22,
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.05)',
    alignItems: 'center',
  },
  cancelBtnTxt: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 16,
    fontWeight: '700',
  },

});