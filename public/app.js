// VoiceRx front end: voice capture (Web Speech API), live note, voice corrections, prescription.
import { parseDictation, applyCommand, summarise, checkMedicine, reparseWithEdits, bestAlternative } from '/src/parser.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const DRAFT_KEY = 'voicerx-draft';

const SAMPLES = {
  english: 'New patient Ramesh Kumar, 45, male. Fever for three days, body ache, BP 130 by 85, temperature 101. Diagnosis viral fever. Prescribe paracetamol 650 one tablet twice daily after food for five days. Cetirizine 10 at night for three days. Tests CBC and dengue. Review after one week.',
  hinglish: 'Patient Sunita Devi 32 female, teen din se bukhar aur khansi, gale mein dard. Temperature 100. Diagnosis URTI. Azithromycin 500 ek baar khane ke baad 3 din. Paracetamol 650 SOS. Levocetirizine 5 raat ko 5 din. Review 3 din baad.',
  unclear: 'New patient Anil 38 male. Acidity and stomach pain for one week. Diagnosis gastritis. Give pantaprazol 40 before food for 14 days, domperidon 10 thrice daily 5 days, paracetamol 6500 SOS.',
  returning: 'Old patient Mohammed Irfan, 58. Routine check. BP 150 by 95, sugar 210. Diagnosis type 2 diabetes with hypertension. Metformin 1000 twice daily after food for 1 month. Telmisartan 40 once daily 1 month. HbA1c and lipid profile. Review after 1 month.',
};

const state = {
  screen: 'home', note: null, patient: null, matches: [], mode: 'dictate', // 'dictate' | 'command'
  listening: false, wantListening: false, lowConf: [], clinic: {}, lastVisit: null, flash: null,
};

// ---------- small helpers ----------
let audioCtx;
function beep(freq = 880, ms = 90, times = 1) {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = freq; g.gain.value = 0.08;
      o.connect(g).connect(audioCtx.destination);
      const t = audioCtx.currentTime + i * (ms / 1000 + 0.07);
      o.start(t); o.stop(t + ms / 1000);
    }
  } catch { /* audio not available */ }
}

function speak(text, then) {
  if (!('speechSynthesis' in window)) return then && then();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-IN'; u.rate = 1.05;
  const v = speechSynthesis.getVoices().find((x) => x.lang === 'en-IN') || speechSynthesis.getVoices().find((x) => x.lang.startsWith('en'));
  if (v) u.voice = v;
  u.onend = () => then && then();
  speechSynthesis.speak(u);
}

function banner(msg, kind = 'warn') {
  const b = $('#banner');
  if (!msg) return b.classList.add('hidden');
  b.className = `banner ${kind} no-print`; b.innerHTML = msg;
}

let toastTimer;
function toast(msg, kind = 'ok') {
  const t = $('#toast');
  t.textContent = msg; t.className = `toast ${kind}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}

function show(screen) {
  state.screen = screen;
  for (const id of ['home', 'visit', 'rx']) $('#' + id).classList.toggle('hidden', id !== screen);
  if (screen === 'home') loadToday();
}

const api = async (url, opts = {}) => {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.json();
};

const saveDraft = () => state.note && localStorage.setItem(DRAFT_KEY, JSON.stringify({ note: state.note, patient: state.patient, dictation: state.dictation }));
const clearDraft = () => localStorage.removeItem(DRAFT_KEY);

// ---------- speech recognition ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
let silenceTimer = null;

function setupRecognition() {
  if (!SR) return null;
  const r = new SR();
  r.continuous = true; r.interimResults = true; r.maxAlternatives = 3;
  r.onstart = () => { state.listening = true; renderMic(); };
  r.onend = () => {
    state.listening = false; renderMic();
    flushInterim(); // words Chrome had not finalised yet would otherwise be lost
    // Chrome stops after silence or ~60s; restart if the doctor didn't stop it.
    if (state.wantListening) setTimeout(() => { try { r.lang = $('#lang').value; r.start(); } catch { /* already started */ } }, 60);
  };
  r.onerror = (e) => {
    const msgs = {
      'no-speech': "Couldn't hear clearly. Please speak again, closer to the phone.",
      'audio-capture': 'No microphone found. Plug one in, or type below.',
      'not-allowed': 'Microphone permission is blocked. Allow it in the browser address bar, or type below.',
      network: 'Speech recognition needs internet. Your draft is saved; you can type instead and it will keep working.',
    };
    if (e.error === 'not-allowed' || e.error === 'audio-capture' || e.error === 'network') { state.wantListening = false; banner(msgs[e.error]); }
    else if (msgs[e.error]) toast(msgs[e.error], 'warn');
  };
  r.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const res = ev.results[i];
      if (res.isFinal) {
        // Chrome gives up to 3 guesses: use the one with real drug names / dosing words.
        const alts = [...res].map((a) => a.transcript.trim());
        const k = bestAlternative(alts);
        handleFinal(alts[k], res[k].confidence);
      } else interim += res[0].transcript;
    }
    pendingInterim = interim.trim();
    $('#interim').textContent = interim;
    // A long pause in dictate mode -> hint the doctor (we don't auto-stop; the room may be noisy).
    clearTimeout(silenceTimer);
  };
  return r;
}

function startListening(mode = state.mode) {
  state.mode = mode;
  renderMode();
  if (!SR) { banner('Voice input needs Chrome or Edge. You can still type or use a sample below.', 'warn'); return; }
  rec ||= setupRecognition();
  rec.lang = $('#lang').value;
  state.wantListening = true;
  speechSynthesis?.cancel();
  try { rec.start(); beep(880); } catch { /* already running */ }
}

let pendingInterim = '';
function flushInterim() {
  if (!pendingInterim) return;
  const text = pendingInterim;
  pendingInterim = '';
  $('#interim').textContent = '';
  handleFinal(text, 0);
}

function stopListening() {
  state.wantListening = false;
  try { rec && rec.stop(); } catch { /* not running */ }
  // Chrome normally finalises the last words after stop(); if it doesn't within a moment, keep them anyway.
  setTimeout(flushInterim, 900);
}

function renderMic() {
  for (const b of [$('#micBtn'), $('#startBtn')]) b.classList.toggle('on', state.listening);
  $('#wave').classList.toggle('on', state.listening);
  renderMode();
}

function renderMode() {
  const on = state.listening || state.wantListening;
  $('#modeTitle').textContent = state.mode === 'dictate'
    ? (on ? '🔴 Listening… speak the consultation' : 'Mic off. Tap the mic to continue')
    : (on ? '🔴 Listening for a correction or “confirm”' : 'Review: tap the mic to say a correction');
}

// ---------- handling text (from voice, typing or samples) ----------
function handleFinal(text, confidence = 1) {
  if (!text) return;
  // Never throw speech away: Chrome often reports low confidence for Indian English even when it heard
  // correctly. Unclear pieces are highlighted instead, and unsure drug names are flagged in the note.
  const unclear = confidence > 0 && confidence < 0.5;
  if (unclear) toast('Some words were unclear. Check the highlighted line and the note.', 'warn');
  const lowered = text.toLowerCase().trim();
  if (state.mode === 'dictate') {
    // end-of-dictation keywords
    const endMatch = lowered.match(/(.*?)\b(review|that's all|thats all|done dictating|bas itna|bas)\.?$/);
    const content = endMatch ? text.slice(0, endMatch[1].length) : text;
    if (content.trim()) {
      addTranscript(content, unclear ? 'low' : '');
      dictate(content);
    }
    if (endMatch) goReview();
  } else {
    addTranscript(text, 'cmd');
    command(text);
  }
}

function addTranscript(text, cls = '') {
  const p = document.createElement('p');
  p.className = cls;
  p.textContent = text;
  if (cls === 'low') p.title = 'Low recognition confidence: please check the highlighted fields';
  if (cls === 'noise') p.title = 'Ignored: too unclear';
  $('#transcript').append(p);
  $('#transcript').scrollTop = 1e9;
}

function dictate(text) {
  // Speech arrives in pieces split at pauses, so re-read everything dictated so far.
  state.dictation = state.dictation ? `${state.dictation} ${text}` : text;
  state.note = reparseWithEdits(state.dictation, state.note);
  if (state.note.patient.name && !state.patient && !state.matches.length) findPatient(state.note.patient);
  saveDraft();
  renderNote();
}

function command(text) {
  if (!state.note) state.note = parseDictation('');
  // patient chooser by voice: "1", "2", "new"
  const pick = text.toLowerCase().match(/^(?:number\s*)?(\d|one|two|three|new patient|new)\b/);
  if (state.matches.length && !state.patient && pick) {
    const k = { one: 1, two: 2, three: 3 }[pick[1]] || Number(pick[1]);
    if (pick[1].startsWith('new')) choosePatient('new'); else if (state.matches[k - 1]) choosePatient(state.matches[k - 1].id);
    return;
  }
  const r = applyCommand(text, state.note);
  if (r.action === 'confirm') return confirmVisit();
  if (r.action === 'cancel') return discard();
  state.note = r.note;
  state.flash = r.index ?? (r.changed === 'medicines' ? state.note.medicines.length - 1 : null);
  toast(r.message, r.action === 'none' ? 'warn' : 'ok');
  if (r.action === 'none') beep(300, 120); else beep(1200, 60, 2);
  saveDraft();
  renderNote();
}

function goReview() {
  if (state.mode === 'dictate') flushInterim(); // last words belong to the dictation, not to commands
  if (!state.note) return toast('Nothing dictated yet', 'warn');
  state.mode = 'command';
  renderMode();
  renderNote();
  beep(1200, 60, 2);
  const wasListening = state.wantListening;
  stopListening();
  // Read back a short summary, then listen for corrections (hands-free).
  speak(summarise(state.note), () => { if (wasListening || SR) startListening('command'); });
}

// ---------- patients ----------
async function findPatient(p) {
  try {
    state.matches = await api('/api/patients?q=' + encodeURIComponent(p.name));
  } catch { state.matches = []; }
  // exact single match on a returning patient -> select automatically but show it
  const exact = state.matches.filter((m) => m.name.toLowerCase() === p.name.toLowerCase());
  if (p.returning && exact.length === 1) { await choosePatient(exact[0].id, true); return; }
  if (!state.matches.length) state.patient = { new: true };
  renderNote();
}

async function choosePatient(id, auto = false) {
  if (id === 'new') state.patient = { new: true };
  else {
    const m = state.matches.find((x) => x.id === id);
    state.patient = { ...m };
    try { const visits = await api(`/api/patients/${id}/visits`); state.lastVisit = visits[0] || null; } catch { state.lastVisit = null; }
    state.note.patient = { ...state.note.patient, name: m.name, age: state.note.patient.age || m.age, sex: state.note.patient.sex || m.sex };
  }
  toast(id === 'new' ? 'Will save as a new patient' : `${auto ? 'Matched' : 'Selected'} ${state.patient.name}`);
  saveDraft();
  renderNote();
}

// ---------- rendering the note ----------
function renderNote() {
  const n = state.note;
  const el = $('#note');
  if (!n) { el.innerHTML = '<p class="muted empty">Start speaking. Patient details, complaints, vitals, diagnosis, medicines, tests and follow-up appear here.</p>'; updateConfirm(); return; }
  const p = n.patient || {};
  const vit = Object.entries(n.vitals || {});
  const vLabel = { bp: 'BP', temp: 'Temp', pulse: 'Pulse', spo2: 'SpO₂', weight: 'Weight', sugar: 'Sugar' };
  const matchHtml = state.matches.length && !state.patient ? `
    <div class="match"><b>Is this an existing patient?</b> Say the number or tap:
      ${state.matches.slice(0, 3).map((m, i) => `<button class="chip" data-pick="${m.id}">${i + 1}. ${esc(m.name)}, ${m.age ?? '?'} · ${m.lastVisit ? 'last visit ' + new Date(m.lastVisit).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : 'no visits'}</button>`).join('')}
      <button class="chip" data-pick="new">New patient</button></div>` : '';
  const lastHtml = state.lastVisit ? `<div class="last-visit">Last visit ${esc(state.lastVisit.date)}: ${esc(state.lastVisit.note.diagnosis || '')} · ${state.lastVisit.note.medicines.map((m) => esc(m.drug + ' ' + m.strength)).join(', ')}</div>` : '';

  el.innerHTML = `
    <div class="field patient ${p.name ? 'filled' : ''}">
      <label>Patient</label>
      <div class="row">
        <input data-p="name" value="${esc(p.name || '')}" placeholder="Name">
        <input data-p="age" value="${esc(p.age || '')}" placeholder="Age" class="w-s" inputmode="numeric">
        <select data-p="sex" class="w-s"><option value=""></option><option ${p.sex === 'M' ? 'selected' : ''}>M</option><option ${p.sex === 'F' ? 'selected' : ''}>F</option></select>
        ${state.patient && !state.patient.new ? '<span class="tag ok">Existing</span>' : state.patient?.new ? '<span class="tag">New</span>' : ''}
      </div>
      ${matchHtml}${lastHtml}
    </div>
    <div class="field ${n.complaints.length ? 'filled' : ''}"><label>Complaints</label>
      <div class="chips">${n.complaints.map((c) => `<span class="chip static">${esc(c)}</span>`).join('') || '<span class="muted">–</span>'}</div></div>
    <div class="field ${vit.length ? 'filled' : ''}"><label>Vitals</label>
      <div class="chips">${vit.map(([k, v]) => `<span class="chip static"><b>${vLabel[k] || k}</b> ${esc(v)}</span>`).join('') || '<span class="muted">–</span>'}</div></div>
    <div class="field ${n.diagnosis ? 'filled' : ''}"><label>Diagnosis</label>
      <input data-f="diagnosis" value="${esc(n.diagnosis)}" placeholder="–"></div>
    <div class="field ${n.medicines.length ? 'filled' : ''}"><label>Prescription (Rx)</label>
      <table class="rx-table"><thead><tr><th>Medicine</th><th>Strength</th><th>Dose</th><th>Frequency</th><th>When</th><th>Duration</th><th></th></tr></thead>
      <tbody>${n.medicines.map((m, i) => `
        <tr class="${m.warnings.length ? (m.blocking ? 'danger' : 'warn') : ''} ${state.flash === i ? 'flash' : ''}">
          <td><input data-m="${i}" data-k="drug" value="${esc(m.drug)}" class="${m.confidence < 0.8 ? 'unsure' : ''}"></td>
          <td><input data-m="${i}" data-k="strength" value="${esc(m.strength)}" class="w-m"></td>
          <td><input data-m="${i}" data-k="dose" value="${esc(m.dose)}" class="w-xs"></td>
          <td><input data-m="${i}" data-k="frequency" value="${esc(m.frequency)}"></td>
          <td><input data-m="${i}" data-k="timing" value="${esc(m.timing)}" class="w-m"></td>
          <td><input data-m="${i}" data-k="duration" value="${esc(m.duration)}" class="w-m"></td>
          <td><button class="x" data-del="${i}" title="Remove">×</button></td>
        </tr>${m.warnings.length ? `<tr class="warn-row"><td colspan="7">⚠ ${m.warnings.map(esc).join(' · ')}
          ${m.suggestions.length ? ' Did you mean: ' + m.suggestions.map((s) => `<button class="chip" data-sugg="${i}" data-name="${esc(s)}">${esc(s)}</button>`).join('') : ''}
          ${m.blocking ? ' <span class="muted">Tap the right one, fix it, or say “override”.</span>' : ''}</td></tr>` : ''}`).join('') || '<tr><td colspan="7" class="muted">–</td></tr>'}
      </tbody></table></div>
    <div class="field ${n.tests.length ? 'filled' : ''}"><label>Tests</label>
      <div class="chips">${n.tests.map((t, i) => `<span class="chip static">${esc(t)} <button class="x" data-deltest="${i}">×</button></span>`).join('') || '<span class="muted">–</span>'}</div></div>
    <div class="field two">
      <div><label>Advice</label><input data-f="advice" value="${esc(n.advice)}" placeholder="–"></div>
      <div><label>Follow-up</label><input type="date" data-f="followUp" value="${esc(n.followUp)}"></div>
    </div>`;
  if (state.flash != null) setTimeout(() => { state.flash = null; document.querySelectorAll('tr.flash').forEach((r) => r.classList.remove('flash')); }, 3000);
  updateConfirm();
}

function updateConfirm() {
  const n = state.note;
  const blockers = [];
  if (!n) blockers.push('nothing dictated');
  else {
    if (!n.patient?.name) blockers.push('patient name');
    if (!n.medicines.length && !n.tests.length && !n.diagnosis) blockers.push('diagnosis or medicines');
    if (n.medicines.some((m) => m.blocking)) blockers.push('dose warning');
    if (state.matches.length && !state.patient) blockers.push('choose patient');
  }
  $('#confirmBtn').disabled = blockers.length > 0;
  $('#noteStatus').textContent = blockers.length ? 'Needs: ' + blockers.join(', ') : 'Ready to confirm';
  $('#noteStatus').className = 'small ' + (blockers.length ? 'muted' : 'ok-text');
}

// edits by touch
$('#note').addEventListener('input', (e) => {
  const t = e.target, n = state.note;
  n.edited ||= {};
  if (t.dataset.p) { n.patient[t.dataset.p] = t.dataset.p === 'age' ? Number(t.value) || '' : t.value; (n.edited.patient ||= {})[t.dataset.p] = true; }
  if (t.dataset.f) { n[t.dataset.f] = t.value; n.edited[t.dataset.f] = true; }
  if (t.dataset.m) { const m = n.medicines[t.dataset.m]; m[t.dataset.k] = t.value; m.edited = true; if (t.dataset.k === 'drug') { m.confidence = 1; m.suggestions = []; } }
  saveDraft(); updateConfirm();
});
$('#note').addEventListener('change', (e) => { if (e.target.dataset.m) { checkMedicine(state.note.medicines[e.target.dataset.m]); renderNote(); } });
$('#note').addEventListener('click', (e) => {
  const d = e.target.dataset;
  if (d.pick) choosePatient(d.pick);
  if (d.del) { const [gone] = state.note.medicines.splice(Number(d.del), 1); (state.note.removed ||= []).push(gone.spoken); renderNote(); saveDraft(); }
  if (d.deltest) { const [gone] = state.note.tests.splice(Number(d.deltest), 1); (state.note.removedTests ||= []).push(gone); renderNote(); saveDraft(); }
  if (d.sugg) { const m = state.note.medicines[d.sugg]; m.drug = d.name; m.confidence = 1; m.edited = true; m.suggestions = []; checkMedicine(m); state.flash = Number(d.sugg); renderNote(); saveDraft(); }
});

// ---------- confirm, prescription, share ----------
async function confirmVisit() {
  updateConfirm();
  if ($('#confirmBtn').disabled) { speak('Not ready yet. ' + $('#noteStatus').textContent); toast($('#noteStatus').textContent, 'warn'); return; }
  stopListening();
  try {
    let pid = state.patient && !state.patient.new ? state.patient.id : null;
    if (!pid) { const p = await api('/api/patients', { method: 'POST', body: state.note.patient }); pid = p.id; }
    const note = structuredClone(state.note);
    delete note.normalised;
    await api('/api/visits', { method: 'POST', body: { patientId: pid, note } });
  } catch (e) {
    banner('Could not save to the clinic server (' + esc(e.message) + '). The draft is kept on this device.', 'warn');
    return;
  }
  clearDraft();
  beep(1400, 70, 2);
  renderRx();
  show('rx');
  speak('Saved. Prescription ready.');
}

function rxText() {
  const n = state.note, p = n.patient, c = state.clinic;
  const lines = [`${c.name} · ${c.doctor}`, `Patient: ${p.name}${p.age ? ', ' + p.age : ''}${p.sex ? ' ' + p.sex : ''} · ${new Date().toLocaleDateString('en-IN')}`];
  if (n.diagnosis) lines.push(`Diagnosis: ${n.diagnosis}`);
  lines.push('', 'Rx:');
  n.medicines.forEach((m, i) => lines.push(`${i + 1}. ${m.drug} ${m.strength} · ${m.dose} · ${m.frequency}${m.timing ? ' · ' + m.timing : ''}${m.duration ? ' · ' + m.duration : ''}`));
  if (n.tests.length) lines.push('', 'Tests: ' + n.tests.join(', '));
  if (n.advice) lines.push('Advice: ' + n.advice);
  if (n.followUp) lines.push('Review on: ' + new Date(n.followUp).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }));
  return lines.join('\n');
}

function renderRx() {
  const n = state.note, p = n.patient, c = state.clinic;
  const vit = Object.values(n.vitals || {}).join(' · ');
  $('#rxSheet').innerHTML = `
    <header><div><h1>${esc(c.name)}</h1><p>${esc(c.address)} · ${esc(c.phone)}</p></div>
      <div class="doc"><b>${esc(c.doctor)}</b><br>Reg. No. ${esc(c.regNo)}</div></header>
    <div class="pt"><span><b>${esc(p.name)}</b>${p.age ? ', ' + esc(p.age) + ' y' : ''}${p.sex ? ' / ' + esc(p.sex) : ''}</span><span>${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
    ${n.complaints.length ? `<p><b>C/o:</b> ${n.complaints.map(esc).join(', ')}</p>` : ''}
    ${vit ? `<p><b>Vitals:</b> ${esc(vit)}</p>` : ''}
    ${n.diagnosis ? `<p><b>Diagnosis:</b> ${esc(n.diagnosis)}</p>` : ''}
    <h2>℞</h2>
    <table><thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>Frequency</th><th>When</th><th>Duration</th></tr></thead>
    <tbody>${n.medicines.map((m, i) => `<tr><td>${i + 1}</td><td><b>${esc(m.form === 'syrup' ? 'Syp' : m.form === 'cap' ? 'Cap' : m.form === 'tab' ? 'Tab' : '')} ${esc(m.drug)}</b> ${esc(m.strength)}</td><td>${esc(m.dose)}</td><td>${esc(m.frequency)}</td><td>${esc(m.timing)}</td><td>${esc(m.duration)}</td></tr>`).join('')}</tbody></table>
    ${n.tests.length ? `<p><b>Investigations:</b> ${n.tests.map(esc).join(', ')}</p>` : ''}
    ${n.advice ? `<p><b>Advice:</b> ${esc(n.advice)}</p>` : ''}
    ${n.followUp ? `<p><b>Review on:</b> ${new Date(n.followUp).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</p>` : ''}
    <footer><span>Created by voice with VoiceRx · checked and confirmed by the doctor</span><span class="sign">Signature</span></footer>`;
  $('#waBtn').href = 'https://wa.me/?text=' + encodeURIComponent(rxText());
}

// ---------- flow ----------
function newVisit(prefill, listen = true) {
  state.note = null; state.dictation = ''; state.patient = null; state.matches = []; state.lastVisit = null; state.mode = 'dictate';
  $('#transcript').innerHTML = ''; $('#interim').textContent = '';
  banner('');
  show('visit');
  renderNote(); renderMode();
  if (prefill) {
    // samples / typed text: feed sentence by sentence to mimic live speech
    const parts = prefill.split(/(?<=\.)\s+/);
    parts.forEach((s, i) => setTimeout(() => { addTranscript(s); dictate(s); if (i === parts.length - 1) goReview(); }, 450 * (i + 1)));
  } else if (listen) startListening('dictate');
}

function discard() {
  stopListening(); speechSynthesis?.cancel(); clearDraft();
  state.note = null; show('home');
}

async function loadToday() {
  try {
    const list = await api('/api/visits?today=1');
    $('#todayCount').textContent = list.length ? `(${list.length})` : '';
    $('#todayList').innerHTML = list.map((v) => `<li><b>${esc(v.patient?.name || '?')}</b>, ${esc(v.patient?.age ?? '')} <span class="muted">· ${esc(v.note.diagnosis || 'No diagnosis')} · ${v.note.medicines.length} medicines · ${new Date(v.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span></li>`).join('')
      || '<li class="muted">No patients yet today. Tap the mic to start.</li>';
  } catch { $('#todayList').innerHTML = '<li class="muted">Clinic server not reachable.</li>'; }
  $('#resumeBtn').classList.toggle('hidden', !localStorage.getItem(DRAFT_KEY));
}

// ---------- wire up ----------
$('#startBtn').onclick = () => newVisit();
$('#micBtn').onclick = () => (state.wantListening ? (stopListening(), renderMode()) : startListening());
$('#reviewBtn').onclick = goReview;
$('#confirmBtn').onclick = confirmVisit;
$('#discardBtn').onclick = () => confirm('Discard this note?') && discard();
$('#nextBtn').onclick = () => { state.note = null; show('home'); };
$('#printBtn').onclick = () => window.print();
$('#goHome').onclick = () => { stopListening(); show('home'); };
$('#cmdGo').onclick = () => { const v = $('#cmdInput').value.trim(); if (v) { handleFinal(v); $('#cmdInput').value = ''; } };
$('#cmdInput').onkeydown = (e) => e.key === 'Enter' && $('#cmdGo').click();
$('#typeGo').onclick = () => { const v = $('#typeInput').value.trim(); if (v) { newVisit(v); $('#typeInput').value = ''; } };
document.querySelectorAll('[data-sample]').forEach((b) => (b.onclick = () => newVisit(SAMPLES[b.dataset.sample])));
$('#resumeBtn').onclick = () => {
  const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
  if (!d) return;
  newVisit(null, false);
  Object.assign(state, { note: d.note, patient: d.patient, dictation: d.dictation || d.note.transcript || '', mode: 'dictate' });
  addTranscript(d.note.transcript);
  renderNote(); renderMode();
};
$('#lang').onchange = () => { localStorage.setItem('voicerx-lang', $('#lang').value); if (state.wantListening) { stopListening(); startListening(); } };
$('#settingsBtn').onclick = () => {
  const f = $('#settingsForm');
  for (const k of Object.keys(state.clinic)) if (f[k]) f[k].value = state.clinic[k];
  $('#settings').showModal();
};
$('#settings').addEventListener('close', async () => {
  if ($('#settings').returnValue !== 'save') return;
  const f = new FormData($('#settingsForm'));
  state.clinic = await api('/api/clinic', { method: 'PUT', body: Object.fromEntries(f) });
  $('#clinicName').textContent = state.clinic.name;
});
// keyboard shortcut: space toggles mic when not typing
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && state.screen === 'visit' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#micBtn').click(); }
});

(async function init() {
  $('#lang').value = localStorage.getItem('voicerx-lang') || 'en-IN';
  if (!SR) banner('Voice input works in <b>Chrome</b> or <b>Edge</b>. In this browser you can still type, or try a sample.', 'info');
  if (!navigator.onLine) banner('You are offline. Browser speech recognition needs internet; typing and saved drafts still work.', 'warn');
  window.addEventListener('offline', () => banner('Connection lost. Your draft is saved on this device. Type to continue, or wait for the connection.', 'warn'));
  window.addEventListener('online', () => banner(''));
  try { state.clinic = await api('/api/clinic'); $('#clinicName').textContent = state.clinic.name; } catch { /* offline */ }
  speechSynthesis?.getVoices();
  show('home');
})();
