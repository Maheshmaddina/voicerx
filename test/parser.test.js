import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDictation, applyCommand, normalise, matchDrug, summarise, reparseWithEdits, mergeNotes, bestAlternative } from '../src/parser.js';

const TODAY = new Date('2026-11-28');

test('English dictation becomes a full structured note', () => {
  const n = parseDictation('New patient Ramesh Kumar, 45, male. Fever for three days, body ache, BP 130 by 85, temperature 101. Diagnosis viral fever. Prescribe paracetamol 650 one tablet twice daily after food for five days. Cetirizine 10 at night for three days. Tests CBC and dengue. Review after one week.', TODAY);
  assert.deepEqual(n.patient, { name: 'Ramesh Kumar', age: 45, sex: 'M', returning: false });
  assert.equal(n.vitals.bp, '130/85 mmHg');
  assert.equal(n.vitals.temp, '101 °F');
  assert.equal(n.diagnosis, 'Viral fever');
  assert.equal(n.medicines.length, 2);
  assert.deepEqual([n.medicines[0].drug, n.medicines[0].strength, n.medicines[0].frequency, n.medicines[0].timing, n.medicines[0].duration],
    ['Paracetamol', '650 mg', 'Twice daily (1-0-1)', 'After food', '5 days']);
  assert.equal(n.medicines[1].frequency, 'Once at night (0-0-1)');
  assert.deepEqual(n.tests, ['CBC', 'Dengue NS1 / IgM']);
  assert.equal(n.followUp, '2026-12-05');
});

test('Hinglish (mixed Hindi + English) is understood', () => {
  const n = parseDictation('Patient Sunita Devi 32 female, teen din se bukhar aur khansi. Diagnosis URTI. Azithromycin 500 ek baar khane ke baad 3 din. Review 3 din baad.', TODAY);
  assert.equal(n.patient.name, 'Sunita Devi');
  assert.equal(n.patient.sex, 'F');
  assert.ok(n.complaints.some((c) => c.startsWith('Fever')));
  assert.ok(n.complaints.includes('Cough'));
  assert.equal(n.diagnosis, 'URTI');
  const az = n.medicines[0];
  assert.deepEqual([az.drug, az.frequency, az.timing, az.duration], ['Azithromycin', 'Once daily (1-0-0)', 'After food', '3 days']);
  assert.equal(n.followUp, '2026-12-01');
});

test('Devanagari digits and words are normalised', () => {
  assert.match(normalise('बुखार ३ दिन'), /fever 3 days/);
});

test('Misheard drug names are fuzzy-matched and flagged when unsure', () => {
  assert.equal(matchDrug('pantaprazol').name, 'Pantoprazole');
  const n = parseDictation('give domperidon 10 thrice daily 5 days and pantoprazol 40 once daily 14 days');
  assert.deepEqual(n.medicines.map((m) => m.drug), ['Domperidone', 'Pantoprazole']);
  const weird = parseDictation('give paramol 500 twice daily 3 days').medicines[0];
  assert.ok(weird.confidence < 0.8 && weird.suggestions.length === 3, 'low confidence names get 3 suggestions');
});

test('Dangerous doses block confirmation; missing fields warn', () => {
  const m = parseDictation('give paracetamol 6500 sos').medicines[0];
  assert.equal(m.blocking, true);
  assert.match(m.warnings.join(), /Check dose/);
  const m2 = parseDictation('give amoxicillin 500').medicines[0];
  assert.match(m2.warnings.join(), /Frequency missing/);
});

test('"3 days" is never read as a strength', () => {
  const m = parseDictation('give ORS twice daily for 3 days').medicines[0];
  assert.equal(m.strength, '');
  assert.equal(m.duration, '3 days');
});

test('Voice corrections: change, remove, add, override, confirm', () => {
  let n = parseDictation('Prescribe paracetamol 650 twice daily 5 days. Cetirizine 10 at night 3 days.');
  let r = applyCommand('change paracetamol to 500', n);
  assert.equal(r.note.medicines[0].strength, '500 mg');
  r = applyCommand('change duration of cetirizine to 5 days', r.note);
  assert.equal(r.note.medicines[1].duration, '5 days');
  r = applyCommand('remove cetirizine', r.note);
  assert.equal(r.note.medicines.length, 1);
  r = applyCommand('add ORS twice daily for 3 days', r.note);
  assert.equal(r.note.medicines[1].drug, 'ORS');
  r = applyCommand('remove xyzabc', r.note);
  assert.equal(r.action, 'none');
  assert.equal(applyCommand('confirm', r.note).action, 'confirm');
  const bad = parseDictation('give paracetamol 6500 sos');
  assert.equal(applyCommand('override', bad).note.medicines[0].blocking, false);
});

test('Read-back summary is short and mentions what needs checking', () => {
  const s = summarise(parseDictation('Patient Anil 38 male. Diagnosis gastritis. Give paracetamol 6500 sos.'));
  assert.match(s, /Anil, 38\. Gastritis\. 1 medicine\. 1 item needs checking/);
});

test('Patient names are never mistaken for drugs', () => {
  const n = parseDictation('Old patient Mohammed Irfan, 58. Routine check. BP 150 by 95.');
  assert.equal(n.medicines.length, 0);
  assert.equal(n.patient.returning, true);
});

test('Unsure drug names block confirmation until fixed', () => {
  const m = parseDictation('give paramol 500 twice daily 3 days').medicines[0];
  assert.equal(m.blocking, true);
});

test('Words like "medicine" or "prescription" are never read as drugs', () => {
  const n = parseDictation('Medicine paracetamol 650 twice daily for 5 days. Prescription medications please.');
  assert.deepEqual(n.medicines.map((m) => m.drug), ['Paracetamol']);
  assert.deepEqual(parseDictation('give medicine').medicines, []);
});

test('Speech split into pieces at pauses still gives full medicine details', () => {
  // Chrome sends finished pieces like these one at a time.
  const pieces = ['new patient Ravi 40 male', 'medicine paracetamol 650', 'twice daily after food', 'for 5 days', 'amlodipine 5 once daily', '1 month'];
  let note = null, said = '';
  for (const p of pieces) { said = said ? `${said} ${p}` : p; note = reparseWithEdits(said, note); }
  assert.deepEqual(note.medicines.map((m) => [m.drug, m.strength, m.frequency, m.timing, m.duration]), [
    ['Paracetamol', '650 mg', 'Twice daily (1-0-1)', 'After food', '5 days'],
    ['Amlodipine', '5 mg', 'Once daily (1-0-0)', '', '1 month'],
  ]);
  assert.ok(note.medicines.every((m) => !m.warnings.length));
});

test('Hand edits and voice removals survive later dictation', () => {
  let note = reparseWithEdits('give paracetamol 650 twice daily 5 days. cetirizine 10 at night 3 days', null);
  note = applyCommand('remove cetirizine', note).note;
  note = applyCommand('change paracetamol to 500', note).note;
  note = reparseWithEdits('give paracetamol 650 twice daily 5 days. cetirizine 10 at night 3 days. review after 1 week', note);
  assert.deepEqual(note.medicines.map((m) => [m.drug, m.strength]), [['Paracetamol', '500 mg']]);
  assert.ok(note.followUp);
});

test('A dosing-only piece after review attaches to the last medicine', () => {
  const base = parseDictation('give paracetamol 650');
  const merged = mergeNotes(base, parseDictation('twice daily for 3 days'));
  assert.equal(merged.medicines[0].frequency, 'Twice daily (1-0-1)');
  assert.equal(merged.medicines[0].duration, '3 days');
});

test('Spoken numbers and spelled-out abbreviations are understood', () => {
  const m = parseDictation('give paracetamol six fifty b d for five days').medicines[0];
  assert.deepEqual([m.strength, m.frequency, m.duration], ['650 mg', 'Twice daily (1-0-1)', '5 days']);
  assert.equal(parseDictation('give amoxicillin five hundred one zero one 5 days').medicines[0].strength, '500 mg');
  assert.equal(parseDictation('give amoxicillin 500 1 0 1 5 days').medicines[0].frequency, 'Twice daily (1-0-1)');
});

test('A drug split into two words by the speech engine is joined', () => {
  assert.equal(parseDictation('give panto prazole 40 once daily 10 days').medicines[0].drug, 'Pantoprazole');
});

test('The most prescription-like speech alternative is chosen', () => {
  assert.equal(bestAlternative(['para set a mall 650 twice daily', 'paracetamol 650 twice daily']), 1);
  assert.equal(bestAlternative(['paracetamol 650 twice daily', 'para set a mall 650 twice daily']), 0);
});

test('Form-style dictation from the user recording is understood', () => {
  // Exact pieces Chrome produced in the recording, in order.
  const pieces = ['surname Arjun', 'name Arjun', 'complaints fever', 'patient name Arjun', 'medicines', 'Paracetamol',
    'frequency 4 days', 'and morning afternoon and evening a day', 'those', 'three test no text required', 'no test required'];
  let note = null, said = '';
  for (const p of pieces) { said = said ? `${said} ${p}` : p; note = reparseWithEdits(said, note); }
  assert.equal(note.patient.name, 'Arjun');
  assert.deepEqual(note.complaints, ['Fever']);
  const m = note.medicines[0];
  assert.deepEqual([m.drug, m.strength, m.frequency, m.duration], ['Paracetamol', '', 'Thrice daily (1-1-1)', '4 days']);
  assert.deepEqual(note.tests, []);
});

test('Labelled fields: name, age, gender, any complaint', () => {
  const n = parseDictation('patient name Arjun Kumar age 30 gender male complaints burning feet and headache diagnosis neuropathy');
  assert.deepEqual([n.patient.name, n.patient.age, n.patient.sex], ['Arjun Kumar', 30, 'M']);
  assert.ok(n.complaints.includes('Headache') && n.complaints.includes('Burning feet'), n.complaints.join());
  assert.equal(n.diagnosis, 'Neuropathy');
});

test('Morning and night means twice daily', () => {
  assert.equal(parseDictation('give amoxicillin 500 morning and night 5 days').medicines[0].frequency, 'Twice daily (1-0-1)');
});
