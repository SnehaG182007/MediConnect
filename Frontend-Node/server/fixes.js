// Patches server.js at install time: emergency handling, time parsing, IST.
const fs = require('fs');
let s = fs.readFileSync('server.js', 'utf8').replace(/\r\n/g, '\n');
if (s.includes('MC_FIXES')) process.exit(0);

function swap(from, to, text) {
  const a = s.indexOf(from);
  const b = s.indexOf(to, a + from.length);
  if (a < 0 || b < 0) throw new Error('fixes.js: not found: ' + from);
  s = s.slice(0, a) + text + s.slice(b);
}

swap('function isEmergencyMessage(input) {', 'function emergencyReply(', `function isEmergencyMessage(input) {
  const text = String(input || '').normalize('NFC').toLowerCase().replace(/\u2019/g, "'");
  return [
    /\\b(chest pain|difficulty (in )?breathing|trouble breathing|shortness of breath|cannot breathe|can't breathe|unable to breathe|not breathing)\\b/,
    /\\b(severe|sudden|crushing|unbearable|bad) (heart|chest) (pain|ache)\\b/,
    /\\b(heart|chest) (pain|ache|is hurting).{0,20}\\b(severe|unbearable|very bad)\\b/,
    /\\bsevere pain in (my |the )?(chest|heart)\\b/,
    /\\b(having|getting) a (heart attack|stroke)\\b/,
    /\\b(going to faint|about to faint|fainted|passed out|unconscious|not responding)\\b/,
    /\\b(heavy bleeding|severe bleeding|seizure|severe allergic reaction|overdose|stroke)\\b/,
    /\\b(ede|edhe|yede) ?(tumba )?novu\\b|\\busiraat?a.{0,15}(kashta|thondare)|\\bpra(j|g)ne (illa|thapp)/,
    /(ಎದೆ|ಹೃದಯ|chest|heart).{0,20}ನೋವು/,
    /(ಉಸಿರಾ|breathing).{0,20}(ಕಷ್ಟ|ತೊಂದರೆ|ಆಗುತ್ತಿಲ್ಲ|ಆಗ್ತಿಲ್ಲ)/,
    /ಪ್ರಜ್ಞೆ.{0,15}(ತಪ್ಪ|ಇಲ್ಲ)|ಮೂರ್ಛೆ/,
  ].some((pattern) => pattern.test(text));
}

`);

swap('function emergencyReply(language) {', 'async function checkPatientSafety(', `function emergencyReply(language, notified) {
  if (language === 'Kannada') {
    return 'ಇದು ವೈದ್ಯಕೀಯ ತುರ್ತು ಪರಿಸ್ಥಿತಿಯಾಗಿರಬಹುದು. ತಕ್ಷಣ 112 ಗೆ ಕರೆ ಮಾಡಿ. Appointment ಅಥವಾ AI ಉತ್ತರಕ್ಕಾಗಿ ಕಾಯಬೇಡಿ. ' +
      (notified ? 'ಆಸ್ಪತ್ರೆ ಸಿಬ್ಬಂದಿಗೆ ಎಚ್ಚರಿಕೆ ದಾಖಲಿಸಲಾಗಿದೆ.' : 'ಸಿಬ್ಬಂದಿಗೆ ಮಾಹಿತಿ ತಲುಪಿರುವುದನ್ನು ದೃಢೀಕರಿಸಲು ಆಗಲಿಲ್ಲ.');
  }
  return 'This may be a medical emergency. Severe chest pain or trouble breathing needs urgent care. Call 112 or your local emergency number now. Do not wait for an appointment or for this assistant. ' +
    (notified ? 'An urgent alert has been recorded for hospital staff.' : 'I could not confirm that hospital staff have been notified.');
}

`);

swap('async function checkPatientSafety(', '// ============', `async function recordEmergency(req, text) {
  const attempt = (async () => {
    const patient = await getVerifiedPatientFromRequest(req);
    if (!patient) return false;
    await flaskRequest('/api/escalations/ai-detected', {
      method: 'POST',
      body: { patient_id: patient.patientId, reason: text.slice(0, 500), priority: 'Urgent' },
    });
    return true;
  })().catch((error) => {
    console.error('Escalation not recorded:', error.message);
    return false;
  });
  // Never hold back emergency guidance for a slow server.
  let timer;
  const limit = new Promise((resolve) => { timer = setTimeout(() => resolve(false), 6000); });
  const result = await Promise.race([attempt, limit]);
  clearTimeout(timer);
  return result;
}

`);

swap('    // SAFETY CHECK\n', '    // CANCELLATION FLOW', `    // SAFETY CHECK
    if (isEmergencyMessage(text)) {
      const notified = await recordEmergency(req, text);
      return await sendChatReply(res, emergencyReply(languagePreference, notified), languagePreference, {
        success: true,
        emergency: true,
        priority: 'Urgent',
        staffNotified: notified,
      });
    }

`);

// "2 PM", "2 p.m." and "2:00" now all mean 02:00 PM.
swap("    .toUpperCase()\n    .replace(/\\./g, ':')", "\n    .replace(/[.!?,]/g, '')", `    .toUpperCase()
    .replace(/\\b([AP])\\.\\s*M\\b\\.?/g, '$1M')
    .replace(/(?<![:.\\d])(\\d{1,2})\\s*(AM|PM)\\b/g, '$1:00 $2')
    .replace(/\\./g, ':')`);
swap('  if (meridiem) {\n    if (hour < 1', '  const suffix', `  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    if (meridiem === 'PM' && hour !== 12) hour += 12;
  } else if (hour >= 1 && hour <= 6) {
    hour += 12;
  }

`);

fs.writeFileSync('server.js', "// MC_FIXES\nprocess.env.TZ = 'Asia/Kolkata';\n" + s);
console.log('fixes.js applied');
