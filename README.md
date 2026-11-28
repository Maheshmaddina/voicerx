# VoiceRx: speak the consultation, get the prescription

**Theme:** Healthcare access

VoiceRx is a voice-first notes and prescription app for OPD doctors at small clinics and Tier-2/3 hospitals in India. The doctor taps the mic and speaks the consultation the way they already talk, in English, Hinglish or Hindi. VoiceRx turns the speech into a structured note (patient, complaints, vitals, diagnosis, medicines, tests, follow-up). It reads back a short summary and takes corrections by voice. After the doctor confirms, it prints a clean A5 prescription or sends it on WhatsApp.

**No API keys needed.** Speech recognition uses the browser's built-in Web Speech API, and the medical parser runs locally in the app.

## Run it (one command)

```bash
docker compose up --build
```

Open **http://localhost:3000** in **Chrome or Edge**, which support voice input.

Without Docker, using Node 18+ with no `npm install` needed:

```bash
npm start
```

Run the parser tests:

```bash
npm test
```

> No microphone? On the home screen, tap one of the **sample** buttons (English, Hinglish, Unclear drug + high dose, Returning patient) or use **Type or paste instead**. The whole flow works the same way.

## The core flow (end to end)

1. **Tap the mic** and speak: *"New patient Ramesh Kumar, 45, male. Fever for three days, BP 130 by 85, temperature 101. Diagnosis viral fever. Paracetamol 650 twice daily after food for five days. Cetirizine 10 at night for three days. CBC and dengue. Review after one week."*
2. Fields **fill in live** as you speak. Say **"review"** (or tap *Review & read back*) when done.
3. VoiceRx **reads back** a short summary: *"Ramesh Kumar, 45. Viral fever. 2 medicines, 2 tests. Review on 5 December. Say confirm or tell me what to change."* It then listens for corrections.
4. **Correct by voice:** "change paracetamol to 500", "change duration of cetirizine to 5 days", "remove cetirizine", "add ORS twice daily 3 days", "diagnosis is typhoid", "override". Each changed row flashes.
5. Say **"confirm"**. The visit is saved to the patient's history and the **printable prescription** appears with Print and **Send on WhatsApp**.

Returning patients: say *"Old patient Mohammed Irfan"*. VoiceRx finds matching records and shows the last visit's diagnosis and medicines. If two patients have similar names, you say "1", "2" or "new" to pick.

## How it handles real clinics

| Problem | What VoiceRx does |
|---|---|
| **Background noise** | Speech with very low recognition confidence is shown struck through and **not used**. The app beeps and asks the doctor to repeat. Medium-confidence lines are highlighted. Recognition restarts automatically after pauses. |
| **Indian accents / misheard drug names** | Each spoken word is fuzzy-matched against a list of about 150 common Indian OPD drugs, generic and brand (`src/drugs.js`). "pantaprazol" becomes **Pantoprazole**. If the match is below 80%, the row is flagged with 3 tap-to-pick suggestions. |
| **Mixed languages (Hinglish)** | Hindi words, romanised or in Devanagari, are mapped to clinical English: *teen din se bukhar* becomes "fever × 3 days", *subah shaam* becomes twice daily, *raat ko* becomes at night, *khane ke baad* becomes after food. The note is always written in English. |
| **Unsafe values** | A dose above the usual maximum (for example paracetamol 6500 mg) shows a red warning and **blocks Confirm** until the doctor fixes it or says "override". A missing frequency or duration is flagged. |
| **Wrong patient** | Similar names are never merged silently. The doctor picks from a list showing age and last visit date. |
| **Interruptions / no internet** | The draft is saved on the device after every change. "Resume unfinished note" appears on the home screen. If the connection drops, typing still works. |
| **Doctor stays in control** | Nothing is saved or printed until the doctor confirms. Every field can also be edited by touch. |

## Project structure

```
server.js          Zero-dependency Node server: static files + JSON API (patients, visits, clinic)
src/parser.js      Speech → structured note: Hinglish/Devanagari normalisation, vitals, medicines,
                   fuzzy drug matching, dose checks, voice correction commands, read-back summary
src/drugs.js       Sample drug list (with demo dose limits) and lab tests
public/app.js      Voice capture (Web Speech API), live note UI, review/read-back (speech synthesis),
                   voice corrections, prescription and WhatsApp share
public/style.css   UI + A5 print layout
test/              Parser tests (node --test)
```

## Dependencies and what happens if they change

- **Speech-to-text:** browser Web Speech API (Chrome/Edge), free with no key. In Chrome, audio is processed by Google's speech service, so it needs internet. *If it becomes limited or unavailable:* the parser is independent of the speech engine, so it can be swapped for an on-device model (Whisper or IndicWhisper) or an Indian STT provider (Bhashini, Sarvam, AI4Bharat IndicConformer) behind the same interface. Typing works today as a fallback.
- **Text-to-speech:** browser `speechSynthesis` (free, on-device).
- **Understanding:** rule-based parser in this repo, with no LLM and no cost. An LLM can be added later for free-form notes, behind a key, with this parser as the offline fallback.
- **Storage:** a JSON file in a Docker volume. Swap for SQLite or Postgres when scaling.

## Disclaimer

This is a hackathon prototype. Dose limits and the drug list are illustrative and are **not clinical guidance**. All notes must be reviewed by the doctor before use.
