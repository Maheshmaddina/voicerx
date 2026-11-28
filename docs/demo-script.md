# VoiceRx: 3-minute demo video script

Record the screen in **Chrome**, with the microphone allowed, at http://localhost:3000, and speak clearly. Before recording, delete old visits by running `docker compose down -v`, then `docker compose up --build`.

| Time | Show on screen | Say (voice-over) |
|---|---|---|
| 0:00–0:20 | Home screen | "Doctors in small clinics see 40 to 80 patients a day and write every prescription by hand. Notes are incomplete and hard to read. VoiceRx lets the doctor just speak." |
| 0:20–1:05 | Tap the mic and dictate the **English example** (below). Fields fill in live. | (Your dictation is the voice-over.) Then: "As I speak, it fills in the patient, vitals, diagnosis, medicines and follow-up." |
| 1:05–1:25 | Say **"review"**. The app reads back the summary. | Let the read-back play: "Ramesh Kumar, 45. Viral fever. 2 medicines, 2 tests…" |
| 1:25–1:50 | Say **"change paracetamol to 500"**, then **"remove cetirizine"**, then **"add ORS twice daily for 3 days"**. Rows flash. | "Corrections are by voice too, with no typing." |
| 1:50–2:05 | Say **"confirm"**. The prescription appears. Click *Send on WhatsApp* to show the message. | "One word and it's saved to the patient's history, ready to print or send on WhatsApp." |
| 2:05–2:35 | Next patient: dictate the **Hinglish example**. | "Doctors mix Hindi and English. 'Teen din se bukhar' becomes fever for 3 days. 'Raat ko' becomes at night." |
| 2:35–2:55 | Home, then the **"Unclear drug + high dose"** sample. Point at the orange and red rows. | "If a drug name is misheard, it suggests the right one. A dangerous dose like 6500 milligrams blocks confirmation. The doctor always stays in control." |
| 2:55–3:00 | Home screen | "VoiceRx: speak the consultation, get the prescription. No API keys, and it runs with one Docker command." |

**English example:**
> New patient Ramesh Kumar, 45, male. Fever for three days, body ache. BP 130 by 85, temperature 101. Diagnosis viral fever. Prescribe paracetamol 650, one tablet twice daily after food for five days. Cetirizine 10 at night for three days. Tests CBC and dengue. Review after one week.

**Hinglish example:**
> New patient Sunita, 32, female. Teen din se bukhar aur khansi. Diagnosis URTI. Azithromycin 500 ek baar khane ke baad 3 din. Paracetamol 650 SOS. Review 3 din baad.

Tips:
- Pause briefly between sentences. Speak drug names clearly.
- If a word comes out wrong in the recording, show the correction by voice. That is part of the demo.
- Upload to YouTube as **Unlisted** and check that it's 3:00 or less.
