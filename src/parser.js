// VoiceRx parser: turns a doctor's spoken dictation (English, Hinglish, Indian accents)
// into a structured OPD note. Runs fully offline, no API keys needed.
import { DRUGS, TESTS } from './drugs.js';

// ---------- 1. Normalisation: Hinglish / Devanagari / number words ----------
const DEVANAGARI_DIGITS = { '०': 0, '१': 1, '२': 2, '३': 3, '४': 4, '५': 5, '६': 6, '७': 7, '८': 8, '९': 9 };

// Hindi words (romanised and Devanagari) mapped to English equivalents.
const HINGLISH = [
  [/\b(bukhar|bukhaar|बुखार)\b/g, 'fever'], [/\b(khansi|khaansi|खांसी|खाँसी)\b/g, 'cough'],
  [/\b(sar dard|sir dard|sardard|सिर दर्द|सर दर्द)\b/g, 'headache'], [/\b(pet dard|पेट दर्द)\b/g, 'abdominal pain'],
  [/\b(badan dard|बदन दर्द)\b/g, 'body ache'], [/\b(ulti|उल्टी)\b/g, 'vomiting'], [/\b(dast|loose motion|दस्त)\b/g, 'loose motions'],
  [/\b(zukam|jukam|zukaam|जुकाम)\b/g, 'cold'], [/\b(chakkar|चक्कर)\b/g, 'giddiness'], [/\b(kamzori|कमजोरी)\b/g, 'weakness'],
  [/\b(gale mein dard|gala dard|गले में दर्द)\b/g, 'sore throat'], [/\b(saans phoolna|सांस फूलना)\b/g, 'breathlessness'],
  [/\b(subah shaam|subah aur shaam|सुबह शाम)\b/g, 'twice daily'], [/\b(subah dopahar shaam|din mein teen baar)\b/g, 'thrice daily'],
  [/\b(din mein do baar|do baar)\b/g, 'twice daily'], [/\b(din mein ek baar|ek baar)\b/g, 'once daily'],
  [/\b(raat ko|raat mein|सोते समय|रात को)\b/g, 'at night'], [/\b(subah|सुबह)\b/g, 'in the morning'],
  [/\b(khane ke baad|khaana khane ke baad|खाने के बाद)\b/g, 'after food'], [/\b(khane se pehle|khali pet|खाने से पहले)\b/g, 'before food'],
  [/\b(zarurat padne par|jarurat pe|ज़रूरत पड़ने पर)\b/g, 'when needed'],
  [/\b(din|dino|दिन)\b/g, 'days'], [/\b(hafte|hafta|हफ्ते|हफ्ता)\b/g, 'week'], [/\b(mahina|mahine|महीना|महीने)\b/g, 'month'],
  [/\b(ke baad|baad)\b/g, 'after'], [/\b(se|से)\b/g, ' '], [/\b(hai|ha|है|hain|ko|ka|ki|ke|और|aur)\b/g, ' '],
  [/\b(saal|साल)\b/g, 'years'], [/\b(aadmi|purush|पुरुष)\b/g, 'male'], [/\b(aurat|mahila|महिला)\b/g, 'female'],
  [/\b(goli|गोली)\b/g, 'tablet'], [/\b(dawai|dawa|दवाई|दवा)\b/g, ' '],
];

const NUM_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, eighty: 80, half: 0.5,
  ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, pandrah: 15,
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'सात': 7, 'दस': 10,
};

// Devanagari words: JS \b does not work with Devanagari, so replace them as plain substrings (longest first).
const DEVANAGARI_WORDS = Object.entries({
  'बुखार': 'fever', 'खांसी': 'cough', 'खाँसी': 'cough', 'सिर दर्द': 'headache', 'सर दर्द': 'headache', 'पेट दर्द': 'abdominal pain',
  'बदन दर्द': 'body ache', 'उल्टी': 'vomiting', 'दस्त': 'loose motions', 'जुकाम': 'cold', 'चक्कर': 'giddiness', 'कमजोरी': 'weakness',
  'सुबह शाम': 'twice daily', 'रात को': 'at night', 'सुबह': 'in the morning', 'खाने के बाद': 'after food', 'खाने से पहले': 'before food',
  'दिन': 'days', 'हफ्ते': 'week', 'हफ्ता': 'week', 'महीने': 'month', 'महीना': 'month', 'साल': 'years', 'के बाद': 'after', 'बाद': 'after',
  'पुरुष': 'male', 'महिला': 'female', 'गोली': 'tablet', 'एक': '1', 'दो': '2', 'तीन': '3', 'चार': '4', 'पांच': '5', 'पाँच': '5', 'सात': '7', 'दस': '10',
  'से': ' ', 'है': ' ', 'और': ' ', 'को': ' ',
}).sort((a, b) => b[0].length - a[0].length);

export function normalise(raw) {
  let t = ' ' + String(raw || '').toLowerCase() + ' ';
  t = t.replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d]);
  for (const [hi, en] of DEVANAGARI_WORDS) t = t.split(hi).join(` ${en} `);
  for (const [re, rep] of HINGLISH) t = t.replace(re, rep);
  // "do din" / "do days" -> "2 days" ("do" is only a number before a time unit)
  t = t.replace(/\bdo (days|week|weeks|month|tablets?)\b/g, '2 $1');
  t = t.replace(/\b([a-zऀ-ॿ]+)\b/g, (w) => (w in NUM_WORDS ? String(NUM_WORDS[w]) : w));
  // spoken punctuation / units
  t = t.replace(/\bmilligrams?\b|\bmgs?\b/g, ' mg').replace(/\bmicrograms?\b|\bmcg\b/g, ' mcg');
  t = t.replace(/\bmillilit(er|re)s?\b|\bml\b/g, ' ml').replace(/\bfull stop\b|\bperiod\b/g, '.').replace(/\bcomma\b/g, ',');
  t = t.replace(/\bnext\b/g, '.');
  // Spoken strengths: "six fifty" -> 650, "five hundred" -> 500, "two fifty" -> 250
  t = t.replace(/\b([1-9]) hundred\b/g, '$100').replace(/\b([1-9]) (50|25|75)\b(?!\s*(?:days?|weeks?|months?|%))/g, '$1$2');
  // Spelled-out abbreviations as speech engines write them: "b d", "b.d.", "t d s", "s o s"
  t = t.replace(/\bb\.? ?d\.?(?=\s|$|,)/g, 'bd').replace(/\bo\.? ?d\.?(?=\s|$|,)/g, 'od').replace(/\bt\.? ?d\.? ?s\.?(?=\s|$|,)/g, 'tds')
    .replace(/\bs\.? ?o\.? ?s\.?(?=\s|$|,)/g, 'sos').replace(/\bh\.? ?s\.?(?=\s|$|,)/g, 'hs');
  // "1 0 1" / "one zero one" dosing pattern
  t = t.replace(/\b([01])[ -]([01])[ -]([01])\b/g, '$1-$2-$3');
  t = t.replace(/(\d)\s*point\s*(\d)/g, '$1.$2');
  return t.replace(/\s+/g, ' ').trim();
}

// ---------- 2. Fuzzy drug matching ----------
export function levenshtein(a, b) {
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

const similarity = (a, b) => 1 - levenshtein(a, b) / Math.max(a.length, b.length);

// Returns { name, score, suggestions[] } for a spoken word (or two-word phrase).
export function matchDrug(spoken) {
  const s = spoken.toLowerCase().trim();
  const ranked = DRUGS.map(([name]) => ({ name, score: similarity(s, name.toLowerCase()) }))
    .sort((x, y) => y.score - x.score);
  return { ...ranked[0], suggestions: ranked.slice(0, 3).map((r) => r.name) };
}

const drugInfo = (name) => DRUGS.find(([n]) => n === name);

// ---------- 3. Field extractors ----------
const FREQ = [
  [/\b(morning,? (?:and )?(?:after ?noon|noon|lunch),? (?:and )?(?:evening|night)|[3] times daily)\b/, 'Thrice daily (1-1-1)'],
  [/\b(morning,? (?:and )?(?:evening|night)|[2] times daily)\b/, 'Twice daily (1-0-1)'],
  [/\b(1-0-1|1 0 1|bd|b\.d\.|bid|twice (a |per )?day|twice daily|2 times (a )?day)\b/, 'Twice daily (1-0-1)'],
  [/\b(1-1-1|1 1 1|tds|t\.d\.s\.|tid|thrice (a |per )?day|thrice daily|three times (a )?day|3 times (a )?day)\b/, 'Thrice daily (1-1-1)'],
  [/\b(qid|four times (a )?day|4 times (a )?day)\b/, 'Four times daily'],
  [/\b(0-0-1|0 0 1|hs|h\.s\.|at night|at bedtime|bedtime|night)\b/, 'Once at night (0-0-1)'],
  [/\b(1-0-0|1 0 0|od|o\.d\.|once (a |per )?day|once daily|daily|in the morning)\b/, 'Once daily (1-0-0)'],
  [/\b(sos|s\.o\.s\.|when needed|as needed|if needed|prn|if fever|if pain)\b/, 'When needed (SOS)'],
  [/\b(stat|immediately)\b/, 'Single dose now (stat)'],
];
const TIMING = [
  [/\b(after food|after meals?|after meal|pc)\b/, 'After food'],
  [/\b(before food|before meals?|empty stomach|ac)\b/, 'Before food'],
  [/\b(with food|with meals?)\b/, 'With food'],
];

function extractDuration(seg) {
  const m = seg.match(/(?:for\s+)?(\d+(?:\.\d+)?)\s*(days?|weeks?|months?)\b/);
  if (!m) return '';
  const n = Number(m[1]);
  const unit = m[2].replace(/s$/, '');
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

function extractVitals(t) {
  const v = {};
  let m = t.match(/\b(?:bp|blood pressure)\s*(?:is|of)?\s*(\d{2,3})\s*(?:\/|by|over|upon|slash)\s*(\d{2,3})/);
  if (m) v.bp = `${m[1]}/${m[2]} mmHg`;
  m = t.match(/\b(?:temp|temperature|fever of)\s*(?:is|of)?\s*(\d{2,3}(?:\.\d)?)/);
  if (m) v.temp = `${m[1]} °${Number(m[1]) > 50 ? 'F' : 'C'}`;
  m = t.match(/\b(?:pulse|heart rate|pr|hr)\s*(?:is|of|rate)?\s*(\d{2,3})/);
  if (m) v.pulse = `${m[1]} /min`;
  m = t.match(/\b(?:spo2|sp o2|saturation|oxygen|sats?)\s*(?:is|of)?\s*(\d{2,3})/);
  if (m) v.spo2 = `${m[1]} %`;
  m = t.match(/\b(?:weight|wt)\s*(?:is|of)?\s*(\d{1,3}(?:\.\d)?)\s*(?:kg|kgs|kilo)?/);
  if (m) v.weight = `${m[1]} kg`;
  m = t.match(/\b(?:sugar|rbs|grbs)\s*(?:is|of)?\s*(\d{2,3})/);
  if (m) v.sugar = `${m[1]} mg/dL`;
  return v;
}

// Field labels doctors say when they dictate form-style ("complaints fever", "medicines paracetamol").
const LABEL_WORDS = new Set(('patient name surname age aged gender sex complaint complaints symptom symptoms problem problems ' +
  'diagnosis medicine medicines medication prescription test tests investigation investigations advice advise follow review ' +
  'frequency duration dose vitals bp temperature pulse weight sugar').split(' '));
const NOT_NAME = new Set('is the a and male female new old has with having of for since years year aged'.split(' '));
const LABELS_RE = '(?:patient name|name|surname|age|gender|sex|complaints?|symptoms?|problems?|diagnosis|medicines?|medications?|prescription|tests?|investigations?|advice|advise|follow ?up|review|frequency|duration|vitals|bp|temperature)';

function extractPatient(t) {
  const p = {};
  let m = t.match(/\b(?:new patient|old patient|patient|name is|patient name)\s*,?\s*(?:is\s+)?([a-z]+(?:\s+[a-z]+)?)\s*,?\s*(?:age\s*)?(\d{1,3})\s*(?:years?|yrs?|year old|y)?/);
  if (m && !/^(has|with|having|complains|is|of|c|for)\b/.test(m[1])) {
    p.name = m[1].replace(/\b(age|aged)$/, '').trim().replace(/\b\w/g, (c) => c.toUpperCase());
    p.age = Number(m[2]);
  }
  if (!p.name) {
    // Form-style speech: "patient name Arjun", "name is Arjun Kumar", "new patient Ravi" (last one wins, so a doctor can correct it)
    const all = [...t.matchAll(/\b(?:patient'?s? name|name is|name|surname|new patient|old patient)\s*(?:is\s+)?((?:[a-z]+\s*){1,3})/g)];
    for (const hit of all.reverse()) {
      const words = [];
      for (const w of hit[1].trim().split(/\s+/)) { if (LABEL_WORDS.has(w) || NOT_NAME.has(w)) break; words.push(w); }
      if (words.length) { p.name = words.join(' ').replace(/\b\w/g, (c) => c.toUpperCase()); break; }
    }
  }
  if (!p.age) {
    m = t.match(/\b(?:age|aged)\s*(?:is\s*)?(\d{1,3})|\b(\d{1,3})\s*(?:years? old|year old|yrs? old|years?|yrs)\b/);
    if (m) p.age = Number(m[1] || m[2]);
  }
  if (/\b(male|man|boy|gentleman|mr)\b/.test(t)) p.sex = 'M';
  if (/\b(female|woman|girl|lady|mrs|ms)\b/.test(t)) p.sex = 'F';
  p.returning = /\bold patient|follow ?up visit|review visit\b/.test(t);
  return p;
}

const SYMPTOMS = ['fever', 'cough', 'cold', 'headache', 'body ache', 'sore throat', 'vomiting', 'loose motions', 'diarrhoea',
  'diarrhea', 'abdominal pain', 'stomach pain', 'chest pain', 'breathlessness', 'giddiness', 'weakness', 'burning micturition',
  'joint pain', 'back pain', 'rash', 'itching', 'nausea', 'acidity', 'constipation', 'running nose', 'sneezing', 'chills',
  'fatigue', 'loss of appetite', 'ear pain', 'tooth pain', 'swelling', 'palpitations', 'wheezing'];

function extractComplaints(t) {
  const found = [];
  for (const s of SYMPTOMS) {
    const re = new RegExp(`\\b${s}\\b(?:\\s*(?:for|since)?\\s*(?:last\\s*)?(\\d+)\\s*(days?|weeks?|months?))?`);
    let m = t.match(re);
    if (m && !m[1]) {
      // duration spoken before the symptom: "3 days fever" (common in Hinglish: "teen din se bukhar")
      const pre = t.match(new RegExp(`(\\d+)\\s*(days?|weeks?|months?)\\s*(?:of\\s*)?${s}\\b`));
      if (pre) m = [m[0], pre[1], pre[2]];
    }
    if (m) found.push(m[1] ? `${s[0].toUpperCase()}${s.slice(1)} × ${m[1]} ${m[2]}` : s[0].toUpperCase() + s.slice(1));
  }
  // generic duration "for 3 days" right after complaints
  const dur = t.match(/\b(?:since|for|from)\s*(?:last\s*)?(\d+)\s*(days?|weeks?|months?)/);
  // "complaints headache and vomiting", "symptoms burning feet": keep symptoms not in our list too
  const labelled = [...t.matchAll(new RegExp(`\\b(?:complaints?|complaining of|symptoms?|problems?|presenting with|suffering from)\\s*(?:of|is|are)?\\s*(.+?)(?=\\b${LABELS_RE}\\b|[.]|$)`, 'g'))];
  for (const [, text] of labelled) {
    for (let item of text.split(/,|\band\b/)) {
      item = item.replace(/\b(?:since|for|from)\s*(?:last\s*)?\d+\s*(?:days?|weeks?|months?)/, '').trim();
      if (!item || /^(no|none|nil|nothing)$/.test(item) || item.split(' ').length > 4) continue;
      if (found.some((f) => f.toLowerCase().startsWith(item.split(' ')[0]))) continue;
      found.push(item[0].toUpperCase() + item.slice(1));
    }
  }
  return { complaints: found, duration: dur ? `${dur[1]} ${dur[2]}` : '' };
}

function extractDiagnosis(t) {
  const m = t.match(/\b(?:diagnosis|impression|provisional diagnosis|dx|diagnosed with|likely|suspected)\s*(?:is|of|:)?\s*([a-z0-9 \-']+?)(?=[.,]|\b(?:prescribe|give|start|rx|tablet|tab|advise|tests?|investigations?|review|follow|bp|temp)\b|$)/);
  return m ? tidyDx(m[1]) : '';
}

const ACRONYMS = new Set(['urti', 'lrti', 'uti', 'gerd', 'copd', 'htn', 'dm', 'ibs', 'aom', 'ckd', 'cad', 'pid', 'tb', 'ige', 'ra', 'oa']);
export const tidyDx = (s) => s.trim().split(' ').map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w)).join(' ').replace(/^\w/, (c) => c.toUpperCase());

function extractTests(t) {
  const out = [];
  for (const [name, keys] of TESTS) if (keys.some((k) => new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t))) out.push(name);
  // urine routine and urine culture overlap: keep the specific one
  if (out.includes('Urine culture') && out.includes('Urine routine') && !/urine (routine|test|r\/m)/.test(t)) out.splice(out.indexOf('Urine routine'), 1);
  return out;
}

function extractFollowUp(t, today = new Date()) {
  const m = t.match(/\b(?:review|follow ?up|come back|revisit|next visit)\s*(?:after|in)?\s*(\d+)\s*(days?|weeks?|months?)/);
  if (!m) return '';
  const d = new Date(today);
  const n = Number(m[1]);
  if (m[2].startsWith('day')) d.setDate(d.getDate() + n);
  else if (m[2].startsWith('week')) d.setDate(d.getDate() + 7 * n);
  else d.setMonth(d.getMonth() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- 4. Medicines ----------
// Words that can never be a drug name; prevents "fever", "days" etc. fuzzy-matching a drug.
const STOP = new Set(('tablet tab tabs tablets capsule cap syrup inj injection give prescribe start rx and then also one daily twice ' +
  'thrice once days day week weeks for after before food night morning with the a of to in at mg ml times bd od tds hs sos ' +
  'patient fever cough cold review test tests advise advised diagnosis bp temp pulse is has since last old new male female ' +
  'medicine medicines medication medications prescription prescribed drug drugs dose doses dosage take taking give given ' +
  'him her his them please okay now plus next number strength frequency duration milligram tablet morning evening').split(' '));

function findDrugCandidates(seg, minScore = 0.6) {
  // Look at every 1- and 2-word window, keep the best match per position.
  const words = seg.replace(/[^a-z0-9 \-]/g, ' ').split(/\s+/).filter(Boolean);
  const hits = [];
  for (let i = 0; i < words.length; i++) {
    if (STOP.has(words[i]) || /^\d/.test(words[i]) || words[i].length < 3) continue;
    let best = { ...matchDrug(words[i]), len: 1, spoken: words[i] };
    if (i + 1 < words.length && !/^\d/.test(words[i + 1]) && !STOP.has(words[i + 1])) {
      const two = matchDrug(words[i] + ' ' + words[i + 1]);
      if (two.score > best.score) best = { ...two, len: 2, spoken: words[i] + ' ' + words[i + 1] };
      // speech engines often split one drug into two words: "panto prazole", "azithro mycin"
      const joined = matchDrug(words[i] + words[i + 1]);
      if (joined.score > best.score) best = { ...joined, len: 2, spoken: words[i] + ' ' + words[i + 1] };
    }
    // Accent errors rarely change the first sound: a loose match must start with the same letter.
    const sameStart = best.spoken[0] === best.name[0].toLowerCase();
    if (best.score >= 0.85 || (best.score >= minScore && sameStart)) { hits.push({ ...best, index: i }); i += best.len - 1; }
  }
  return { hits, words };
}

export function extractMedicines(t, skipWords = []) {
  // Patient name words must never become drugs ("Irfan" ~ "Iron").
  for (const w of skipWords) if (w.length > 2) t = t.replace(new RegExp(`\\b${w}\\b`, 'g'), ' ');
  const rxStart = t.search(/\b(prescribe|prescription|rx|medicines?|give|start|tablet|tab|capsule|cap|syrup|add)\b/);
  const zone = rxStart >= 0 ? t.slice(rxStart) : t;
  const cut = zone.search(/\b(tests?|investigations?|advise test|review after|follow ?up|come back)\b/);
  const rxText = cut > 0 ? zone.slice(0, cut) : zone;
  // Without a prescribing word, only accept close matches.
  const { hits, words } = findDrugCandidates(rxText, rxStart >= 0 ? 0.6 : 0.8);
  const meds = [];
  hits.forEach((h, k) => {
    const end = k + 1 < hits.length ? hits[k + 1].index : words.length;
    const seg = words.slice(h.index, end).join(' ');
    const info = drugInfo(h.name);
    const med = {
      drug: h.name,
      spoken: h.spoken,
      ...readRxFields(seg, info),
      form: info ? info[2] : 'tab',
      confidence: Math.round(h.score * 100) / 100,
      suggestions: h.score < 0.8 ? h.suggestions : [],
      warnings: [],
    };
    meds.push(checkMedicine(med));
  });
  return meds;
}

// Strength, dose, frequency, timing and duration from the words spoken about one medicine.
function readRxFields(seg, info) {
  // A bare number only counts as strength right after the drug name ("paracetamol 650"),
  // so "three tests" later in the sentence never becomes "3 mg". With a unit ("650 mg") position doesn't matter.
  const head = seg.split(' ').slice(0, 4).join(' ');
  const strengthM = seg.match(/(?<![-\d.])(\d+(?:\.\d+)?)\s*(mg|mcg|ml|g|iu|units?)\b/) || head.match(/(?<![-\d.])(\d+(?:\.\d+)?)(?![\d.-])\s*(mg|mcg|ml|g|iu|units?)?\b(?!\s*(?:days?|weeks?|months?|times?|tablets?|tabs?|capsules?|caps?|sachets?|puffs?|teaspoons?|tsp|-))/);
  const dose = (seg.match(/\b(\d+(?:\.\d)?|half)\s*(tablets?|tabs?|capsules?|caps?|teaspoons?|tsp|puffs?|sachets?)\b/) || [, '1'])[1];
  return {
    strength: strengthM ? `${strengthM[1]} ${strengthM[2] || (info && info[2] === 'syrup' ? 'ml' : 'mg')}` : '',
    dose: dose === 'half' ? '½' : dose,
    frequency: (FREQ.find(([re]) => re.test(seg)) || [, ''])[1],
    timing: (TIMING.find(([re]) => re.test(seg)) || [, ''])[1],
    duration: extractDuration(seg),
  };
}

// Safety checks: unclear name, missing fields, unusually high dose.
export function checkMedicine(med) {
  const w = [];
  const info = drugInfo(med.drug);
  if (med.confidence < 0.8) w.push(`Unsure about drug name ("${med.spoken}"). Please confirm.`);
  if (!med.frequency) w.push('Frequency missing');
  if (!med.duration && med.frequency !== 'When needed (SOS)' && med.frequency !== 'Single dose now (stat)') w.push('Duration missing');
  const mg = parseFloat(med.strength);
  if (info && info[1] && /mg/.test(med.strength) && mg > info[1] * 1.01) w.push(`Check dose: ${med.strength} is above the usual max of ${info[1]} mg`);
  med.warnings = w;
  med.blocking = w.some((x) => x.startsWith('Check dose') || x.startsWith('Unsure'));
  return med;
}

// Speech engines return several guesses for each phrase. Pick the one that sounds most like
// a prescription: real drug names, units, dosing words. Ties keep the engine's own first choice.
const MED_WORDS = /\b(mg|ml|tablet|tab|capsule|syrup|daily|twice|thrice|night|after food|before food|days?|weeks?|bp|temperature|diagnosis|review|sos|bd|od|tds)\b/g;
export function scoreTranscript(text) {
  const t = normalise(text);
  let score = (t.match(MED_WORDS) || []).length;
  for (const w of t.split(/\s+/)) if (w.length > 3 && !STOP.has(w)) { const m = matchDrug(w); if (m.score >= 0.85) score += 3; }
  return score;
}
export function bestAlternative(alternatives) {
  let best = 0, bestScore = -1;
  alternatives.forEach((a, i) => { const s = scoreTranscript(a) - i * 0.5; if (s > bestScore) { best = i; bestScore = s; } });
  return best;
}

// ---------- 5. Main entry point ----------
export function parseDictation(raw, today = new Date()) {
  const t = normalise(raw);
  const { complaints, duration } = extractComplaints(t);
  const patient = extractPatient(t);
  const medicines = extractMedicines(t, (patient.name || '').toLowerCase().split(' '));
  // A speech piece with dosing words but no drug ("twice daily for 5 days") belongs to the previous medicine.
  let rxDetails = null;
  if (!medicines.length) {
    const f = readRxFields(t);
    if (f.frequency || f.timing) rxDetails = f;
  }
  return {
    transcript: raw,
    normalised: t,
    patient,
    complaints,
    duration,
    vitals: extractVitals(t),
    diagnosis: extractDiagnosis(t),
    medicines,
    rxDetails,
    tests: extractTests(t),
    advice: (t.match(/\badvi[cs]e[d]?\s*(?!tests?)([a-z ,]+?)(?=[.]|\b(?:review|follow|tests?)\b|$)/) || [, ''])[1].trim(),
    followUp: extractFollowUp(t, today),
  };
}

// Merge a new dictation chunk into an existing note (doctor may speak in several bursts).
export function mergeNotes(base, add) {
  if (!base) return add;
  const uniq = (a) => [...new Set(a)];
  const meds = [...base.medicines];
  for (const m of add.medicines) {
    const i = meds.findIndex((x) => x.drug === m.drug);
    if (i >= 0) meds[i] = m; else meds.push(m);
  }
  if (add.rxDetails && meds.length) {
    const last = { ...meds[meds.length - 1] };
    for (const [k, v] of Object.entries(add.rxDetails)) if (v && (!last[k] || (k === 'dose' && last[k] === '1'))) last[k] = v;
    meds[meds.length - 1] = checkMedicine(last);
  }
  return {
    ...base,
    transcript: [base.transcript, add.transcript].filter(Boolean).join(' '),
    normalised: [base.normalised, add.normalised].filter(Boolean).join(' '),
    patient: { ...base.patient, ...Object.fromEntries(Object.entries(add.patient).filter(([, v]) => v)) },
    complaints: uniq([...base.complaints, ...add.complaints]),
    duration: add.duration || base.duration,
    vitals: { ...base.vitals, ...add.vitals },
    diagnosis: add.diagnosis || base.diagnosis,
    medicines: meds,
    tests: uniq([...base.tests, ...add.tests]),
    advice: add.advice || base.advice,
    followUp: add.followUp || base.followUp,
  };
}

// Live dictation: re-read everything said so far (speech arrives in pieces split at pauses),
// but keep whatever the doctor changed by hand.
export function reparseWithEdits(fullText, old, today = new Date()) {
  const fresh = parseDictation(fullText, today);
  if (!old) return fresh;
  const ed = old.edited || {};
  for (const k of ['diagnosis', 'advice', 'followUp']) if (ed[k]) fresh[k] = old[k];
  for (const k of Object.keys(ed.patient || {})) fresh.patient[k] = old.patient[k];
  const removed = old.removed || [];
  fresh.medicines = fresh.medicines.filter((m) => !removed.includes(m.spoken));
  for (const m of old.medicines.filter((x) => x.edited)) {
    const i = fresh.medicines.findIndex((x) => x.spoken === m.spoken || x.drug === m.drug);
    if (i >= 0) fresh.medicines[i] = m; else fresh.medicines.push(m);
  }
  const removedTests = old.removedTests || [];
  fresh.tests = fresh.tests.filter((t) => !removedTests.includes(t));
  return { ...fresh, edited: ed, removed, removedTests };
}

// ---------- 6. Voice correction commands ----------
// "change paracetamol to 500", "remove cetirizine", "add ORS twice daily 3 days",
// "change duration of azithromycin to 5 days", "diagnosis is typhoid", "confirm"
export function applyCommand(raw, note) {
  const t = normalise(raw);
  const n = structuredClone(note);
  const findMed = (word) => {
    if (!word) return -1;
    let best = -1, bestScore = 0.55;
    n.medicines.forEach((m, i) => {
      const s = Math.max(similarity(word, m.drug.toLowerCase()), similarity(word, (m.spoken || '').toLowerCase()));
      if (s > bestScore) { best = i; bestScore = s; }
    });
    return best;
  };
  let m;
  if (/^(confirm|confirmed|ok confirm|save|done|haan confirm|yes confirm|print)\b/.test(t)) return { action: 'confirm', note: n, message: 'Confirmed' };
  if (/^(cancel|discard|start again|clear)\b/.test(t)) return { action: 'cancel', note: n, message: 'Discarded' };
  if ((m = t.match(/^(?:remove|delete|cancel|hata do|hatao)\s+([a-z ]+)/))) {
    const i = findMed(m[1].trim());
    if (i < 0) return { action: 'none', note: n, message: `Couldn't find "${m[1].trim()}" in the prescription` };
    const [gone] = n.medicines.splice(i, 1);
    (n.removed ||= []).push(gone.spoken);
    return { action: 'edit', note: n, message: `Removed ${gone.drug}`, changed: 'medicines' };
  }
  if ((m = t.match(/^(?:change|make|set)\s+(?:the\s+)?(dose|strength|duration|frequency|timing)?\s*(?:of\s+)?([a-z ]+?)\s+(?:to|as)\s+(.+)$/))) {
    const i = findMed(m[2].trim());
    if (i < 0) return { action: 'none', note: n, message: `Couldn't find "${m[2].trim()}" in the prescription` };
    const med = n.medicines[i];
    const val = m[3];
    const field = m[1];
    const dur = extractDuration(val);
    const freq = (FREQ.find(([re]) => re.test(val)) || [, ''])[1];
    const tim = (TIMING.find(([re]) => re.test(val)) || [, ''])[1];
    const num = val.match(/^(\d+(?:\.\d+)?)\s*(mg|mcg|ml)?/);
    if ((field === 'duration' || (!field && dur)) && dur) med.duration = dur;
    else if ((field === 'frequency' || !field) && freq) med.frequency = freq;
    else if ((field === 'timing' || !field) && tim) med.timing = tim;
    else if (num) med.strength = `${num[1]} ${num[2] || med.strength.split(' ')[1] || 'mg'}`;
    else return { action: 'none', note: n, message: `Didn't understand the new value "${val}"` };
    med.confidence = 1; med.suggestions = []; med.edited = true;
    n.medicines[i] = checkMedicine(med);
    return { action: 'edit', note: n, message: `Updated ${med.drug}`, changed: 'medicines', index: i };
  }
  if ((m = t.match(/^(?:add|also add|also give|plus)\s+(.+)$/))) {
    const meds = extractMedicines('give ' + m[1]);
    const tests = extractTests(m[1]);
    if (!meds.length && !tests.length) return { action: 'none', note: n, message: `Couldn't find a medicine or test in "${m[1]}"` };
    meds.forEach((x) => { x.edited = true; });
    n.medicines.push(...meds);
    n.tests = [...new Set([...n.tests, ...tests])];
    return { action: 'edit', note: n, message: `Added ${[...meds.map((x) => x.drug), ...tests].join(', ')}`, changed: meds.length ? 'medicines' : 'tests' };
  }
  if ((m = t.match(/^(?:diagnosis|impression)\s*(?:is|to|as)?\s*(.+)$/))) {
    n.diagnosis = tidyDx(m[1]);
    (n.edited ||= {}).diagnosis = true;
    return { action: 'edit', note: n, message: 'Diagnosis updated', changed: 'diagnosis' };
  }
  if (/^override\b/.test(t)) {
    n.medicines.forEach((x) => { x.blocking = false; });
    return { action: 'edit', note: n, message: 'Dose warning overridden by doctor', changed: 'medicines' };
  }
  // Anything else: treat as more dictation.
  return { action: 'append', note: mergeNotes(n, parseDictation(raw)), message: 'Added to note' };
}

// Short spoken summary for the review step.
export function summarise(note) {
  const p = note.patient || {};
  const parts = [];
  if (p.name) parts.push(`${p.name}${p.age ? ', ' + p.age : ''}.`);
  if (note.diagnosis) parts.push(`${note.diagnosis}.`);
  const k = note.medicines.length;
  parts.push(`${k} medicine${k === 1 ? '' : 's'}${note.tests.length ? `, ${note.tests.length} test${note.tests.length === 1 ? '' : 's'}` : ''}.`);
  if (note.followUp) parts.push(`Review on ${new Date(note.followUp).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}.`);
  const flagged = note.medicines.filter((m) => m.warnings.length).length;
  if (flagged) parts.push(`${flagged} item${flagged === 1 ? ' needs' : 's need'} checking.`);
  parts.push("Say 'confirm' or tell me what to change.");
  return parts.join(' ');
}
