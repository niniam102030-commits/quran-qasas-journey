# Project Memory & Rules — `quran-qasas-journey`

This file is automatically discovered by Google Antigravity across Desktop, Web, and Android so every session starts with the project's architecture, safety rules, and hard-won lessons.

---

## 1. Safe Development & Verification Protocol
1. **Pre-Edit Safety Checkpoint**: Before modifying, creating, or deleting files, create a Git checkpoint (`git add -A; git commit -m "checkpoint: before <brief_description>" --allow-empty`).
2. **Surgical Edits Only**: Prefer targeted edits (`edit_file`) over full rewrites. Never touch Surah 28 (`public/content/**`), Surah 29 (`content-golden/surah-29.golden.json`, `release/packs/surah-29.pack.json.gz`), or UI rendering unless explicitly asked.
3. **Mandatory Pre-Completion Checks** (all must pass before reporting done):
   - `npm test` (runs fast `vitest run --reporter=dot` with 5-seed sweeps; use `$env:SURAH_FILTER='<N>'; $env:SWEEP_SEEDS='50'; npx vitest run --reporter=dot src/learning/__tests__/modularSurahs.test.ts` as the 50-seed Go gate for newly added/edited surahs — never create new `surahsXtoY.test.ts` files)
   - `npm run lint`
   - `npm run build` (`tsc -b && vite build`)
   - `npm run validate:all` (Surah 28 strict structural + deep check)
   - `node scripts/validate-golden.mjs --surah=<N>` (whenever golden data or pipeline scripts are touched)
4. **Optional Local Tools**:
   - If `graphify` CLI is installed locally, run `graphify update .` once at the end after code changes. In cloud/Android environments without `graphify`, skip gracefully.
   - **Never** run `repomix` or update `pack/` automatically after edits; only generate `pack/` (`project_code.txt`, `prompt.txt`, `output_template.txt`) when the user explicitly asks for `pack` / `پک` / `repomix`.

---

## 2. Architecture & Critical Contracts
- **Stack**: React 19 + TypeScript + Vite + Tailwind + Dexie + Capacitor.
- **Auto-Release CI**: Pushing to `master` triggers `.github/workflows/android-apk.yml`, which lints, validates, tests, builds the Android APK, and publishes a new GitHub Release automatically.
- **Bundled vs Modular Surahs**:
  - **Surah 28 (Al-Qasas)**: Bundled static question bank (`public/content/**`).
  - **Surah 29 (Al-Ankabut) & New Surahs**: Modular gzipped packs (`release/packs/surah-<N>.pack.json.gz` + `release/packs/packs-catalog.json` with jsDelivr mirror). Keep `surah-1.pack.json` SHA-256 backward-compatible (`tajweed` only included in hash when present).
- **On-Device Question Generators**:
  - `src/learning/semanticGen.ts`: Stages 1–2 (9 types). Uses `normalizeFaBase` to ensure zero parenthetical base-gloss competitors (e.g., never `"از"` vs `"از (چیزی)"`).
  - `src/learning/structuralGen.ts`: Stages 3–8 (12 types). `genEndingChoice` includes a general same-start guard (`findSameOpeningRivals`) so same-opening verses never serve rival endings as distractors.
  - `src/learning/wordContext.ts`: Automatically attaches 2–4 word verse snippets for polysemous Arabic words/particles (`مَا`, `لَا`, `مَن`/`مِن`, `إِنَّ`/`أَن`/`إِنْ`, `لَوْ`, `لَمَّا`, etc.) in `QuestionRenderer.tsx` (highlighting target in `WORD_AR_TO_FA` and showing a blank `[ ؟ ]` pill in `WORD_FA_TO_AR` / `REVERSE_MEANING` without leaking the Arabic answer).
  - `src/learning/globalVocab.ts`: Tracks cross-surah vocabulary mastery (`globalVocabMastery`).
- **Cross-Surah & Cross-Stage Review Isolation**:
  - `unitBelongsToSurah(unitId, surah)` in `src/store/useLearningStore.ts` scopes `done`/`reviewQs`, `startBlindSpots`, and `buildDailyReviewQueue` strictly to `activeSurah` and stage skill.
- **Quranic Display Sanitization**:
  - Always pass displayed Quranic Arabic text through `formatQuranDisplay(...)` from `src/utils/quranDisplay.ts` so KFGQPC-Hafs never renders unsupported glyph circles.

---

## 3. Golden Data Pipeline & New-Surah Go Criteria
Follow `docs/NEW_SURAH_PLAYBOOK.md` strictly for every new surah:
1. `node scripts/prepare-golden-input.mjs --surah=<N>`
2. Curate `content-golden/sources/surah-<N>.*` (zero cross-surah inheritance of `tipFa`, `trapFa`, `meaningFa`, or `hard`; custom fluent Persian translations, not mechanical copies of a single translation).
3. `node scripts/compile-golden.mjs --surah=<N>`
   - Canonical `.normalize("NFC")` combining-mark order is enforced across `prepare-golden-input.mjs`, `compile-golden.mjs`, and `validate-golden.mjs`.
   - `STRICT_EXACT_HOMOGRAPHS` (exported from `prepare-golden-input.mjs`) forbids unvocalized `wordLexicon` fallbacks for homographs; 100% of `wordLexiconExact` and `wordOverrides` keys must match.
4. `node scripts/validate-golden.mjs --surah=<N>`
   - Validates per-occurrence syntactic roles (QUL `pos=N` vs `pos=P`), preposition-independent Arabic quotes in `tipFa`/`trapFa`/`meaningFa`, Persian story-entity checks (`STORY_ENTITY_CHECKS`), and unit gloss uniqueness.
5. `node scripts/build-surah-pack.mjs --surah=<N> --gzip --golden=content-golden/surah-<N>.golden.json --out-dir=release/packs --mirror-base-url=https://cdn.jsdelivr.net/gh/niniam102030-commits/quran-qasas-journey@master/release/packs`
6. **Mandatory Independent Manual Review Before Pack Release**:
   - Inspect every occurrence of `مَا`, `مَن`/`مِن`, `إِنَّ`/`إِنْ`/`أَنْ`, `لَا`, `لَوْ`, `لَمَّا`, `أَمْ`, `أَنَا`/`أَنَّا` in verse context.
   - Manually read all `tipFa` entries to confirm zero Persian references to absent stories/events.
   - Verify 50-seed question generation has **0** same-base competitors (`WORD_AR_TO_FA`/`WORD_FA_TO_AR`/`MATCH_WORDS`) and **0** same-opening rival endings (`ENDING_CHOICE`).

---

## 4. Communication Style
- Respond concisely in **Persian** (natural, clear terminology suitable for Persian-speaking learners).
- Ask before making major product or architectural decisions.
