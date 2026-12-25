import { useState, useEffect, useRef, useCallback } from "react";
import { apiUrl } from "./api.js";
import {
  AlertIcon,
  ArrowLeftIcon,
  BrandMark,
  CheckCircleIcon,
  MicIcon,
  RefreshIcon,
  SendIcon,
  SparkleIcon,
  UserIcon,
  VolumeIcon,
  Waveform,
} from "./icons.jsx";
import "./App.css";

function createSessionId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `mc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatTimeStamp(date = new Date()) {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function VoiceReceptionist({
  token = null,
  user = null,
  language: externalLanguage,
  onLanguageChange,
  initialMode = null,
  onAppointmentUpdated,
  onBack,
  embedded = false,
}) {
  const [internalLanguage, setInternalLanguage] = useState(
    externalLanguage || "English"
  );
  const selectedLanguage = externalLanguage || internalLanguage;

  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [typedText, setTypedText] = useState("");
  const [speechSupported] = useState(
    () =>
      typeof window !== "undefined" &&
      Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  );
  const [ttsMuted, setTtsMuted] = useState(false);
  const [lastConfirmedAction, setLastConfirmedAction] = useState(null);

  const userDisplayName = user?.display_name || "";
  const getWelcomeMessage = useCallback(
    (lang) => {
      const name = userDisplayName ? ` ${userDisplayName.split(" ")[0]}` : "";
      if (lang === "Kannada") {
        return `ನಮಸ್ಕಾರ${name}! MediConnect AI ಗೆ ಸ್ವಾಗತ. ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬುಕ್ ಮಾಡಲು, ಪರಿಶೀಲಿಸಲು, ಬದಲಾಯಿಸಲು ಅಥವಾ ರದ್ದುಪಡಿಸಲು ನಾನು ಸಹಾಯ ಮಾಡುತ್ತೇನೆ. ಈಗ ಮಾತನಾಡಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.`;
      }
      if (lang === "Hindi") {
        return `नमस्ते${name}! MediConnect AI में आपका स्वागत है। मैं अपॉइंटमेंट बुक करने, जांचने, बदलने या रद्द करने में मदद कर सकता हूँ।`;
      }
      return `Hello${name}! Welcome to MediConnect AI. I can help you book, check, reschedule, or cancel appointments, and answer hospital questions. Speak naturally or type below.`;
    },
    [userDisplayName]
  );

  const [statusMessage, setStatusMessage] = useState(
    selectedLanguage === "Kannada"
      ? "ಮಾತನಾಡಲು ಮೈಕ್ರೋಫೋನ್ ಒತ್ತಿರಿ"
      : "Tap the microphone to talk to MediConnect AI"
  );

  const [messages, setMessages] = useState(() => [
    {
      role: "assistant",
      content: getWelcomeMessage(selectedLanguage),
      time: formatTimeStamp(),
    },
  ]);

  const conversationRef = useRef([]);
  const recognitionRef = useRef(null);
  const isThinkingRef = useRef(false);
  const mountedRef = useRef(false);
  const requestIdRef = useRef(0);
  const speechQueueRef = useRef([]);
  const speakingRef = useRef(false);
  const speakNextRef = useRef(null);
  const languageRef = useRef(selectedLanguage);
  const sessionIdRef = useRef(createSessionId());
  const chatEndRef = useRef(null);
  const initialModeSentRef = useRef(false);
  const ttsMutedRef = useRef(false);

  useEffect(() => {
    languageRef.current = selectedLanguage;
  }, [selectedLanguage]);

  useEffect(() => {
    ttsMutedRef.current = ttsMuted;
  }, [ttsMuted]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isThinking]);

  const getSpeechLanguage = (lang) => {
    if (lang === "Kannada") return "kn-IN";
    if (lang === "Hindi") return "hi-IN";
    return "en-IN";
  };

  const prepareSpeechEngine = () => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.getVoices();
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
  };

  const speakNext = useCallback(() => {
    if (!mountedRef.current || speakingRef.current) return;
    if (ttsMutedRef.current) {
      speechQueueRef.current = [];
      setIsSpeaking(false);
      return;
    }

    if (!("speechSynthesis" in window)) {
      setVoiceError(
        "Voice playback is not supported in this browser. All replies remain readable in the chat."
      );
      return;
    }

    const text = speechQueueRef.current.shift();
    if (!text) return;

    const utterance = new SpeechSynthesisUtterance(text);

    // Detect language from the actual reply script.
    let speechLanguage = getSpeechLanguage(languageRef.current);
    if (/[\u0C80-\u0CFF]/.test(text)) {
      speechLanguage = "kn-IN";
    } else if (/[\u0900-\u097F]/.test(text)) {
      speechLanguage = "hi-IN";
    }

    utterance.lang = speechLanguage;
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.volume = 1;

    const voices = window.speechSynthesis.getVoices();
    let matchingVoice;

    if (speechLanguage === "hi-IN") {
      matchingVoice =
        voices.find(
          (voice) => voice.name.includes("स्वरा") && voice.lang === "hi-IN"
        ) || voices.find((voice) => voice.lang === "hi-IN");
    } else {
      matchingVoice =
        voices.find(
          (voice) => voice.lang.toLowerCase() === speechLanguage.toLowerCase()
        ) ||
        voices.find((voice) =>
          voice.lang.toLowerCase().startsWith(speechLanguage.slice(0, 2))
        );
    }

    if (matchingVoice) {
      utterance.voice = matchingVoice;
    }

    speakingRef.current = true;

    utterance.onstart = () => {
      if (mountedRef.current) {
        setIsSpeaking(true);
        setStatusMessage(
          languageRef.current === "Kannada"
            ? "MediConnect AI ಮಾತನಾಡುತ್ತಿದೆ..."
            : "MediConnect AI is speaking..."
        );
      }
    };

    utterance.onend = () => {
      speakingRef.current = false;
      if (!mountedRef.current) return;

      if (speechQueueRef.current.length > 0) {
        speakNextRef.current?.();
      } else {
        setIsSpeaking(false);
        setStatusMessage(
          languageRef.current === "Kannada"
            ? "ಮುಂದಿನ ಪ್ರಶ್ನೆ ಕೇಳಲು ಮೈಕ್ರೋಫೋನ್ ಒತ್ತಿರಿ."
            : "Response complete. Tap the mic to continue."
        );
      }
    };

    utterance.onerror = (event) => {
      speakingRef.current = false;
      if (!mountedRef.current) return;
      setIsSpeaking(false);

      if (event.error === "canceled" || event.error === "interrupted") {
        return;
      }

      setVoiceError(
        "Voice playback could not start on this device. You can still read every response in the chat."
      );

      if (speechQueueRef.current.length > 0) {
        speakNextRef.current?.();
      }
    };

    window.speechSynthesis.speak(utterance);
  }, []);

  useEffect(() => {
    speakNextRef.current = speakNext;
  }, [speakNext]);

  const speakReply = useCallback(
    (text) => {
      if (ttsMutedRef.current) return;
      if (!("speechSynthesis" in window)) {
        setVoiceError(
          "Voice output is unavailable in this browser. Read the response in the chat."
        );
        return;
      }
      speechQueueRef.current.push(text);
      prepareSpeechEngine();
      speakNext();
    },
    [speakNext]
  );

  const sendMessageToAI = useCallback(
    async (inputText) => {
      const text = inputText.trim();
      if (!text || isThinkingRef.current) return;

      if (recognitionRef.current && isListening) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore stop race
        }
      }

      // Stop any ongoing speech before sending a new turn
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      speechQueueRef.current = [];
      speakingRef.current = false;
      setIsSpeaking(false);

      isThinkingRef.current = true;
      setIsThinking(true);
      setVoiceError("");
      setStatusMessage(
        languageRef.current === "Kannada"
          ? "ನಿಮ್ಮ ಉತ್ತರವನ್ನು ಸಿದ್ಧಪಡಿಸುತ್ತಿದ್ದೇವೆ..."
          : "Processing your request..."
      );

      const currentRequestId = ++requestIdRef.current;

      const updatedHistory = [
        ...conversationRef.current,
        {
          role: "user",
          content: text,
        },
      ];

      setMessages((previousMessages) => [
        ...previousMessages,
        {
          role: "user",
          content: text,
          time: formatTimeStamp(),
        },
      ]);

      try {
        const headers = {
          "Content-Type": "application/json",
          "X-Session-Id": sessionIdRef.current,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        };

        const response = await fetch(apiUrl("/api/chat"), {
          method: "POST",
          headers,
          body: JSON.stringify({
            text,
            history: updatedHistory,
            preferredLanguage: languageRef.current,
            sessionId: sessionIdRef.current,
          }),
        });

        let data;
        try {
          data = await response.json();
        } catch {
          throw new Error("The backend returned an invalid response.");
        }

        if (!response.ok) {
          throw new Error(
            data.error || data.reply || "The AI receptionist could not respond."
          );
        }

        const aiReply = data.reply;
        if (typeof aiReply !== "string" || !aiReply.trim()) {
          throw new Error("The AI returned an empty response.");
        }

        if (currentRequestId !== requestIdRef.current) return;

        conversationRef.current = [
          ...updatedHistory,
          {
            role: "assistant",
            content: aiReply,
          },
        ];

        const confirmedAction = data.actionConfirmed || null;
        if (confirmedAction) {
          setLastConfirmedAction({
            action: confirmedAction,
            appointmentId: data.appointmentId,
          });
          if (typeof onAppointmentUpdated === "function") {
            onAppointmentUpdated(confirmedAction, data.appointmentId);
          }
        }

        setMessages((previousMessages) => [
          ...previousMessages,
          {
            role: "assistant",
            content: aiReply,
            time: formatTimeStamp(),
            confirmedAction,
            appointmentId: data.appointmentId,
            emergency: Boolean(data.emergency),
          },
        ]);

        setStatusMessage(
          languageRef.current === "Kannada"
            ? "ಉತ್ತರ ಸಿದ್ಧವಾಗಿದೆ."
            : "Response ready."
        );
        speakReply(aiReply);
      } catch (error) {
        if (currentRequestId !== requestIdRef.current) return;

        setVoiceError(
          error.message ||
            "Could not reach the AI receptionist. Please check your connection and try again."
        );

        setMessages((previousMessages) => [
          ...previousMessages,
          {
            role: "assistant",
            content:
              languageRef.current === "Kannada"
                ? "ಕ್ಷಮಿಸಿ, AI receptionist ಜೊತೆ ಸಂಪರ್ಕಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
                : "Sorry, I could not connect to the AI receptionist right now. Please try again in a moment.",
            time: formatTimeStamp(),
            isError: true,
          },
        ]);

        setStatusMessage(
          languageRef.current === "Kannada"
            ? "ಸಂಪರ್ಕ ದೋಷ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ."
            : "Connection issue. Please try again."
        );
      } finally {
        if (currentRequestId === requestIdRef.current) {
          isThinkingRef.current = false;
          setIsThinking(false);
        }
      }
    },
    [isListening, onAppointmentUpdated, speakReply, token]
  );

  // Auto-start booking conversation when launched from the Booking Choice Screen
  useEffect(() => {
    if (initialMode === "booking" && !initialModeSentRef.current) {
      initialModeSentRef.current = true;
      const starter =
        selectedLanguage === "Kannada"
          ? "ನಾನು ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬುಕ್ ಮಾಡಲು ಬಯಸುತ್ತೇನೆ"
          : "I want to book an appointment";
      const timer = setTimeout(() => {
        sendMessageToAI(starter);
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [initialMode, selectedLanguage, sendMessageToAI]);

  const handleLanguageSelect = (lang) => {
    if (isListening || isThinking) return;
    languageRef.current = lang;
    setInternalLanguage(lang);
    if (typeof onLanguageChange === "function") {
      onLanguageChange(lang);
    }
    setVoiceError("");
    if (lang === "Kannada") {
      setStatusMessage("ಕನ್ನಡ ಆಯ್ಕೆ ಮಾಡಲಾಗಿದೆ. ಈಗ ಮೈಕ್ರೋಫೋನ್ ಒತ್ತಿ ಮಾತನಾಡಿ.");
    } else if (lang === "Hindi") {
      setStatusMessage("हिंदी चुनी गई है। अब माइक्रोफ़ोन दबाकर बोलें।");
    } else {
      setStatusMessage("English selected. Tap the microphone to speak.");
    }
  };

  const handleTextSubmit = (event) => {
    event.preventDefault();
    const text = typedText.trim();
    if (!text || isThinkingRef.current) return;
    setTypedText("");
    sendMessageToAI(text);
  };

  const startNewConversation = async () => {
    if (isThinkingRef.current || isListening) return;

    requestIdRef.current++;
    conversationRef.current = [];
    speechQueueRef.current = [];
    speakingRef.current = false;
    setIsSpeaking(false);
    setVoiceError("");
    setLastConfirmedAction(null);

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    const oldSessionId = sessionIdRef.current;
    sessionIdRef.current = createSessionId();

    try {
      await fetch(apiUrl("/api/chat/reset"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Session-Id": oldSessionId,
        },
        body: JSON.stringify({ sessionId: oldSessionId }),
      });
    } catch {
      // Non-fatal: new sessionId already isolates the new conversation
    }

    const welcomeMessage = getWelcomeMessage(languageRef.current);
    setMessages([
      {
        role: "assistant",
        content: welcomeMessage,
        time: formatTimeStamp(),
      },
    ]);

    setTypedText("");
    setStatusMessage(
      languageRef.current === "Kannada"
        ? "ಹೊಸ ಸಂಭಾಷಣೆ ಪ್ರಾರಂಭವಾಗಿದೆ."
        : "Started a new conversation."
    );
    speakReply(welcomeMessage);
  };

  useEffect(() => {
    mountedRef.current = true;

    if ("speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
    }

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      return () => {
        mountedRef.current = false;
      };
    }

    const recognition = new SpeechRecognition();
    recognition.lang = "en-IN";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 3;

    recognition.onstart = () => {
      setIsListening(true);
      setVoiceError("");
      setStatusMessage(
        languageRef.current === "Kannada"
          ? "ಕೇಳುತ್ತಿದ್ದೇನೆ... ಕನ್ನಡದಲ್ಲಿ ಮಾತನಾಡಿ."
          : languageRef.current === "Hindi"
            ? "सुन रहा हूँ... कृपया हिंदी में बोलें।"
            : "Listening... Please speak clearly."
      );
      prepareSpeechEngine();
    };

    recognition.onresult = (event) => {
      const result = event.results[event.resultIndex] || event.results[0];
      const transcript = result?.[0]?.transcript?.trim() || "";

      if (!transcript) {
        setStatusMessage("No words detected. Please tap the mic and try again.");
        return;
      }

      setStatusMessage(`Heard: "${transcript}"`);
      sendMessageToAI(transcript);
    };

    recognition.onnomatch = () => {
      const lang = languageRef.current;
      if (lang === "Kannada") {
        setStatusMessage("ಮಾತು ಗುರುತಿಸಲಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.");
      } else if (lang === "Hindi") {
        setStatusMessage("आपकी आवाज़ समझ नहीं आई। कृपया फिर से प्रयास करें।");
      } else {
        setStatusMessage("Speech was not recognized. Please try again.");
      }
    };

    recognition.onerror = (event) => {
      setIsListening(false);
      if (event.error === "not-allowed") {
        setVoiceError(
          "Microphone access was denied. Enable microphone permission in your browser or type your message below."
        );
      } else if (event.error === "no-speech") {
        setStatusMessage("I did not hear anything. Tap the microphone to try again.");
      } else if (event.error === "audio-capture") {
        setVoiceError(
          "No microphone detected. Check your audio device or type your message below."
        );
      } else if (event.error === "network") {
        setVoiceError(
          "Speech service network error. Check your internet connection or type below."
        );
      } else if (event.error === "language-not-supported") {
        setVoiceError(
          `Speech recognition does not support ${languageRef.current} in this browser. You can still type in ${languageRef.current}.`
        );
      } else if (event.error !== "aborted") {
        setVoiceError(
          `Speech recognition error (${event.error}). You can try again or type your message.`
        );
      }
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognitionRef.current = recognition;

    return () => {
      mountedRef.current = false;
      recognition.abort();
      recognitionRef.current = null;
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleMicrophone = () => {
    const recognition = recognitionRef.current;

    if (!recognition) {
      setVoiceError(
        "Speech recognition is unavailable in this browser. Please type your message below."
      );
      return;
    }

    if (isThinkingRef.current) {
      setStatusMessage("Please wait for the current response.");
      return;
    }

    if (isListening) {
      recognition.stop();
      return;
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      speechQueueRef.current = [];
      speakingRef.current = false;
      setIsSpeaking(false);
    }

    try {
      prepareSpeechEngine();
      recognition.lang = getSpeechLanguage(languageRef.current);
      setVoiceError("");
      recognition.start();
    } catch {
      setStatusMessage("Microphone is restarting. Tap again in a moment.");
    }
  };

  const toggleMute = () => {
    const nextMuted = !ttsMuted;
    setTtsMuted(nextMuted);
    ttsMutedRef.current = nextMuted;
    if (nextMuted && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      speechQueueRef.current = [];
      speakingRef.current = false;
      setIsSpeaking(false);
    }
  };

  // Current visual state
  const voiceState = isListening
    ? "listening"
    : isThinking
      ? "processing"
      : isSpeaking
        ? "speaking"
        : "ready";

  const stateLabels = {
    listening: selectedLanguage === "Kannada" ? "ಕೇಳುತ್ತಿದ್ದೇನೆ" : "Listening",
    processing: selectedLanguage === "Kannada" ? "ಪ್ರಕ್ರಿಯೆ..." : "Processing",
    speaking: selectedLanguage === "Kannada" ? "ಮಾತನಾಡುತ್ತಿದೆ" : "Speaking",
    ready: selectedLanguage === "Kannada" ? "ಸಿದ್ಧ" : "Ready",
  };

  const quickPrompts =
    selectedLanguage === "Kannada"
      ? [
          "ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬುಕ್ ಮಾಡಿ",
          "ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ವಿವರ ನೋಡಿ",
          "ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಬದಲಾಯಿಸಿ",
          "ಲಭ್ಯವಿರುವ ವಿಭಾಗಗಳು ಯಾವುವು?",
        ]
      : [
          "Book an appointment",
          "Check my appointment",
          "Available departments",
          "Reschedule appointment",
          "Cancel appointment",
        ];

  return (
    <div className={`vr-shell ${embedded ? "is-embedded" : ""}`}>
      {!embedded && (
        <header className="vr-header">
          <div className="vr-brand">
            <div className="vr-brand-mark">
              <BrandMark size={20} />
            </div>
            <div>
              <strong>MediConnect AI</strong>
              <span>AI Voice Receptionist</span>
            </div>
          </div>

          <div className="vr-header-actions">
            {onBack && (
              <button type="button" className="vr-back-btn" onClick={onBack}>
                <ArrowLeftIcon size={16} />
                <span>Back</span>
              </button>
            )}
          </div>
        </header>
      )}

      <main className="vr-main">
        <div className="vr-hero">
          <div className="vr-hero-copy">
            <span className="vr-eyebrow">
              <SparkleIcon size={14} />
              <span>SIGNATURE AI VOICE FEATURE</span>
            </span>
            <h1>Talk to MediConnect AI</h1>
            <p>
              {selectedLanguage === "Kannada"
                ? "ಇಂಗ್ಲಿಷ್ ಅಥವಾ ಕನ್ನಡದಲ್ಲಿ ಸಹಜವಾಗಿ ಮಾತನಾಡಿ. ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್‌ಗಳನ್ನು ಸುಲಭವಾಗಿ ನಿರ್ವಹಿಸಿ."
                : "Speak naturally in English or Kannada to book, check, reschedule, or cancel appointments directly through our hospital system."}
            </p>
          </div>

          <div className="vr-hero-controls">
            <div
              className="mc-lang-toggle"
              role="group"
              aria-label="Conversation language"
            >
              <button
                type="button"
                className={`mc-lang-btn ${selectedLanguage === "English" ? "active" : ""}`}
                onClick={() => handleLanguageSelect("English")}
                disabled={isListening || isThinking}
              >
                English
              </button>
              <button
                type="button"
                className={`mc-lang-btn ${selectedLanguage === "Kannada" ? "active" : ""}`}
                onClick={() => handleLanguageSelect("Kannada")}
                disabled={isListening || isThinking}
              >
                ಕನ್ನಡ
              </button>
              <button
                type="button"
                className={`mc-lang-btn ${selectedLanguage === "Hindi" ? "active" : ""}`}
                onClick={() => handleLanguageSelect("Hindi")}
                disabled={isListening || isThinking}
                title="Hindi support"
              >
                हिन्दी
              </button>
            </div>

            <button
              type="button"
              className={`vr-mute-btn ${ttsMuted ? "is-muted" : ""}`}
              onClick={toggleMute}
              title={ttsMuted ? "Unmute AI voice" : "Mute AI voice"}
              aria-label={ttsMuted ? "Unmute AI voice" : "Mute AI voice"}
            >
              <VolumeIcon size={16} />
              <span>{ttsMuted ? "Voice Off" : "Voice On"}</span>
            </button>
          </div>
        </div>

        <div className="vr-grid">
          {/* Left: Voice Console */}
          <section className={`vr-console vr-state-${voiceState}`}>
            <div className={`vr-state-pill vr-pill-${voiceState}`} role="status" aria-live="polite">
              <span className="vr-state-dot" />
              <span>{stateLabels[voiceState]}</span>
            </div>

            <div className="vr-mic-stage">
              <button
                type="button"
                className={`vr-mic-btn vr-mic-${voiceState}`}
                onClick={handleMicrophone}
                disabled={isThinking || !speechSupported}
                aria-label={
                  isListening
                    ? "Stop listening"
                    : "Talk to MediConnect AI"
                }
              >
                <span className="vr-mic-ring vr-ring-1" aria-hidden="true" />
                <span className="vr-mic-ring vr-ring-2" aria-hidden="true" />
                <MicIcon size={38} />
              </button>
            </div>

            <div className="vr-waveform-box">
              <Waveform
                active={isListening || isThinking || isSpeaking}
                mode={voiceState}
                bars={9}
              />
            </div>

            <p className="vr-status-text" aria-live="polite">
              {statusMessage}
            </p>

            <button
              type="button"
              className={`vr-cta-btn ${isListening ? "is-stop" : ""}`}
              onClick={handleMicrophone}
              disabled={isThinking || !speechSupported}
            >
              <MicIcon size={18} />
              <span>
                {isThinking
                  ? "Processing..."
                  : isListening
                    ? "Stop Listening"
                    : "Talk to MediConnect AI"}
              </span>
            </button>

            {lastConfirmedAction && (
              <div className="vr-confirmed-banner" role="status">
                <CheckCircleIcon size={18} />
                <div>
                  <strong>
                    Backend confirmed: {lastConfirmedAction.action}
                  </strong>
                  <span>
                    Appointment #{lastConfirmedAction.appointmentId} synced with
                    your portal.
                  </span>
                </div>
              </div>
            )}

            {voiceError && (
              <div className="vr-fallback-banner" role="alert">
                <AlertIcon size={18} />
                <span>{voiceError}</span>
              </div>
            )}

            <div className="vr-console-footer">
              <button
                type="button"
                className="vr-reset-btn"
                onClick={startNewConversation}
                disabled={isThinking || isListening}
              >
                <RefreshIcon size={15} />
                <span>Start New Conversation</span>
              </button>
            </div>
          </section>

          {/* Right: Conversation Thread */}
          <section className="vr-chat-card" aria-label="Conversation history">
            <div className="vr-chat-header">
              <div>
                <h2>Conversation</h2>
                <p>
                  All booking actions are verified by the hospital backend before
                  confirmation.
                </p>
              </div>
              <span className="vr-chat-badge">
                {selectedLanguage === "Kannada"
                  ? "ಕನ್ನಡ · English"
                  : selectedLanguage === "Hindi"
                    ? "हिन्दी"
                    : "English · ಕನ್ನಡ"}
              </span>
            </div>

            <div className="vr-messages" aria-live="polite">
              {messages.map((msg, index) => (
                <div
                  key={index}
                  className={`vr-row ${msg.role === "user" ? "is-user" : "is-assistant"}`}
                >
                  <div className="vr-avatar">
                    {msg.role === "user" ? (
                      <UserIcon size={16} />
                    ) : (
                      <BrandMark size={16} />
                    )}
                  </div>

                  <div
                    className={`vr-bubble ${msg.role === "user" ? "is-user" : "is-assistant"} ${
                      msg.emergency ? "is-emergency" : ""
                    } ${msg.isError ? "is-error" : ""}`}
                  >
                    <div className="vr-bubble-meta">
                      <strong>
                        {msg.role === "user" ? "You" : "MediConnect AI"}
                      </strong>
                      {msg.time && <span>{msg.time}</span>}
                    </div>
                    <p>{msg.content}</p>
                    {msg.confirmedAction && (
                      <div className="vr-verified-chip">
                        <CheckCircleIcon size={14} />
                        <span>
                          Verified by backend ({msg.confirmedAction}
                          {msg.appointmentId ? ` #${msg.appointmentId}` : ""})
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {isThinking && (
                <div className="vr-row is-assistant">
                  <div className="vr-avatar">
                    <BrandMark size={16} />
                  </div>
                  <div className="vr-bubble is-assistant vr-typing">
                    <div className="vr-bubble-meta">
                      <strong>MediConnect AI</strong>
                    </div>
                    <div className="vr-typing-dots" aria-label="Processing">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                </div>
              )}

              <div ref={chatEndRef} />
            </div>

            <div className="vr-quick-chips" aria-label="Quick actions">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="vr-chip"
                  disabled={isThinking}
                  onClick={() => sendMessageToAI(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>

            <form onSubmit={handleTextSubmit} className="vr-input-bar">
              <input
                type="text"
                value={typedText}
                onChange={(event) => setTypedText(event.target.value)}
                placeholder={
                  selectedLanguage === "Kannada"
                    ? "ನಿಮ್ಮ ಪ್ರಶ್ನೆಯನ್ನು ಇಲ್ಲಿ ಟೈಪ್ ಮಾಡಿ..."
                    : "Type your message or ask a hospital question..."
                }
                aria-label="Type your question"
                disabled={isThinking}
              />
              <button
                type="submit"
                className="vr-send-btn"
                disabled={isThinking || !typedText.trim()}
                aria-label="Send message"
              >
                <SendIcon size={17} />
                <span>Send</span>
              </button>
            </form>
          </section>
        </div>

        <p className="vr-disclaimer">
          Demo prototype only. Do not share sensitive medical records. For
          emergencies or clinical advice, contact emergency services or qualified
          hospital staff immediately.
        </p>
      </main>
    </div>
  );
}

export default VoiceReceptionist;
