// ============================================================
// MEDICONNECT AI - HOSPITAL RECEPTIONIST
// Node.js + Express + Gemini AI + Flask + SQLite
// ============================================================

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { GoogleGenAI } = require('@google/genai');

const {
  getHospitalDetails,
  findHospitalFAQ,
} = require('./hospitalData');

const app = express();
const PORT = process.env.PORT || 5001;

const FLASK_API_BASE_URL = (
  process.env.FLASK_API_BASE_URL || 'http://127.0.0.1:5000'
).replace(/\/+$/, '');

const INTERNAL_API_KEY = (process.env.INTERNAL_API_KEY || '').trim();

const ALLOWED_CORS_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  ...(process.env.CORS_ORIGIN || process.env.FRONTEND_URL || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean),
]);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_CORS_ORIGINS.has(origin.replace(/\/+$/, ''))) {
        return callback(null, true);
      }
      return callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Session-Id'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  })
);
app.use(express.json({ limit: '1mb' }));
app.disable('x-powered-by');

// GEMINI CONFIGURATION
const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY);
if (!hasGeminiKey) {
  console.warn(
    'WARNING: GEMINI_API_KEY is missing from server/.env. General AI answers will return a configuration notice, while booking/lookup/FAQ flows remain available.'
  );
}

const ai = hasGeminiKey
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
    })
  : null;

// FLASK API HELPER
async function flaskRequest(endpoint, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const internalHeaders = INTERNAL_API_KEY
      ? { 'X-Internal-Key': INTERNAL_API_KEY }
      : {};

    const response = await fetch(
      `${FLASK_API_BASE_URL}${endpoint}`,
      {
        method: options.method || 'GET',
        headers: {
          Accept: 'application/json',
          ...internalHeaders,
          ...(options.headers || {}),
          ...(options.body !== undefined
            ? { 'Content-Type': 'application/json' }
            : {}),
        },
        ...(options.body !== undefined
          ? { body: JSON.stringify(options.body) }
          : {}),
        signal: controller.signal,
      }
    );

    const responseText = await response.text();
    let data;

    try {
      data = responseText ? JSON.parse(responseText) : {};
    } catch {
      data = { message: responseText };
    }

    if (
      response.status === 404 &&
      endpoint.startsWith('/api/patients/verify')
    ) {
      return data;
    }

    if (!response.ok) {
      const error = new Error(
        data.error ||
        data.message ||
        `Flask returned HTTP ${response.status}`
      );

      error.status = response.status;
      error.data = data;
      throw error;
    }

    return data;
  } finally {
    clearTimeout(timeout);
  }
}

// HEALTH CHECK
app.get('/', (req, res) => {
  res.json({
    success: true,
    service: 'MediConnect AI',
    message: 'MediConnect AI backend is running!',
    flaskBackend: FLASK_API_BASE_URL,
  });
});

app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    status: 'healthy',
    service: 'MediConnect AI Node Server',
    geminiConfigured: hasGeminiKey,
  });
});

app.get('/api/flask-health', async (req, res) => {
  try {
    const data = await flaskRequest('/api/health');

    res.json({
      success: true,
      message: 'Flask backend connection successful.',
      flask: data,
    });
  } catch (error) {
    console.error('Flask health error:', error.message);

    res.status(502).json({
      success: false,
      error: 'Unable to connect to Flask backend.',
      details: error.message,
    });
  }
});

// HOSPITAL KNOWLEDGE
async function buildHospitalKnowledge() {
  const data = getHospitalDetails();

  try {
    const [departmentResult, doctorResult] = await Promise.all([
      flaskRequest('/api/departments'),
      flaskRequest('/api/doctors'),
    ]);

    return JSON.stringify({
      hospital: data.hospital,
      departments: departmentResult.departments || [],
      doctors: doctorResult.doctors || {},
      appointmentInformation: data.appointmentInformation,
      faqs: data.faqs,
    }, null, 2);
  } catch (error) {
    console.error(
      'Unable to load live hospital knowledge:',
      error.message
    );

    return JSON.stringify(data, null, 2);
  }
}

app.get('/api/hospital-info', async (req, res) => {
  try {
    const baseData = getHospitalDetails();

    const [departmentResult, doctorResult] = await Promise.all([
      flaskRequest('/api/departments'),
      flaskRequest('/api/doctors'),
    ]);

    const data = {
      ...baseData,
      departments: departmentResult.departments || [],
      doctors: doctorResult.doctors || {},
    };

    res.json({ success: true, data });
  } catch (error) {
    console.error('Hospital info error:', error.message);

    res.status(502).json({
      success: false,
      error: 'Unable to load live hospital information.',
    });
  }
});

// FLASK API PROXY
const ALLOWED_FLASK_PATHS = [
  '/api/auth',
  '/api/patients',
  '/api/patient',
  '/api/doctors',
  '/api/departments',
  '/api/availability',
  '/api/appointments',
  '/api/conversations',
  '/api/journey',
  '/api/queue',
  '/api/billing',
  '/api/reports',
  '/api/notifications',
  '/api/supervisor/dashboard',
  '/api/staff',
  '/api/supervisor/staff',
  '/api/escalations',
  '/api/audit-logs',
  '/api/safety/check',
];

function isAllowedFlaskPath(path) {
  return ALLOWED_FLASK_PATHS.some(
    (allowed) =>
      path === allowed || path.startsWith(`${allowed}/`)
  );
}

app.use('/api/hospital', async (req, res) => {
  try {
    const requestedPath = req.path;

    if (!requestedPath || requestedPath === '/') {
      return res.status(400).json({
        success: false,
        error: 'A hospital API path is required.',
      });
    }

    const flaskPath = requestedPath.startsWith('/api/')
      ? requestedPath
      : `/api${requestedPath}`;

    if (!isAllowedFlaskPath(flaskPath)) {
      return res.status(403).json({
        success: false,
        error: 'This hospital API route is not allowed.',
      });
    }

    const allowedMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

    if (!allowedMethods.includes(req.method)) {
      return res.status(405).json({
        success: false,
        error: 'HTTP method not supported.',
      });
    }

    const queryString = new URLSearchParams(req.query).toString();
    const endpoint = flaskPath + (queryString ? `?${queryString}` : '');

    const options = {
      method: req.method,
      headers: {
        ...(req.headers.authorization
          ? { Authorization: req.headers.authorization }
          : {}),
      },
    };

    if (req.method !== 'GET') {
      options.body = req.body;
    }

    const data = await flaskRequest(endpoint, options);
    res.json(data);
  } catch (error) {
    console.error('Flask proxy error:', error.message);
    res.status(error.status || 502).json({
      success: false,
      error: error.message || 'Hospital backend request failed.',
    });
  }
});

// CONVERSATION STATE
const bookingSessions = new Map();

function getSessionKey(req) {
  return String(
    req.body?.sessionId ||
    req.headers['x-session-id'] ||
    req.ip ||
    'default-session'
  );
}

function getBookingState(req) {
  return bookingSessions.get(getSessionKey(req));
}

function setBookingState(req, state) {
  bookingSessions.set(getSessionKey(req), {
    ...state,
    updatedAt: Date.now(),
  });
}

function clearBookingState(req) {
  bookingSessions.delete(getSessionKey(req));
}

function isSessionExpired(state) {
  return Boolean(
    state &&
    state.updatedAt &&
    Date.now() - state.updatedAt > 30 * 60 * 1000
  );
}

// Periodically prune expired voice conversation sessions
setInterval(() => {
  for (const [key, state] of bookingSessions.entries()) {
    if (isSessionExpired(state)) {
      bookingSessions.delete(key);
    }
  }
}, 10 * 60 * 1000).unref();

app.post('/api/chat/reset', (req, res) => {
  clearBookingState(req);
  res.json({ success: true, message: 'Conversation session reset.' });
});

async function getVerifiedPatientFromRequest(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  try {
    const me = await flaskRequest('/api/auth/me', {
      headers: { Authorization: authHeader },
    });
    if (me?.success && me.user?.role === 'patient' && me.user?.patient_id) {
      return {
        patientId: me.user.patient_id,
        patientName: me.user.display_name || me.user.username,
        phone: me.user.phone || null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

// COMMON HELPERS
function bookingReply(language, english, kannada) {
  return language === 'Kannada' ? kannada : english;
}

function formatKannadaReply(reply, language) {
  if (language !== 'Kannada') return reply;

  const months = {
    '01': 'ಜನವರಿ',
    '02': 'ಫೆಬ್ರವರಿ',
    '03': 'ಮಾರ್ಚ್',
    '04': 'ಏಪ್ರಿಲ್',
    '05': 'ಮೇ',
    '06': 'ಜೂನ್',
    '07': 'ಜುಲೈ',
    '08': 'ಆಗಸ್ಟ್',
    '09': 'ಸೆಪ್ಟೆಂಬರ್',
    '10': 'ಅಕ್ಟೋಬರ್',
    '11': 'ನವೆಂಬರ್',
    '12': 'ಡಿಸೆಂಬರ್'
  };

  return String(reply)
    .replace(/\b\d{4}-(\d{2})-(\d{2})\b/g, (match, month, day) => {
      return `${months[month]} ${Number(day)}ರಂದು`;
    })
    .replace(/\b(\d{1,2}):(\d{2})\s*(AM|PM)\b/gi,
      (match, hourText, minuteText, periodText) => {
        let hour = Number(hourText);
        const minute = Number(minuteText);
        const period = periodText.toUpperCase();

        let spokenPeriod;

        if (period === 'AM') {
          spokenPeriod = hour < 6 ? 'ಬೆಳಗಿನ' : 'ಬೆಳಿಗ್ಗೆ';
        } else if (hour >= 5 && hour <= 7) {
          spokenPeriod = 'ಸಂಜೆ';
        } else if (hour >= 8) {
          spokenPeriod = 'ರಾತ್ರಿ';
        } else {
          spokenPeriod = 'ಮಧ್ಯಾಹ್ನ';
        }

        const displayHour = hour % 12 || 12;

        return minute === 0
          ? `${spokenPeriod} ${displayHour} ಗಂಟೆ`
          : `${spokenPeriod} ${displayHour} ಗಂಟೆ ${minute} ನಿಮಿಷ`;
      }
    );
}

// SEND RESPONSE IN SELECTED LANGUAGE
async function sendChatReply(res, reply, language, extra = {}) {
  let finalReply = formatKannadaReply(reply, language);

  if (language === 'Hindi') {
    try {
      const translation = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        store: false,
        input: `
Translate the following hospital receptionist response into
natural, polite Hindi using Devanagari script.

Rules:
- Reply only in Hindi.
- Preserve doctor names exactly.
- Preserve appointment IDs and phone numbers.
- Preserve dates and times accurately.
- Do not change medical or appointment details.
- Do not add new information.

TEXT:
${String(reply)}
`,
      });

      if (translation.output_text?.trim()) {
        finalReply = translation.output_text.trim();
      }
    } catch (error) {
      console.error('Hindi translation error:', error.message);
    }
  }

  return res.json({
    ...extra,
    reply: finalReply,
  });
}

function normalizeAnswer(input) {
  return String(input || '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[.,!?।॥]/g, '')
    .replace(/\s+/g, ' ');
}
function isYes(input) {
  const value = normalizeAnswer(input);

  return /^(yes|yeah|yep|yup|correct|confirm|confirmed|sure|okay|ok|book it|proceed|go ahead|हाँ|हां|जी हाँ|जी हां|हाँ जी|हां जी|बिल्कुल|ठीक है|कर दीजिए|ಹೌದು|ಹೌದು ಸರಿ|ಸರಿ|ಆಗಲಿ|ಮಾಡಿ|ಮಾಡಬಹುದು|ಖಚಿತ|ಖಚಿತಪಡಿಸಿ|ಹೌದು ಖಚಿತ)$/.test(value);
}
function isNo(input) {
  const value = normalizeAnswer(input);

  return /^(no|nope|nah|don't|do not|not now|stop|cancel|नहीं|नही|जी नहीं|जी नहीं चाहिए|मत कीजिए|नहीं चाहिए|ಬೇಡ|ಇಲ್ಲ|ಮಾಡಬೇಡಿ|ಬೇಡಪ್ಪ|ಸಧ್ಯಕ್ಕೆ ಬೇಡ)$/.test(value);
}
function phoneDigits(value) {
  return String(value || '').replace(/\D/g, '').slice(-10);
}

function extractPhone(input) {
  const text = String(input || '').trim();

  const match = text.match(/(?:\+91[\s-]?)?([6-9]\d{9})/);

  if (match) {
    return match[1];
  }

  const digits = text.replace(/\D/g, '');

  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return digits;
  }

  if (
    digits.length === 12 &&
    digits.startsWith('91') &&
    /^[6-9]/.test(digits.slice(2))
  ) {
    return digits.slice(2);
  }

  return null;
}

function extractNumericId(input) {
  const match = String(input).match(/\b(\d+)\b/);
  return match ? match[1] : null;
}

function extractPatientId(data) {
  if (!data || typeof data !== 'object') return null;

  return (
    data.patient_id ??
    data.patientId ??
    data.patient?.id ??
    data.patient?.patient_id ??
    data.data?.patient_id ??
    data.data?.patient?.id ??
    data.id ??
    null
  );
}

// DATE AND TIME HELPERS
const TIME_SLOTS = [
  '09:00 AM',
  '09:30 AM',
  '10:00 AM',
  '10:30 AM',
  '11:00 AM',
  '11:30 AM',
  '02:00 PM',
  '02:30 PM',
  '03:00 PM',
  '03:30 PM',
];

function normalizeTime(value) {
  if (!value) return null;

  let text = String(value)
    .normalize('NFC')
    .trim()
    .toUpperCase()
    .replace(/\./g, ':')
    .replace(/[.!?,]/g, '')
    .replace(/\s+/g, ' ');

  const kannadaMatch = text.match(/(\d{1,2})\s*ಗಂಟೆ(?:ಗೆ)?/);

  if (kannadaMatch) {
    let hour = Number(kannadaMatch[1]);

    if (hour >= 1 && hour <= 6) {
      hour += 12;
    }

    text = `${hour}:00`;
  }

  const match = text.match(
    /\b(\d{1,2})\s*:\s*(\d{2})\s*(AM|PM)?\b/
  );

  if (!match) return null;

  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[3];

  if (minute > 59 || hour < 0 || hour > 23) return null;

  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    if (meridiem === 'PM' && hour !== 12) hour += 12;
  }

  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 || 12;

  return `${String(displayHour).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${suffix}`;
}


function parseAppointmentDate(input) {
  if (!input) return null;

  let value = String(input)
    .normalize('NFC')
    .trim()
    .replace(/[,।॥]/g, ' ')
    .replace(/\s+/g, ' ');

  // Hindi and Kannada month names
  const monthTranslations = {
    // Hindi
    'जनवरी': 'January',
    'फरवरी': 'February',
    'मार्च': 'March',
    'अप्रैल': 'April',
    'मई': 'May',
    'जून': 'June',
    'जुलाई': 'July',
    'अगस्त': 'August',
    'सितंबर': 'September',
    'सितम्बर': 'September',
    'अक्टूबर': 'October',
    'नवंबर': 'November',
    'नवम्बर': 'November',
    'दिसंबर': 'December',
    'दिसम्बर': 'December',

    // Kannada
    'ಜನವರಿ': 'January',
    'ಫೆಬ್ರವರಿ': 'February',
    'ಮಾರ್ಚ್': 'March',
    'ಏಪ್ರಿಲ್': 'April',
    'ಮೇ': 'May',
    'ಜೂನ್': 'June',
    'ಜುಲೈ': 'July',
    'ಆಗಸ್ಟ್': 'August',
    'ಸೆಪ್ಟೆಂಬರ್': 'September',
    'ಅಕ್ಟೋಬರ್': 'October',
    'ನವೆಂಬರ್': 'November',
    'ಡಿಸೆಂಬರ್': 'December'
  };

  for (const [nativeMonth, englishMonth] of Object.entries(monthTranslations)) {
    value = value.replaceAll(nativeMonth, englishMonth);
  }

  let year;
  let month;
  let day;
  let match;

  // YYYY-MM-DD
  match = value.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);

  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    // DD/MM/YYYY
    match = value.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);

    if (match) {
      day = Number(match[1]);
      month = Number(match[2]);
      year = Number(match[3]);
    } else {
      const monthNames = {
        jan: 1, january: 1,
        feb: 2, february: 2,
        mar: 3, march: 3,
        apr: 4, april: 4,
        may: 5,
        jun: 6, june: 6,
        jul: 7, july: 7,
        aug: 8, august: 8,
        sep: 9, sept: 9, september: 9,
        oct: 10, october: 10,
        nov: 11, november: 11,
        dec: 12, december: 12
      };

      const monthPattern =
        'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|' +
        'jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|' +
        'oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';

      const dayFirst = new RegExp(
        '\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(' +
        monthPattern + ')\\s+(\\d{4})\\b',
        'i'
      );

      const monthFirst = new RegExp(
        '\\b(' + monthPattern +
        ')\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s+(\\d{4})\\b',
        'i'
      );

      match = value.match(dayFirst);

      if (match) {
        day = Number(match[1]);
        month = monthNames[match[2].toLowerCase()];
        year = Number(match[3]);
      } else {
        match = value.match(monthFirst);

        if (match) {
          month = monthNames[match[1].toLowerCase()];
          day = Number(match[2]);
          year = Number(match[3]);
        } else {
          return null;
        }
      }
    }
  }

  if (!year || !month || !day) return null;

  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const requested = new Date(year, month - 1, day);

  if (requested < today) return null;

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function findDepartment(input, departments) {
  const text = String(input || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[.,!?।॥]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text || !Array.isArray(departments)) {
    return null;
  }

  const departmentAliases = {
    'Cardiology': [
      'cardiology', 'cardiologist',
      'ಕಾರ್ಡಿಯಾಲಜಿ', 'ಹೃದ್ರೋಗ', 'ಹೃದಯರೋಗ',
      'कार्डियोलॉजी', 'हृदय रोग', 'हृदय रोग विभाग'
    ],

    'Neurology': [
      'neurology', 'neurologist',
      'ನ್ಯೂರಾಲಜಿ', 'ನರರೋಗ', 'ನರವಿಜ್ಞಾನ',
      'न्यूरोलॉजी', 'तंत्रिका विज्ञान', 'तंत्रिका रोग'
    ],

    'Orthopedics': [
      'orthopedics', 'orthopedic',
      'ಆರ್ಥೋಪೆಡಿಕ್ಸ್', 'ಮೂಳೆ', 'ಅಸ್ಥಿರೋಗ',
      'ऑर्थोपेडिक्स', 'अस्थि रोग', 'हड्डी रोग'
    ],

    'General Medicine': [
      'general medicine', 'general',
      'ಜನರಲ್ ಮೆಡಿಸಿನ್', 'ಸಾಮಾನ್ಯ ವೈದ್ಯಕೀಯ',
      'जनरल मेडिसिन', 'सामान्य चिकित्सा', 'सामान्य चिकित्सा विभाग'
    ],

    'Dermatology': [
      'dermatology', 'dermatologist',
      'ಡರ್ಮಟಾಲಜಿ', 'ಚರ್ಮರೋಗ', 'ಚರ್ಮ ರೋಗ',
      'डर्मेटोलॉजी', 'त्वचा रोग', 'त्वचा रोग विभाग'
    ]
  };

  for (const department of departments) {
    const name = String(department);
    const aliases = departmentAliases[name] || [name];

    if (
      text.includes(name.toLowerCase()) ||
      aliases.some(alias => text.includes(alias.toLowerCase()))
    ) {
      return department;
    }
  }

  return null;
}

// FIND DOCTOR - ENGLISH, HINDI AND KANNADA
function findDoctor(input, doctors) {
  const text = String(input || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[.,!?।॥]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text || !Array.isArray(doctors)) {
    return null;
  }

  const doctorAliases = {
    'ananya': [
      'ananya',
      'डॉ अनन्या',
      'डॉक्टर अनन्या',
      'अनन्या',
      'ಡಾ ಅನನ್ಯಾ',
      'ಡಾಕ್ಟರ್ ಅನನ್ಯಾ',
      'ಅನನ್ಯಾ'
    ],

    'verma': [
      'verma',
      'डॉ वर्मा',
      'डॉक्टर वर्मा',
      'वर्मा',
      'ಡಾ ವರ್ಮಾ',
      'ಡಾಕ್ಟರ್ ವರ್ಮಾ',
      'ವರ್ಮಾ'
    ],

    'sharma': [
      'sharma',
      'डॉ शर्मा',
      'डॉक्टर शर्मा',
      'शर्मा',
      'ಡಾ ಶರ್ಮಾ',
      'ಡಾಕ್ಟರ್ ಶರ್ಮಾ',
      'ಶರ್ಮಾ'
    ],

    'mehta': [
      'mehta',
      'डॉ मेहता',
      'डॉक्टर मेहता',
      'मेहता',
      'ಡಾ ಮೆಹತಾ',
      'ಡಾಕ್ಟರ್ ಮೆಹತಾ',
      'ಮೆಹತಾ'
    ],

    'kumar': [
      'kumar',
      'डॉ कुमार',
      'डॉक्टर कुमार',
      'कुमार',
      'ಡಾ ಕುಮಾರ್',
      'ಡಾಕ್ಟರ್ ಕುಮಾರ್',
      'ಕುಮಾರ್'
    ],

    'rao': [
      'rao',
      'डॉ राव',
      'डॉक्टर राव',
      'राव',
      'ಡಾ ರಾವ್',
      'ಡಾಕ್ಟರ್ ರಾವ್',
      'ರಾವ್'
    ],

    'reddy': [
      'reddy',
      'डॉ रेड्डी',
      'डॉक्टर रेड्डी',
      'रेड्डी',
      'ಡಾ ರೆಡ್ಡಿ',
      'ಡಾಕ್ಟರ್ ರೆಡ್ಡಿ',
      'ರೆಡ್ಡಿ'
    ],

    'patel': [
      'patel',
      'डॉ पटेल',
      'डॉक्टर पटेल',
      'पटेल',
      'ಡಾ ಪಟೇಲ್',
      'ಡಾಕ್ಟರ್ ಪಟೇಲ್',
      'ಪಟೇಲ್'
    ],

    'priya': [
      'priya',
      'डॉ प्रिया',
      'डॉक्टर प्रिया',
      'प्रिया',
      'ಡಾ ಪ್ರಿಯಾ',
      'ಡಾಕ್ಟರ್ ಪ್ರಿಯಾ',
      'ಪ್ರಿಯಾ'
    ],

    'arjun': [
      'arjun',
      'डॉ अर्जुन',
      'डॉक्टर अर्जुन',
      'अर्जुन',
      'ಡಾ ಅರ್ಜುನ್',
      'ಡಾಕ್ಟರ್ ಅರ್ಜುನ್',
      'ಅರ್ಜುನ್'
    ]
  };

  for (const doctor of doctors) {
    const doctorName = String(doctor)
      .normalize('NFC')
      .toLowerCase()
      .replace(/[.,!?।॥]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const matchedName = Object.keys(doctorAliases).find(
      name => doctorName.includes(name)
    );

    const aliases = matchedName
      ? doctorAliases[matchedName]
      : [doctorName];

    if (
      text === doctorName ||
      text.includes(doctorName) ||
      aliases.some(alias => text.includes(alias))
    ) {
      return doctor;
    }
  }

  return null;
}

// APPOINTMENT AND JOURNEY HELPERS
async function getAllAppointments() {
  const result = await flaskRequest('/api/appointments');

  if (Array.isArray(result)) return result;
  if (Array.isArray(result.appointments)) return result.appointments;

  return [];
}

async function findVerifiedAppointment(appointmentId, phone) {
  const appointments = await getAllAppointments();

  const appointment = appointments.find(
    (item) => String(item.id) === String(appointmentId)
  );

  if (!appointment) {
    return { found: false, reason: 'not_found' };
  }

  if (
    !phone ||
    phoneDigits(appointment.patient_phone) !== phoneDigits(phone)
  ) {
    return { found: false, reason: 'phone_mismatch' };
  }

  return { found: true, appointment };
}

async function updatePatientJourney(
  patientId,
  appointmentId,
  status,
  notes
) {
  if (!patientId) {
    console.warn('Journey update skipped: patient ID is missing.');
    return;
  }

  try {
    await flaskRequest('/api/journey', {
      method: 'POST',
      body: {
        patient_id: patientId,
        appointment_id: appointmentId,
        stage: 'Appointment',
        status,
        notes,
      },
    });
  } catch (error) {
    console.error('Journey update failed:', error.message);
  }
}

function formatAppointment(appointment) {
  return [
    `Appointment ID: ${appointment.id}`,
    `Patient: ${appointment.patient_name || 'Not available'}`,
    `Department: ${appointment.department || 'Not available'}`,
    `Doctor: ${appointment.doctor_name || 'Not available'}`,
    `Date: ${appointment.appointment_date || 'Not available'}`,
    `Time: ${appointment.appointment_time || 'Not available'}`,
    `Status: ${appointment.status || 'Not available'}`,
  ].join('\n');
}

// SAFETY HELPERS
function isEmergencyMessage(input) {
  return /\b(chest pain|difficulty breathing|trouble breathing|shortness of breath|cannot breathe|can't breathe|unconscious|stroke|heavy bleeding|severe bleeding|seizure|not breathing|severe allergic reaction|overdose)\b/i
    .test(String(input));
}

function emergencyReply(language) {
  if (language === 'Kannada') {
    return 'ಇದು ತುರ್ತು ಪರಿಸ್ಥಿತಿಯಾಗಿರಬಹುದು. ದಯವಿಟ್ಟು ತಕ್ಷಣ ವೈದ್ಯಕೀಯ ಸಹಾಯ ಪಡೆಯಿರಿ ಅಥವಾ ಸ್ಥಳೀಯ ತುರ್ತು ಸೇವೆಗಳನ್ನು ಸಂಪರ್ಕಿಸಿ. ಅಪಾಯದಲ್ಲಿದ್ದರೆ appointment booking ಗಾಗಿ ಕಾಯಬೇಡಿ.';
  }

  return 'Your symptoms may require urgent medical attention. Please seek immediate medical help or contact your local emergency services now. Do not wait for an appointment if you may be in danger.';
}

async function checkPatientSafety(text, patientId) {
  try {
    const body = { text };

    if (patientId) {
      body.patient_id = patientId;
    }

    return await flaskRequest('/api/safety/check', {
      method: 'POST',
      body,
    });
  } catch (error) {
    console.error('Safety API check failed:', error.message);

    return {
      safety_flag: isEmergencyMessage(text),
      api_error: true,
    };
  }
}
// ============================================================
// APPOINTMENT CANCELLATION FLOW
// ============================================================

function isCancellationIntent(input) {
  const value = String(input || '');
  if (/\b(stop booking|cancel this booking flow|cancel booking flow|start over|forget it)\b/i.test(value)) {
    return false;
  }
  return /\b(cancel|cancellation|cancel my appointment|cancel appointment)\b/i.test(value) ||
    /ರದ್ದು|ರದ್ದುಪಡಿಸಿ|ಕ್ಯಾನ್ಸಲ್/.test(value);
}

async function handleCancellationMessage(req, text, language) {
  let state = getBookingState(req);
  const input = String(text).trim();

  const t = (english, kannada) =>
    bookingReply(language, english, kannada);

  if (isCancellationIntent(input) && state?.flow !== 'cancellation') {
    state = {
      flow: 'cancellation',
      stage: 'appointmentId',
    };

    setBookingState(req, state);

    return t(
      'Please enter your appointment ID.',
      'ದಯವಿಟ್ಟು ನಿಮ್ಮ appointment ID ನೀಡಿ.'
    );
  }

  if (!state || state.flow !== 'cancellation') return null;

  if (isSessionExpired(state)) {
    clearBookingState(req);

    return t(
      'Your cancellation session expired. Please start again.',
      'ನಿಮ್ಮ cancellation session ಅವಧಿ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಪ್ರಾರಂಭಿಸಿ.'
    );
  }

  if (state.stage === 'appointmentId') {
    const appointmentId = extractNumericId(input);

    if (!appointmentId) {
      return t(
        'Please enter a valid numeric appointment ID.',
        'ದಯವಿಟ್ಟು ಸರಿಯಾದ ಸಂಖ್ಯೆಯ appointment ID ನೀಡಿ.'
      );
    }

    state.appointmentId = appointmentId;
    state.stage = 'phone';
    setBookingState(req, state);

    return t(
      'Please enter the registered 10-digit mobile number for this appointment.',
      'ಈ appointment ಗೆ ನೋಂದಾಯಿಸಿದ 10 ಅಂಕಿಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನೀಡಿ.'
    );
  }

  if (state.stage === 'phone') {
    const phone = extractPhone(input);

    if (!phone) {
      return t(
        'Please enter a valid 10-digit mobile number.',
        'ದಯವಿಟ್ಟು ಸರಿಯಾದ 10 ಅಂಕಿಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನೀಡಿ.'
      );
    }

    const verification = await findVerifiedAppointment(
      state.appointmentId,
      phone
    );

    if (!verification.found) {
      clearBookingState(req);

      return t(
        'I could not verify that appointment with the supplied details. Please check the appointment ID and registered phone number.',
        'ನೀಡಿದ ವಿವರಗಳಿಂದ appointment ಪರಿಶೀಲಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. Appointment ID ಮತ್ತು ನೋಂದಾಯಿತ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ಪರಿಶೀಲಿಸಿ.'
      );
    }

    const appointment = verification.appointment;

    if (
      ['cancelled', 'completed'].includes(
        String(appointment.status).toLowerCase()
      )
    ) {
      clearBookingState(req);

      return t(
        `This appointment is already ${appointment.status}. It cannot be cancelled again.`,
        `ಈ appointment ಈಗಾಗಲೇ ${appointment.status} ಆಗಿದೆ. ಮತ್ತೆ ರದ್ದುಪಡಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.`
      );
    }

    state.patientId = appointment.patient_id;
    state.stage = 'confirmation';
    setBookingState(req, state);

    return t(
      `I found your appointment with ${appointment.doctor_name} on ${appointment.appointment_date} at ${appointment.appointment_time}. Do you confirm cancellation? Please answer yes or no.`,
      `${appointment.doctor_name} ಅವರೊಂದಿಗೆ ${appointment.appointment_date} ರಂದು ${appointment.appointment_time} ಸಮಯದ appointment ಕಂಡುಬಂದಿದೆ. ರದ್ದುಪಡಿಸಲು ಖಚಿತವೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ತಿಳಿಸಿ.`
    );
  }

  if (state.stage === 'confirmation') {
    if (isNo(input)) {
      clearBookingState(req);

      return t(
        'Okay. Your appointment has not been cancelled.',
        'ಸರಿ. ನಿಮ್ಮ appointment ರದ್ದುಪಡಿಸಿಲ್ಲ.'
      );
    }

    if (!isYes(input)) {
      return t(
        'Please answer yes to confirm cancellation or no to keep your appointment.',
        'ರದ್ದುಪಡಿಸಲು ಹೌದು ಅಥವಾ ಉಳಿಸಿಕೊಳ್ಳಲು ಇಲ್ಲ ಎಂದು ತಿಳಿಸಿ.'
      );
    }

    try {
      const result = await flaskRequest(
        `/api/appointments/${encodeURIComponent(state.appointmentId)}/status`,
        {
          method: 'PUT',
          body: { status: 'Cancelled' },
        }
      );

      if (String(result.status || '').toLowerCase() !== 'cancelled') {
        throw new Error('Flask did not confirm cancellation.');
      }

      if (!result.journey_logged) {
        await updatePatientJourney(
          state.patientId,
          Number(state.appointmentId),
          'Cancelled',
          'Appointment cancelled through AI receptionist.'
        );
      }

      const appointmentId = state.appointmentId;
      clearBookingState(req);

      return {
        reply: t(
          `Your appointment ${appointmentId} has been successfully cancelled.`,
          `ನಿಮ್ಮ appointment ${appointmentId} ಯಶಸ್ವಿಯಾಗಿ ರದ್ದುಪಡಿಸಲಾಗಿದೆ.`
        ),
        actionConfirmed: 'cancelled',
        appointmentId: Number(appointmentId),
      };
    } catch (error) {
      console.error('Cancellation error:', error.message);
      clearBookingState(req);

      return t(
        'The hospital system did not confirm cancellation. Please try again or contact hospital staff.',
        'ಆಸ್ಪತ್ರೆಯ system cancellation ಖಚಿತಪಡಿಸಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.'
      );
    }
  }

  return null;
}

// ============================================================
// APPOINTMENT LOOKUP FLOW
// ============================================================

function isLookupIntent(input) {
  const value = String(input || '');
  return /\b(check|check my|view|show|get|find|look up).{0,30}\b(appointment|booking)\b|\bappointment details\b|\bbooking details\b/i
    .test(value) ||
    /(ಅಪಾಯಿಂಟ್|ನೇಮಕಾತಿ).{0,25}(ನೋಡಿ|ಪರಿಶೀಲಿಸಿ|ವಿವರ|ಸ್ಥಿತಿ|ಚೆಕ್)/.test(value);
}

async function handleLookupMessage(req, text, language) {
  let state = getBookingState(req);
  const input = String(text).trim();

  const t = (english, kannada) =>
    bookingReply(language, english, kannada);

  if (isLookupIntent(input) && state?.flow !== 'lookup') {
    state = {
      flow: 'lookup',
      stage: 'appointmentId',
    };

    setBookingState(req, state);

    return t(
      'Please enter your appointment ID.',
      'ದಯವಿಟ್ಟು ನಿಮ್ಮ appointment ID ನೀಡಿ.'
    );
  }

  if (!state || state.flow !== 'lookup') return null;

  if (isSessionExpired(state)) {
    clearBookingState(req);

    return t(
      'Your lookup session expired. Please start again.',
      'ನಿಮ್ಮ lookup session ಅವಧಿ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಪ್ರಾರಂಭಿಸಿ.'
    );
  }

  if (state.stage === 'appointmentId') {
    const appointmentId = extractNumericId(input);

    if (!appointmentId) {
      return t(
        'Please enter a valid numeric appointment ID.',
        'ದಯವಿಟ್ಟು ಸರಿಯಾದ ಸಂಖ್ಯೆಯ appointment ID ನೀಡಿ.'
      );
    }

    state.appointmentId = appointmentId;
    state.stage = 'phone';
    setBookingState(req, state);

    return t(
      'Please enter the registered 10-digit mobile number for this appointment.',
      'ಈ appointment ಗೆ ನೋಂದಾಯಿಸಿದ 10 ಅಂಕಿಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನೀಡಿ.'
    );
  }

  if (state.stage === 'phone') {
    const phone = extractPhone(input);

    if (!phone) {
      return t(
        'Please enter a valid 10-digit mobile number.',
        'ದಯವಿಟ್ಟು ಸರಿಯಾದ 10 ಅಂಕಿಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನೀಡಿ.'
      );
    }

    try {
      const verification = await findVerifiedAppointment(
        state.appointmentId,
        phone
      );

      clearBookingState(req);

      if (!verification.found) {
        return t(
          'I could not verify an appointment using those details. Please check your appointment ID and registered phone number.',
          'ಆ ವಿವರಗಳಿಂದ appointment ಪರಿಶೀಲಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. Appointment ID ಮತ್ತು ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ಪರಿಶೀಲಿಸಿ.'
        );
      }

      return t(
        `Here are your appointment details:\n${formatAppointment(verification.appointment)}`,
        `ನಿಮ್ಮ appointment ವಿವರಗಳು:\n${formatAppointment(verification.appointment)}`
      );
    } catch (error) {
      console.error('Appointment lookup error:', error.message);
      clearBookingState(req);

      return t(
        'I could not retrieve your appointment details. Please try again later.',
        'ನಿಮ್ಮ appointment ವಿವರಗಳನ್ನು ಪಡೆಯಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.'
      );
    }
  }

  return null;
}

// ============================================================
// APPOINTMENT RESCHEDULING FLOW
// ============================================================

function isRescheduleIntent(input) {
  const value = String(input || '');
  return /\b(reschedule|change my appointment|change appointment|change the appointment|postpone appointment)\b/i
    .test(value) ||
    /ರೀಶೆಡ್ಯೂಲ್|ಬದಲಾಯಿಸಿ|ಬೇರೆ ದಿನ|ಬೇರೆ ಸಮಯ/.test(value);
}

async function checkRescheduleAvailability(state, language, req) {
  const query = new URLSearchParams({
    doctor_name: state.doctor,
    department: state.department,
    appointment_date: state.newDate,
  });

  const result = await flaskRequest(
    `/api/availability?${query.toString()}`
  );

  const slots = result.available_slots || [];

  if (!slots.length) {
    state.stage = 'newDate';
    delete state.newDate;
    delete state.availableSlots;
    setBookingState(req, state);

    return bookingReply(
      language,
      'There are no available slots for that doctor on this date. Please choose another date.',
      'ಆ ದಿನಾಂಕದಲ್ಲಿ ಸಮಯ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಬೇರೆ ದಿನಾಂಕ ಆಯ್ಕೆ ಮಾಡಿ.'
    );
  }

  state.availableSlots = slots;
  state.stage = 'newTime';
  setBookingState(req, state);

  return bookingReply(
    language,
    `Available times are: ${slots.join(', ')}. Which time would you prefer?`,
    `ಲಭ್ಯವಿರುವ ಸಮಯಗಳು: ${slots.join(', ')}. ಯಾವ ಸಮಯ ಬೇಕು?`
  );
}

async function handleRescheduleMessage(req, text, language) {
  let state = getBookingState(req);
  const input = String(text).trim();

  const t = (english, kannada) =>
    bookingReply(language, english, kannada);

  if (isRescheduleIntent(input) && state?.flow !== 'reschedule') {
    state = {
      flow: 'reschedule',
      stage: 'appointmentId',
    };

    setBookingState(req, state);

    return t(
      'Please enter the appointment ID you want to reschedule.',
      'ನೀವು reschedule ಮಾಡಲು ಬಯಸುವ appointment ID ನೀಡಿ.'
    );
  }

  if (!state || state.flow !== 'reschedule') return null;

  if (isSessionExpired(state)) {
    clearBookingState(req);

    return t(
      'Your rescheduling session expired. Please start again.',
      'ನಿಮ್ಮ rescheduling session ಅವಧಿ ಮುಗಿದಿದೆ. ಮತ್ತೆ ಪ್ರಾರಂಭಿಸಿ.'
    );
  }

  if (state.stage === 'appointmentId') {
    const appointmentId = extractNumericId(input);

    if (!appointmentId) {
      return t(
        'Please enter a valid numeric appointment ID.',
        'ದಯವಿಟ್ಟು ಸರಿಯಾದ ಸಂಖ್ಯೆಯ appointment ID ನೀಡಿ.'
      );
    }

    state.appointmentId = appointmentId;
    state.stage = 'phone';
    setBookingState(req, state);

    return t(
      'Please enter the registered 10-digit mobile number for this appointment.',
      'ಈ appointment ಗೆ ನೋಂದಾಯಿಸಿದ 10 ಅಂಕಿಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನೀಡಿ.'
    );
  }

  if (state.stage === 'phone') {
    const phone = extractPhone(input);

    if (!phone) {
      return t(
        'Please enter a valid 10-digit mobile number.',
        'ದಯವಿಟ್ಟು ಸರಿಯಾದ 10 ಅಂಕಿಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನೀಡಿ.'
      );
    }

    const verification = await findVerifiedAppointment(
      state.appointmentId,
      phone
    );

    if (!verification.found) {
      clearBookingState(req);

      return t(
        'I could not verify that appointment. Please check the ID and registered phone number.',
        'ಆ appointment ಪರಿಶೀಲಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ID ಮತ್ತು ನೋಂದಾಯಿತ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ಪರಿಶೀಲಿಸಿ.'
      );
    }

    const appointment = verification.appointment;
    const status = String(appointment.status || '').toLowerCase();

    if (!['booked', 'confirmed'].includes(status)) {
      clearBookingState(req);

      return t(
        `This appointment has status ${appointment.status}. Only Booked or Confirmed appointments can be rescheduled.`,
        `ಈ appointment ನ status ${appointment.status}. Booked ಅಥವಾ Confirmed appointments ಮಾತ್ರ reschedule ಮಾಡಬಹುದು.`
      );
    }

    state.patientId = appointment.patient_id;
    state.department = appointment.department;
    state.doctor = appointment.doctor_name;
    state.oldDate = appointment.appointment_date;
    state.oldTime = appointment.appointment_time;
    state.stage = 'newDate';

    setBookingState(req, state);

    return t(
      `I found your appointment with ${state.doctor} on ${state.oldDate} at ${state.oldTime}. What new date would you prefer?`,
      `${state.doctor} ಅವರೊಂದಿಗೆ ${state.oldDate} ರಂದು ${state.oldTime} ಸಮಯದ appointment ಕಂಡುಬಂದಿದೆ. ಯಾವ ಹೊಸ ದಿನಾಂಕ ಬೇಕು?`
    );
  }

  if (state.stage === 'newDate') {
    const newDate = parseAppointmentDate(input);

    if (!newDate) {
      return t(
        'Please enter a valid future date, such as 2026-12-20.',
        'ದಯವಿಟ್ಟು ಸರಿಯಾದ ಭವಿಷ್ಯದ ದಿನಾಂಕ ನೀಡಿ. ಉದಾಹರಣೆ: 2026-12-20.'
      );
    }

    if (newDate === state.oldDate) {
      return t(
        'That is already your current appointment date. Please enter a different date.',
        'ಅದು ನಿಮ್ಮ ಈಗಿನ appointment ದಿನಾಂಕವೇ ಆಗಿದೆ. ಬೇರೆ ದಿನಾಂಕ ನೀಡಿ.'
      );
    }

    state.newDate = newDate;
    setBookingState(req, state);

    return await checkRescheduleAvailability(state, language, req);
  }

  if (state.stage === 'newTime') {
    const requestedTime = normalizeTime(input);

    if (
      !requestedTime ||
      !state.availableSlots.includes(requestedTime)
    ) {
      return t(
        `Please choose one of the available times: ${state.availableSlots.join(', ')}.`,
        `ಲಭ್ಯವಿರುವ ಸಮಯಗಳಲ್ಲಿ ಒಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ: ${state.availableSlots.join(', ')}.`
      );
    }

    state.newTime = requestedTime;
    state.stage = 'confirmation';
    setBookingState(req, state);

    return t(
      `Please confirm the change: ${state.newDate} at ${state.newTime}, instead of ${state.oldDate} at ${state.oldTime}. Should I reschedule it? Answer yes or no.`,
      `${state.oldDate} ರಂದು ${state.oldTime} ಬದಲಿಗೆ ${state.newDate} ರಂದು ${state.newTime} ಗೆ ಬದಲಾಯಿಸಲು ಖಚಿತವೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ತಿಳಿಸಿ.`
    );
  }

  if (state.stage === 'confirmation') {
    if (isNo(input)) {
      clearBookingState(req);

      return t(
        'Okay. Your original appointment has not been changed.',
        'ಸರಿ. ನಿಮ್ಮ ಹಳೆಯ appointment ಬದಲಾಯಿಸಿಲ್ಲ.'
      );
    }

    if (!isYes(input)) {
      return t(
        'Please answer yes to confirm rescheduling or no to keep your original appointment.',
        'Reschedule ಮಾಡಲು ಹೌದು ಅಥವಾ ಹಳೆಯ appointment ಉಳಿಸಿಕೊಳ್ಳಲು ಇಲ್ಲ ಎಂದು ತಿಳಿಸಿ.'
      );
    }

    const query = new URLSearchParams({
      doctor_name: state.doctor,
      department: state.department,
      appointment_date: state.newDate,
    });

    const latestAvailability = await flaskRequest(
      `/api/availability?${query.toString()}`
    );

    if (!(latestAvailability.available_slots || []).includes(state.newTime)) {
      state.stage = 'newDate';
      delete state.newDate;
      delete state.newTime;

      setBookingState(req, state);

      return t(
        'That time is no longer available. Please choose another date.',
        'ಆ ಸಮಯ ಈಗ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಬೇರೆ ದಿನಾಂಕ ಆಯ್ಕೆ ಮಾಡಿ.'
      );
    }

    const result = await flaskRequest(
      `/api/appointments/${encodeURIComponent(state.appointmentId)}/reschedule`,
      {
        method: 'PUT',
        body: {
          appointment_date: state.newDate,
          appointment_time: state.newTime,
          doctor_name: state.doctor,
          department: state.department,
        },
      }
    );

    if (result.success === false || result.error) {
      throw new Error(result.error || 'Rescheduling was not confirmed.');
    }

    if (!result.journey_logged) {
      await updatePatientJourney(
        state.patientId,
        Number(state.appointmentId),
        'Completed',
        `Appointment rescheduled to ${state.newDate} at ${state.newTime}.`
      );
    }

    const appointmentId = state.appointmentId;
    const newDate = state.newDate;
    const newTime = state.newTime;

    clearBookingState(req);

    return {
      reply: t(
        `Your appointment ${appointmentId} has been rescheduled successfully. New date: ${newDate}. New time: ${newTime}.`,
        `ನಿಮ್ಮ appointment ${appointmentId} ಯಶಸ್ವಿಯಾಗಿ reschedule ಆಗಿದೆ. ಹೊಸ ದಿನಾಂಕ: ${newDate}. ಹೊಸ ಸಮಯ: ${newTime}.`
      ),
      actionConfirmed: 'rescheduled',
      appointmentId: Number(appointmentId),
    };
  }

  return null;
}
// ============================================================
// APPOINTMENT BOOKING INTENT
// ============================================================

function isBookingIntent(input) {
  const text = String(input || '').toLowerCase();

  const patterns = [
    /\b(book|booking|schedule|appointment)\b/,
    /\b(make|need|want|request)\s+(an?\s+)?appointment\b/,
    /\bappointment\s+(please|needed|required)\b/,
    /अपॉइंटमेंट|नियुक्ति|बुकिंग|बुक/,
    /ಅಪಾಯಿಂಟ್ಮೆಂಟ್|ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್|ನೇಮಕಾತಿ|ಬುಕ್|ಬುಕಿಂಗ್/,
  ];

  return patterns.some((pattern) => pattern.test(text));
}

// ============================================================
// CHECK APPOINTMENT AVAILABILITY
// ============================================================

async function checkAvailability(state, language, req) {
  if (!state.doctor || !state.department || !state.date) {
    throw new Error(
      'Cannot check availability: doctor, department or date is missing.'
    );
  }

  const query = new URLSearchParams({
    doctor_name: state.doctor,
    department: state.department,
    appointment_date: state.date,
  });

  const result = await flaskRequest(
    `/api/availability?${query.toString()}`
  );

  const availableSlots = result.available_slots || [];

  if (!availableSlots.length) {
    state.stage = 'date';
    delete state.date;
    delete state.availableSlots;

    setBookingState(req, state);

    return bookingReply(
      language,
      'There are no available slots for that doctor on that date. Please choose another date.',
      'ಆ ದಿನಾಂಕದಲ್ಲಿ ಆ ವೈದ್ಯರಿಗೆ ಸಮಯ ಲಭ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಬೇರೆ ದಿನಾಂಕ ಆಯ್ಕೆ ಮಾಡಿ.'
    );
  }

  state.availableSlots = availableSlots;
  state.stage = 'time';

  setBookingState(req, state);

  return bookingReply(
    language,
    `Available slots for ${state.doctor} on ${state.date}: ${availableSlots.join(', ')}. Which time would you prefer?`,
    `${state.date} ರಂದು ${state.doctor} ಅವರಿಗೆ ಲಭ್ಯವಿರುವ ಸಮಯಗಳು: ${availableSlots.join(', ')}. ಯಾವ ಸಮಯ ಬೇಕು?`
  );
}

// ============================================================
// PATIENT REGISTRATION RECOVERY
// ============================================================

async function registerOrRecoverPatient(state) {
  try {
    const registration = await flaskRequest('/api/patients', {
      method: 'POST',
      body: {
        name: state.patientName,
        phone: state.phone,
      },
    });

    const patientId = extractPatientId(registration);

    if (patientId) {
      return {
        patientId,
        created: true,
      };
    }

    const verification = await flaskRequest(
      `/api/patients/verify?phone=${encodeURIComponent(state.phone)}`
    );

    if (verification.exists && verification.patient) {
      const recoveredId = extractPatientId(verification.patient);

      if (recoveredId) {
        return {
          patientId: recoveredId,
          created: false,
        };
      }
    }

    throw new Error(
      'Registration response did not include a patient ID.'
    );
  } catch (error) {
    if (error.status === 409) {
      const verification = await flaskRequest(
        `/api/patients/verify?phone=${encodeURIComponent(state.phone)}`
      );

      if (verification.exists && verification.patient) {
        const patientId = extractPatientId(verification.patient);

        if (patientId) {
          return {
            patientId,
            created: false,
          };
        }
      }
    }

    throw error;
  }
}

// ============================================================
// DETERMINISTIC APPOINTMENT BOOKING FLOW
// ============================================================

async function handleBookingMessage(req, text, language) {
  let state = getBookingState(req);
  const input = String(text).trim();

  const t = (english, kannada) =>
    bookingReply(language, english, kannada);

  if (isSessionExpired(state)) {
    clearBookingState(req);
    state = null;
  }

  if (state?.flow && state.flow !== 'booking') {
    return null;
  }

  if (
    state &&
    /\b(stop booking|cancel this booking flow|start over|forget it)\b/i.test(input)
  ) {
    clearBookingState(req);

    return t(
      'Okay, I have stopped this appointment booking process.',
      'ಸರಿ, appointment booking ಪ್ರಕ್ರಿಯೆಯನ್ನು ನಿಲ್ಲಿಸಿದ್ದೇನೆ.'
    );
  }

  if (!state && isBookingIntent(input)) {
    state = {
      flow: 'booking',
      stage: 'department',
      createdAt: Date.now(),
    };

    setBookingState(req, state);
  }

  if (!state || state.flow !== 'booking') return null;

  try {
    const departmentResult = await flaskRequest('/api/departments');
    const departments = departmentResult.departments || [];

    const doctorResult = await flaskRequest('/api/doctors');
    const groupedDoctors = doctorResult.doctors || {};

    // 1. DEPARTMENT
    if (state.stage === 'department') {
      const department = findDepartment(input, departments);

      if (!department) {
        return t(
          `Which department would you like to visit? Available departments: ${departments.join(', ')}.`,
          `ಯಾವ ವಿಭಾಗಕ್ಕೆ appointment ಬೇಕು? ಲಭ್ಯವಿರುವ ವಿಭಾಗಗಳು: ${departments.join(', ')}.`
        );
      }

      const doctors = groupedDoctors[department] || [];

      if (!doctors.length) {
        clearBookingState(req);

        return t(
          'I could not verify doctors for that department. Please contact hospital staff.',
          'ಆ ವಿಭಾಗದ ವೈದ್ಯರನ್ನು ಪರಿಶೀಲಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಆಸ್ಪತ್ರೆಯ ಸಿಬ್ಬಂದಿಯನ್ನು ಸಂಪರ್ಕಿಸಿ.'
        );
      }

      state.department = department;
      state.doctors = doctors;
      state.stage = 'doctor';

      setBookingState(req, state);

      return t(
        `You selected ${department}. Available doctors are ${doctors.join(', ')}. Which doctor would you prefer?`,
        `${department} ವಿಭಾಗವನ್ನು ಆಯ್ಕೆ ಮಾಡಿದ್ದೀರಿ. ಲಭ್ಯವಿರುವ ವೈದ್ಯರು: ${doctors.join(', ')}. ಯಾವ ವೈದ್ಯರನ್ನು ಆಯ್ಕೆ ಮಾಡುತ್ತೀರಿ?`
      );
    }

    // 2. DOCTOR
    if (state.stage === 'doctor') {
      const doctor = findDoctor(input, state.doctors || []);

      if (!doctor) {
        return t(
          `Please choose one of these doctors: ${(state.doctors || []).join(', ')}.`,
          `ಈ ವೈದ್ಯರಲ್ಲಿ ಒಬ್ಬರನ್ನು ಆಯ್ಕೆ ಮಾಡಿ: ${(state.doctors || []).join(', ')}.`
        );
      }

      state.doctor = doctor;
      state.stage = 'date';

      setBookingState(req, state);

      return t(
        `You selected ${doctor}. What date would you like? You can say 27 December 2026 or enter 2026-12-27.`,
        `${doctor} ಅವರನ್ನು ಆಯ್ಕೆ ಮಾಡಿದ್ದೀರಿ. ಯಾವ ದಿನಾಂಕ ಬೇಕು? 27 December 2026 ಅಥವಾ 2026-12-27 ಎಂದು ಹೇಳಬಹುದು.`
      );
    }

    // 3. DATE
    if (state.stage === 'date') {
      const date = parseAppointmentDate(input);

      if (!date) {
        return t(
          'Please provide a valid future date. You can enter YYYY-MM-DD or say the date in words.',
          'ದಯವಿಟ್ಟು ಸರಿಯಾದ ಭವಿಷ್ಯದ ದಿನಾಂಕ ನೀಡಿ. YYYY-MM-DD ಮಾದರಿಯಲ್ಲಿ ಅಥವಾ ಪದಗಳಲ್ಲಿ ದಿನಾಂಕ ಹೇಳಬಹುದು.'
        );
      }

      state.date = date;

      // If the user is already authenticated as a verified patient, reuse their verified identity
      const verifiedPatient = await getVerifiedPatientFromRequest(req);
      if (verifiedPatient && verifiedPatient.patientId) {
        state.patientId = verifiedPatient.patientId;
        state.patientName = verifiedPatient.patientName;
        state.phone = verifiedPatient.phone || state.phone;
        state.stage = 'availability';
        setBookingState(req, state);
        return await checkAvailability(state, language, req);
      }

      state.stage = 'phone';
      setBookingState(req, state);

      return t(
        'Please enter your 10-digit mobile number to verify your patient registration.',
        'ನಿಮ್ಮ patient registration ಪರಿಶೀಲಿಸಲು 10 ಅಂಕಿಗಳ ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯನ್ನು ನೀಡಿ.'
      );
    }

    // 4. VERIFY PATIENT
    if (state.stage === 'phone') {
      const phone = extractPhone(input);

      if (!phone) {
        return t(
          'I could not read that number. Please enter the 10 digits using your keypad.',
          'ಆ ಸಂಖ್ಯೆಯನ್ನು ಗುರುತಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು keypad ಬಳಸಿ 10 ಅಂಕಿಗಳನ್ನು ನಮೂದಿಸಿ.'
        );
      }

      const verification = await flaskRequest(
        `/api/patients/verify?phone=${encodeURIComponent(phone)}`
      );

      state.phone = phone;

      if (verification.exists && verification.patient) {
        state.patientId = extractPatientId(verification.patient);
        state.patientName = verification.patient.name;

        if (!state.patientId) {
          throw new Error(
            'Patient verification did not return a patient ID.'
          );
        }

        state.stage = 'availability';
        setBookingState(req, state);

        return await checkAvailability(state, language, req);
      }

      state.stage = 'newPatientName';
      setBookingState(req, state);

      return t(
        'I could not find a patient record for that number. What is your full name?',
        'ಈ ಸಂಖ್ಯೆಗೆ patient record ಸಿಗಲಿಲ್ಲ. ನಿಮ್ಮ ಪೂರ್ಣ ಹೆಸರನ್ನು ನೀಡಿ.'
      );
    }

    // 5. NEW PATIENT NAME
    if (state.stage === 'newPatientName') {
      const name = input
        .replace(/^(my name is|i am|i'm)\s+/i, '')
        .trim();

      if (
        name.length < 2 ||
        name.length > 100 ||
        /^\d+$/.test(name)
      ) {
        return t(
          'Please provide your full name.',
          'ದಯವಿಟ್ಟು ನಿಮ್ಮ ಪೂರ್ಣ ಹೆಸರನ್ನು ನೀಡಿ.'
        );
      }

      state.patientName = name;
      state.stage = 'registrationConsent';

      setBookingState(req, state);

      return t(
        `May I register ${name} with the mobile number ending in ${state.phone.slice(-4)} so we can continue? Please answer yes or no.`,
        `${name} ಎಂಬ ಹೆಸರಿನಲ್ಲಿ ನೋಂದಾಯಿಸಬಹುದೇ? ಮೊಬೈಲ್ ಸಂಖ್ಯೆಯ ಕೊನೆಯ ನಾಲ್ಕು ಅಂಕಿಗಳು ${state.phone.slice(-4)}. ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ತಿಳಿಸಿ.`
      );
    }

    // 6. REGISTRATION CONSENT
    if (state.stage === 'registrationConsent') {
      if (isNo(input)) {
        clearBookingState(req);

        return t(
          'I will not register you without permission. Please contact hospital staff if you need help.',
          'ನಿಮ್ಮ ಅನುಮತಿಯಿಲ್ಲದೆ ನೋಂದಾಯಿಸುವುದಿಲ್ಲ. ಸಹಾಯಕ್ಕಾಗಿ ಆಸ್ಪತ್ರೆಯ ಸಿಬ್ಬಂದಿಯನ್ನು ಸಂಪರ್ಕಿಸಿ.'
        );
      }

      if (!isYes(input)) {
        return t(
          'Please answer yes or no. I need your permission before creating a patient record.',
          'Patient record ಸೃಷ್ಟಿಸುವ ಮೊದಲು ನಿಮ್ಮ ಅನುಮತಿ ಅಗತ್ಯ. ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ತಿಳಿಸಿ.'
        );
      }

      const registrationResult = await registerOrRecoverPatient(state);

      state.patientId = registrationResult.patientId;

      if (!state.patientId) {
        throw new Error('Patient ID could not be confirmed.');
      }

      state.stage = 'availability';
      setBookingState(req, state);

      const availabilityReply = await checkAvailability(
        state,
        language,
        req
      );

      return t(
        `Your patient registration is confirmed. ${availabilityReply}`,
        `ನಿಮ್ಮ patient registration ಖಚಿತವಾಗಿದೆ. ${availabilityReply}`
      );
    }

    // 7. AVAILABILITY
    if (state.stage === 'availability') {
      return await checkAvailability(state, language, req);
    }

    // 8. SELECT TIME
    if (state.stage === 'time') {
      const requestedTime = normalizeTime(input);

      if (
        !requestedTime ||
        !state.availableSlots.includes(requestedTime)
      ) {
        return t(
          `Please choose one of these available times: ${state.availableSlots.join(', ')}.`,
          `ಲಭ್ಯವಿರುವ ಸಮಯಗಳಲ್ಲಿ ಒಂದನ್ನು ಆಯ್ಕೆ ಮಾಡಿ: ${state.availableSlots.join(', ')}.`
        );
      }

      state.time = requestedTime;
      state.stage = 'finalConfirmation';

      setBookingState(req, state);

      return t(
        `Please confirm: ${state.department}, ${state.doctor}, on ${state.date} at ${state.time}. Shall I book this appointment? Answer yes or no.`,
        `${state.department}, ${state.doctor}, ದಿನಾಂಕ ${state.date}, ಸಮಯ ${state.time}. ಈ appointment book ಮಾಡಲೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ತಿಳಿಸಿ.`
      );
    }

    // 9. FINAL CONFIRMATION
    if (state.stage === 'finalConfirmation') {
      if (isNo(input)) {
        state.stage = 'date';
        delete state.date;
        delete state.time;
        delete state.availableSlots;

        setBookingState(req, state);

        return t(
          'No appointment was booked. What new date would you prefer?',
          'ಯಾವುದೇ appointment book ಮಾಡಿಲ್ಲ. ಯಾವ ಹೊಸ ದಿನಾಂಕ ಬೇಕು?'
        );
      }

      if (!isYes(input)) {
        return t(
          'Please answer yes to book this appointment or no to choose another date.',
          'Appointment book ಮಾಡಲು ಹೌದು ಅಥವಾ ಬೇರೆ ದಿನಾಂಕ ಆಯ್ಕೆ ಮಾಡಲು ಇಲ್ಲ ಎಂದು ತಿಳಿಸಿ.'
        );
      }

      if (!state.patientId) {
        throw new Error('Patient ID is missing before appointment booking.');
      }

      const query = new URLSearchParams({
        doctor_name: state.doctor,
        department: state.department,
        appointment_date: state.date,
      });

      const latestAvailability = await flaskRequest(
        `/api/availability?${query.toString()}`
      );

      const latestSlots = latestAvailability.available_slots || [];

      if (!latestSlots.includes(state.time)) {
        state.stage = 'availability';
        delete state.time;

        setBookingState(req, state);

        return await checkAvailability(state, language, req);
      }

      const booking = await flaskRequest('/api/appointments', {
        method: 'POST',
        body: {
          patient_id: state.patientId,
          department: state.department,
          doctor_name: state.doctor,
          appointment_date: state.date,
          appointment_time: state.time,
        },
      });

      const appointmentId =
        booking.appointment_id ??
        booking.id ??
        booking.appointment?.id;

      if (!appointmentId) {
        throw new Error(
          booking.message ||
          booking.error ||
          'Booking API did not return an appointment ID.'
        );
      }

      if (!booking.journey_logged) {
        await updatePatientJourney(
          state.patientId,
          appointmentId,
          'Completed',
          'Appointment booked through AI receptionist.'
        );
      }

      const reply = t(
        `Your appointment is successfully booked. Appointment ID: ${appointmentId}. Department: ${state.department}. Doctor: ${booking.doctor_name || state.doctor}. Date: ${booking.appointment_date || state.date}. Time: ${booking.appointment_time || state.time}. Please save your appointment ID.`,
        `ನಿಮ್ಮ appointment ಯಶಸ್ವಿಯಾಗಿ book ಆಗಿದೆ. Appointment ID: ${appointmentId}. ವಿಭಾಗ: ${state.department}. ವೈದ್ಯರು: ${booking.doctor_name || state.doctor}. ದಿನಾಂಕ: ${booking.appointment_date || state.date}. ಸಮಯ: ${booking.appointment_time || state.time}. Appointment ID ಉಳಿಸಿಕೊಳ್ಳಿ.`
      );

      clearBookingState(req);
      return {
        reply,
        actionConfirmed: 'booked',
        appointmentId: Number(appointmentId),
      };
    }

    return null;

  } catch (error) {
    console.error('Appointment booking error:', error.message);

    if (error.status === 409) {
      state.stage = 'availability';
      delete state.time;
      setBookingState(req, state);

      return t(
        'That slot was just booked by someone else. I will check the latest availability.',
        'ಆ ಸಮಯವನ್ನು ಇನ್ನೊಬ್ಬರು ಈಗಾಗಲೇ book ಮಾಡಿದ್ದಾರೆ. ಲಭ್ಯತೆಯನ್ನು ಮತ್ತೆ ಪರಿಶೀಲಿಸುತ್ತೇನೆ.'
      );
    }

    return t(
      'The hospital system could not confirm that operation. Your appointment has not been confirmed. Please try again or contact hospital staff.',
      'ಆಸ್ಪತ್ರೆಯ system ಆ ಕಾರ್ಯವನ್ನು ಖಚಿತಪಡಿಸಲಿಲ್ಲ. ನಿಮ್ಮ appointment confirm ಆಗಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಸಿಬ್ಬಂದಿಯನ್ನು ಸಂಪರ್ಕಿಸಿ.'
    );
  }
}

// ============================================================
// PART 5: AI CHAT ENDPOINT
// ============================================================

app.post('/api/chat', async (req, res) => {
  try {
    const {
      text,
      history = [],
      selectedLanguage,
      preferredLanguage,
      language,
    } = req.body || {};

    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({
        success: false,
        reply: 'Please enter your message.',
      });
    }

    if (text.length > 5000) {
      return res.status(400).json({
        success: false,
        reply: 'Your message is too long. Please shorten it.',
      });
    }

    // LANGUAGE SELECTION
    const normalizedLanguage = String(
      selectedLanguage ?? preferredLanguage ?? language ?? 'English'
    ).trim().toLowerCase();

    const languagePreference =
      ['kannada', 'kn', 'kn-in', 'ಕನ್ನಡ'].includes(normalizedLanguage)
        ? 'Kannada'
        : ['hindi', 'hi', 'hi-in', 'हिंदी'].includes(normalizedLanguage)
          ? 'Hindi'
          : 'English';

    // SAFETY CHECK
    const safetyResult = await checkPatientSafety(text);

    if (
      safetyResult?.safety_flag === true ||
      safetyResult?.isEmergency === true ||
      isEmergencyMessage(text)
    ) {
      return await sendChatReply(
        res,
        emergencyReply(languagePreference),
        languagePreference,
        {
          success: true,
          emergency: true,
          priority: 'Urgent',
        }
      );
    }

    // CANCELLATION FLOW
    const cancellationResult = await handleCancellationMessage(
      req,
      text,
      languagePreference
    );

    if (cancellationResult) {
      const payload = typeof cancellationResult === 'object'
        ? cancellationResult
        : { reply: cancellationResult };
      return await sendChatReply(
        res,
        payload.reply,
        languagePreference,
        {
          success: true,
          ...(payload.actionConfirmed
            ? {
                actionConfirmed: payload.actionConfirmed,
                appointmentId: payload.appointmentId,
              }
            : {}),
        }
      );
    }

    // APPOINTMENT LOOKUP FLOW
    const lookupResult = await handleLookupMessage(
      req,
      text,
      languagePreference
    );

    if (lookupResult) {
      return await sendChatReply(
        res,
        lookupResult,
        languagePreference,
        { success: true }
      );
    }

    // RESCHEDULE FLOW
    const rescheduleResult = await handleRescheduleMessage(
      req,
      text,
      languagePreference
    );

    if (rescheduleResult) {
      const payload = typeof rescheduleResult === 'object'
        ? rescheduleResult
        : { reply: rescheduleResult };
      return await sendChatReply(
        res,
        payload.reply,
        languagePreference,
        {
          success: true,
          ...(payload.actionConfirmed
            ? {
                actionConfirmed: payload.actionConfirmed,
                appointmentId: payload.appointmentId,
              }
            : {}),
        }
      );
    }

    // APPOINTMENT BOOKING FLOW
    const bookingResult = await handleBookingMessage(
      req,
      text,
      languagePreference
    );

    if (bookingResult) {
      const payload = typeof bookingResult === 'object'
        ? bookingResult
        : { reply: bookingResult };
      return await sendChatReply(
        res,
        payload.reply,
        languagePreference,
        {
          success: true,
          ...(payload.actionConfirmed
            ? {
                actionConfirmed: payload.actionConfirmed,
                appointmentId: payload.appointmentId,
              }
            : {}),
        }
      );
    }

    // GENERAL AI RECEPTIONIST
    const hospitalKnowledge = await buildHospitalKnowledge();
    const faqResult = findHospitalFAQ(text);

    if (!ai) {
      const fallback = faqResult || bookingReply(
        languagePreference,
        'AI general Q&A is temporarily unavailable because the AI key is not configured. You can still book, check, reschedule, or cancel appointments directly!',
        'AI ಸಾಮಾನ್ಯ ಪ್ರಶ್ನೋತ್ತರ ಸೇವೆ ತಾತ್ಕಾಲಿಕವಾಗಿ ಲಭ್ಯವಿಲ್ಲ. ಆದರೂ ನೀವು appointment book, check, reschedule ಅಥವಾ cancel ಮಾಡಬಹುದು!'
      );
      return await sendChatReply(res, fallback, languagePreference, { success: true });
    }

    const conversationHistory = Array.isArray(history)
      ? history
          .slice(-10)
          .map((item) => {
            const role =
              item.role === 'assistant' || item.role === 'model'
                ? 'assistant'
                : 'user';

            return `${role}: ${String(
              item.content || item.text || ''
            )}`;
          })
          .join('\n')
      : '';

    const prompt = `
You are MediConnect AI, a helpful and professional hospital receptionist.

YOUR RESPONSIBILITIES:
- Help patients with hospital information.
- Explain departments and available doctors.
- Help patients understand appointment procedures.
- Answer general hospital-related questions.
- Guide patients politely and clearly.
- Never invent appointment confirmations.
- Never claim an appointment is booked unless the backend confirms it.
- Never invent doctors, departments, fees, timings, or hospital policies.
- Do not diagnose medical conditions or prescribe medicines.
- For emergencies, advise the patient to seek immediate medical attention.

LANGUAGE RULES:
- Respond strictly in the selected language.
- If Hindi is selected, use natural Hindi in Devanagari script.
- Never reply in English when Hindi is selected.
- If Kannada is selected, use natural Kannada script.
- If English is selected, use English.
- Do not mix languages unnecessarily.
- Do not write dates as YYYY-MM-DD in patient-facing replies.
- Use natural date and time expressions.
- Keep replies concise and conversational.
- Ask only one relevant question at a time.

SELECTED LANGUAGE:
${languagePreference}

HOSPITAL INFORMATION:
${hospitalKnowledge}

RELEVANT FAQ:
${faqResult
  ? JSON.stringify(faqResult, null, 2)
  : 'No matching FAQ found.'}

PREVIOUS CONVERSATION:
${conversationHistory || 'No previous conversation.'}

PATIENT MESSAGE:
${text}

Provide a helpful receptionist response in the selected language.
`;

    const response = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      store: false,
      input: prompt,
    });

    const reply =
      response.output_text?.trim() ||
      'I am sorry, I could not process that. Could you please try again?';

    return await sendChatReply(
      res,
      reply,
      languagePreference,
      { success: true }
    );

  } catch (error) {
    console.error('Chat endpoint error:', error);

    return res.status(500).json({
      success: false,
      reply:
        'Sorry, something went wrong. Please try again in a moment.',
    });
  }
});


// ============================================================
// START SERVER
// ============================================================

app.listen(PORT, () => {
  console.log('==========================================');
  console.log('MediConnect AI Node.js backend running');
  console.log(`Port: ${PORT}`);
  console.log(`Flask API: ${FLASK_API_BASE_URL}`);
  console.log('==========================================');
});


