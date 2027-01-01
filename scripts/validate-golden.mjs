// scripts/validate-golden.mjs
// دروازهٔ اعتبارسنجی ساختاری و معنایی دادهٔ طلایی سوره (ضد آلودگی بین‌سوره‌ای، هم‌نگاره‌ها، ابهام و placeholder)
// اجرا: node scripts/validate-golden.mjs --surah=29
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const PLACEHOLDER_TRAPS = new Set(["-", "ندارد", "ندارد.", "هیچ", "ندارند"]);

const SURAH28_FOREIGN_PHRASES = [
  "مادر موسی",
  "چاه مدین",
  "چوپانان",
  "رود نیل",
  "دریای نیل",
  "صندوق",
  "به آب انداختن",
  "دختران شعیب",
  "مشت ناخواسته",
  "تَقْتُلُوهُ",
  "يَحْذَرُونَ",
  "وَعْدَ",
  "تُرِيدُ",
  "ترید",
  "الْيَمّ",
  "الیم",
];

function parseCliArgs(argv) {
  let surah = 29;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--surah=")) surah = Number(a.slice("--surah=".length)) || 29;
    else if (a === "--surah" && argv[i + 1]) surah = Number(argv[++i]) || 29;
  }
  return { surah };
}

function normAr(text) {
  return String(text ?? "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .trim();
}

function normArExact(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[\u06D6-\u06ED\u06DE\s]+/g, "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .trim();
}

function normFa(text) {
  return String(text ?? "")
    .replace(/[\u200C\u200D]/g, "")
    .replace(/[ي]/g, "ی")
    .replace(/[ك]/g, "ک")
    .replace(/[.,،؛:؟!«»()[\]\s]+/g, " ")
    .trim();
}

function normFaBase(text) {
  const stripped = String(text ?? "").replace(/\([^)]*\)/g, "");
  const base = normFa(stripped);
  return base || normFa(text);
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWordBoundary(normText, term) {
  const t = normFa(term);
  if (!t) return false;
  return new RegExp(`(?:^|\\s)${escapeRegExp(t)}(?=\\s|$)`).test(normText);
}

function hasNegativeWord(normText) {
  return /(?:^|\s)(?:نیست|نبود|نمی\S*|هیچ|نه|ندار\S*|نجست|نگردید)(?=\s|$)/.test(normText);
}

function stripMedialAlif(tok) {
  return tok.length >= 4 ? tok[0] + tok.slice(1).replace(/ا/g, "") : tok;
}

function matchesWordRoot(tok, rootAr) {
  const root = String(rootAr ?? "").trim();
  if (!root || root === "-") return false;
  const letters = normAr(root).replace(/\s+/g, "").split("").filter(Boolean);
  if (letters.length < 2) return false;
  let matched = 0;
  let pos = 0;
  for (const ch of letters) {
    const idx = tok.indexOf(ch, pos);
    if (idx !== -1) {
      matched++;
      pos = idx + 1;
    }
  }
  return matched >= 2 && (letters.length <= 2 ? matched === 2 : tok.includes(letters[0]) && tok.includes(letters[1]));
}

const STORY_ENTITY_CHECKS = [
  { fa: "موسی", vFa: ["موسی"], vAr: ["موسی"] },
  { fa: "فرعون", vFa: ["فرعون"], vAr: ["فرعون"] },
  { fa: "هامان", vFa: ["هامان"], vAr: ["همن"] },
  { fa: "قارون", vFa: ["قارون"], vAr: ["قرون"] },
  { fa: "شعیب", vFa: ["شعیب"], vAr: ["شعیب"] },
  { fa: "نوح", vFa: ["نوح"], vAr: ["نوح"] },
  { fa: "ابراهیم", vFa: ["ابراهیم"], vAr: ["ابرهیم"] },
  { fa: "لوط", vFa: ["لوط"], vAr: ["لوط"] },
  { fa: "اسحاق", vFa: ["اسحاق"], vAr: ["اسحق"] },
  { fa: "یعقوب", vFa: ["یعقوب"], vAr: ["یعقوب"] },
  { fa: "کشتی", vFa: ["کشتی", "سفینه"], vAr: ["السفینه", "فلک"] },
  { fa: "طوفان", vFa: ["طوفان"], vAr: ["الطوفان"] },
  { fa: "چاه", vFa: ["چاه"], vAr: ["بئر"] },
  { fa: "فقیر", vFa: ["فقیر", "نیازمند"], vAr: ["فقیر"] },
  { fa: "چوپان", vFa: ["چوپان"], vAr: ["رعاء"] },
  { fa: "نیل", vFa: ["نیل"], vAr: ["الیم"] },
  { fa: "صندوق", vFa: ["صندوق", "تابوت"], vAr: ["التابوت"] },
  { fa: "عصا", vFa: ["عصا"], vAr: ["عصا"] },
  { fa: "عنکبوت", vFa: ["عنکبوت"], vAr: ["العنکبوت"] },
  { fa: "مدین", vFa: ["مدین"], vAr: ["مدین"] },
  { fa: "عاد", vFa: ["عاد"], vAr: ["عاد"] },
  { fa: "ثمود", vFa: ["ثمود"], vAr: ["ثمود"] },
  { fa: "گوساله", vFa: ["گوساله"], vAr: ["عجل"] },
  { fa: "سلیمان", vFa: ["سلیمان"], vAr: ["سلیمن"] },
  { fa: "داوود", vFa: ["داوود", "داود"], vAr: ["داود"] },
  { fa: "یوسف", vFa: ["یوسف"], vAr: ["یوسف"] },
  { fa: "مریم", vFa: ["مریم"], vAr: ["مریم"] },
  { fa: "عیسی", vFa: ["عیسی"], vAr: ["عیسی"] },
  { fa: "یونس", vFa: ["یونس"], vAr: ["یونس"] },
  { fa: "ایوب", vFa: ["ایوب"], vAr: ["ایوب"] },
];

const NEGATIVE_MA_GLOSSES = new Set(["نه", "نیست", "نبود", "و نه", "و نیست", "هیچ", "هیچکس"]);
const INTERROGATIVE_PERSON_GLOSSES = new Set(["چه کسی", "چه کس", "کیست", "و چه کسی", "و کیست"]);

const reExact = (pattern) => new RegExp(pattern.normalize("NFC"));
const RE_MAN = reExact("^(?:وَ|فَ)?مَ(?:ّ)?نْ?$");
const RE_MIN = reExact("^(?:وَ|فَ)?مِ(?:ّ)?ن");
const RE_INNA = reExact("^(?:وَ|فَ)?إِنَّ$");
const RE_IN_COND = reExact("^(?:وَ)?إِنْ?$");
const RE_AN = reExact("^(?:أَن|أَنْ)$");
const RE_ANA = reExact("^أَنَا$");
const RE_ANNA_PL = reExact("^(?:أَنَّا|أَنَّآ|وَأَنَّا)");
const RE_AAMANNA = reExact("^(?:ءَامَنَّا|آمَنَّا)");
const RE_LAMMA = reExact("^(?:وَلَمَّا|فَلَمَّا|لَمَّا)ٓ?$");
const RE_ALL_QUOTES = /«([^»]+)»/g;

function hasAny(text, list) {
  const n = normFa(text);
  return list.some((p) => n.includes(normFa(p)));
}

async function loadSurah28ContaminationSets() {
  const tips = new Set();
  const traps = new Set();
  const mergedDir = path.join(ROOT_DIR, "public", "content", "merged");
  try {
    const files = (await fs.readdir(mergedDir)).filter((f) => f.endsWith(".partA.json"));
    for (const f of files) {
      const part = JSON.parse(await fs.readFile(path.join(mergedDir, f), "utf8"));
      for (const l of part.lexicon ?? []) {
        if (typeof l.tipFa === "string" && l.tipFa.trim() && l.tipFa.trim() !== "-") {
          tips.add(normFa(l.tipFa));
        }
        if (typeof l.trapFa === "string" && l.trapFa.trim() && l.trapFa.trim() !== "-") {
          traps.add(normFa(l.trapFa));
        }
      }
    }
  } catch {
    // ignore if mergedDir missing in synthetic env
  }
  return { tips, traps };
}

/**
 * اعتبارسنجی جامع (ساختاری + معنایی) دادهٔ طلایی سوره.
 * قابل فراخوانی مستقیم در build-surah-pack.mjs و تست‌های خودکار.
 */
export async function validateGoldenData(golden, input, options = {}) {
  const surah = Number(options.surah ?? golden?.surah ?? 0);
  const errors = [];
  const warnings = [];

  if (!golden || golden.schema !== "qasas.golden.v1") {
    errors.push(`Invalid schema: ${golden?.schema}`);
  }
  if (golden?.surah !== surah) {
    errors.push(`Surah mismatch: ${golden?.surah} != ${surah}`);
  }

  const s28 =
    options.surah28Sets ??
    (surah !== 28 ? await loadSurah28ContaminationSets() : { tips: new Set(), traps: new Set() });

  const goldenVerseByN = new Map((golden?.verses ?? []).map((v) => [v.n, v]));
  const lexByWordId = new Map((golden?.lexicon ?? []).map((l) => [l.wordId, l]));
  const unitGlossMap = new Map(); // `${unitId}||${normFa(gloss)}` -> Set<arNorm>
  const unitBaseGlossMap = new Map(); // `${unitId}||${normFaBase(gloss)}` -> Set<arNorm>
  const posByArNorm = new Map(); // arNorm -> Array<{ id, pos, glossN }>
  const inputVerses = input?.verses ?? [];
  const inputVerseByN = new Map(inputVerses.map((v) => [v.n, v]));

  let hardCount = 0;
  let sameGlossMeaningCount = 0;

  for (const iv of inputVerses) {
    const gv = goldenVerseByN.get(iv.n);
    if (!gv) {
      errors.push(`Missing verse ${iv.n}`);
      continue;
    }
    if (!gv.fa || typeof gv.fa !== "string" || gv.fa.trim().length < 2) {
      errors.push(`Verse ${iv.n}: empty fa translation`);
    }
    if (/[a-zA-Z]{4,}/.test(gv.fa || "")) {
      errors.push(`Verse ${iv.n}: unexpected Latin text in fa`);
    }

    const chunks = gv.chunks ?? [];
    if (chunks.length === 0) {
      errors.push(`Verse ${iv.n}: missing chunks`);
    } else {
      let expectedFrom = 1;
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        if (c.from !== expectedFrom) {
          errors.push(`Verse ${iv.n} chunk[${i}]: expected from=${expectedFrom}, got ${c.from}`);
        }
        if (typeof c.to !== "number" || c.to < c.from || c.to > iv.words.length) {
          errors.push(`Verse ${iv.n} chunk[${i}]: invalid to=${c.to} (words=${iv.words.length})`);
        }
        if (!c.fa || typeof c.fa !== "string" || !c.fa.trim()) {
          errors.push(`Verse ${iv.n} chunk[${i}]: empty chunk fa`);
        }
        expectedFrom = c.to + 1;
      }
      if (expectedFrom !== iv.words.length + 1) {
        errors.push(`Verse ${iv.n}: chunks end at ${expectedFrom - 1}, expected ${iv.words.length}`);
      }
    }

    const verseArNormText = normAr(iv.arText || "");
    const verseTokensNoMedialAlif = verseArNormText.split(/\s+/).filter(Boolean).map(stripMedialAlif);
    const windowNums = [iv.n - 1, iv.n, iv.n + 1];
    const windowArNorm = windowNums
      .map((n) => normAr(inputVerseByN.get(n)?.arText || ""))
      .join(" ");
    const windowFaNorm = windowNums
      .map((n) => normFa(goldenVerseByN.get(n)?.fa || ""))
      .join(" ");
    const wordsArr = iv.words ?? [];

    for (let idx = 0; idx < wordsArr.length; idx++) {
      const w = wordsArr[idx];
      const l = lexByWordId.get(w.id);
      if (!l) {
        errors.push(`Missing lexicon entry for ${w.id} (verse ${iv.n})`);
        continue;
      }
      const gloss = String(l.gloss ?? "").trim();
      const meaningFa = String(l.meaningFa ?? "").trim();
      const trapFa = typeof l.trapFa === "string" ? l.trapFa.trim() : "";
      const tipFa = typeof l.tipFa === "string" ? l.tipFa.trim() : "";
      const glossN = normFa(gloss);
      const meaningN = normFa(meaningFa);

      if (!gloss) errors.push(`${w.id}: empty gloss`);
      if (!meaningFa) errors.push(`${w.id}: empty meaningFa`);
      if (typeof l.hard !== "boolean") errors.push(`${w.id}: hard must be boolean`);

      if (glossN && glossN === meaningN) {
        sameGlossMeaningCount++;
        if (surah >= 33 && gloss.trim() === meaningFa.trim()) {
          errors.push(`${w.id}: gloss and meaningFa cannot be identical ('${gloss}')`);
        }
      }

      // ۱. بررسی ریشهٔ QUL برای حروف و ضمایر
      if (String(w.rootAr || "-") === "-" && String(l.rootAr || "-") !== "-") {
        errors.push(`${w.id}: QUL rootAr is '-', but lexicon has '${l.rootAr}'`);
      }

      // ۲. جلوگیری از placeholder و هم‌معنایی trap / distractors
      if (trapFa && PLACEHOLDER_TRAPS.has(trapFa)) {
        errors.push(`${w.id}: placeholder trapFa '${trapFa}' is forbidden`);
      }
      if (trapFa && (normFa(trapFa) === glossN || normFa(trapFa) === meaningN)) {
        errors.push(`${w.id}: trapFa '${trapFa}' collides with gloss/meaningFa`);
      }
      if (Array.isArray(l.distractorsFa)) {
        const seenD = new Set();
        for (const rawD of l.distractorsFa) {
          const d = String(rawD ?? "").trim();
          const dn = normFa(d);
          if (!d || PLACEHOLDER_TRAPS.has(d)) {
            errors.push(`${w.id}: invalid/placeholder distractor '${d}'`);
          } else if (dn === glossN || seenD.has(dn)) {
            errors.push(`${w.id}: duplicate or answer-colliding distractor '${d}'`);
          }
          seenD.add(dn);
        }
      }

      if (l.hard) {
        hardCount++;
        if (!trapFa || PLACEHOLDER_TRAPS.has(trapFa) || normFa(trapFa) === glossN) {
          errors.push(`${w.id}: hard word missing valid trapFa`);
        }
      }

      // ۳. اسکن آلودگی بین‌سوره‌ای (کپی عینی از قصص + واژگان بیگانه از بافت قصص)
      if (surah !== 28) {
        if (tipFa && s28.tips.has(normFa(tipFa))) {
          errors.push(`${w.id}: tipFa copied verbatim from Surah 28 ('${tipFa.slice(0, 40)}...')`);
        }
        if (trapFa && s28.traps.has(normFa(trapFa))) {
          errors.push(`${w.id}: trapFa copied verbatim from Surah 28 ('${trapFa}')`);
        }
      }
      const metaCombined = `${tipFa} || ${trapFa} || ${meaningFa}`;
      for (const fp of SURAH28_FOREIGN_PHRASES) {
        const fpNorm = normAr(fp);
        if (metaCombined.includes(fp) && !verseArNormText.includes(fpNorm)) {
          errors.push(`${w.id}: foreign Surah-28 context phrase '${fp}' found in tip/trap/meaning`);
        }
      }

      // ۳ب. ممنوعیت توضیح مبهم یا دوپهلو و اسکن عمومی ارجاع عبارتیِ غایب از آیه در tip/trap/meaning
      if (meaningFa.includes("بر حسب اعراب")) {
        errors.push(`${w.id}: ambiguous hedged meaningFa '${meaningFa}' is forbidden`);
      }
      if (
        gloss.includes("/") &&
        ((hasAny(gloss, ["اگر"]) && hasAny(gloss, ["همانا"])) ||
          (hasAny(gloss, ["از"]) && hasAny(gloss, ["کس"])))
      ) {
        errors.push(`${w.id}: contradictory multi-sense gloss '${gloss}' is forbidden`);
      }

      // اسکن همهٔ نقل‌قول‌های عربی در tipFa/trapFa/meaningFa (بدون وابستگی به حرف اضافه)
      for (const fieldText of [tipFa, trapFa, meaningFa]) {
        if (!fieldText) continue;
        for (const refMatch of fieldText.matchAll(RE_ALL_QUOTES)) {
          const q = String(refMatch[1] ?? "").trim();
          if (!q || /[پچژگ]/.test(q)) continue;
          const hasArabicCitationSignal = /[\u064B-\u0652\u0670]/.test(q);
          if (!hasArabicCitationSignal) continue;
          const tokens = normAr(q).split(/\s+/).filter(Boolean);
          if (tokens.length === 0 || tokens.every((t) => t.length <= 1)) continue;
          const beforeQuote = fieldText.slice(Math.max(0, (refMatch.index ?? 0) - 28), refMatch.index ?? 0);
          const afterQuote = fieldText.slice((refMatch.index ?? 0) + refMatch[0].length, (refMatch.index ?? 0) + refMatch[0].length + 24);
          const isExplicitContrast =
            tokens.length === 1 &&
            (/(?:نه|با|در\s+برابر|غیر\s+از)\s*$/.test(beforeQuote) || /^\s*\([^)]+\)\s*اشتباه\s+نشود|^\s*اشتباه\s+نشود/.test(afterQuote));
          if (isExplicitContrast) continue;
          for (const tok of tokens) {
            if (tok.length < 2) continue;
            const tokStem = stripMedialAlif(tok);
            const inVerse =
              verseArNormText.includes(tok) ||
              (tokStem.length >= 2 && verseTokensNoMedialAlif.some((vt) => vt.includes(tokStem))) ||
              matchesWordRoot(tok, w.rootAr);
            if (!inVerse) {
              errors.push(
                `${w.id}: Arabic quote «${q}» in tip/trap/meaning mentions word '${tok}' absent from verse ${iv.n}`,
              );
              break;
            }
          }
        }
      }

      // اسکن موجودیت‌ها و رویدادهای داستانی فارسی در tipFa و meaningFa (در پنجرهٔ محلی آیه)
      const tipAndMeaningNorm = normFa(`${tipFa} ${meaningFa}`);
      if (tipAndMeaningNorm) {
        for (const entity of STORY_ENTITY_CHECKS) {
          if (!hasWordBoundary(tipAndMeaningNorm, entity.fa)) continue;
          const inWindowFa = entity.vFa.some((x) => hasWordBoundary(windowFaNorm, x) || windowFaNorm.includes(normFa(x)));
          const inWindowAr = entity.vAr.some((x) => windowArNorm.includes(x));
          if (!inWindowFa && !inWindowAr) {
            errors.push(
              `${w.id}: tip/meaning references story entity/event '${entity.fa}' absent from verse ${iv.n} context`,
            );
          }
        }
      }

      // ۴. فهرست سفید هم‌نگاره‌ها و حروف با اعراب دقیق (NFC-normalized)
      const arExact = normArExact(w.ar);
      const arNorm = w.arNorm || normAr(w.ar);
      const coveringChunk = chunks.find((c) => w.i >= c.from && w.i <= c.to);
      const clauseFa = coveringChunk?.fa || gv.fa || "";
      const clauseNorm = normFa(clauseFa);
      const nextWordNorm = wordsArr[idx + 1] ? normAr(wordsArr[idx + 1].ar) : "";
      const prevWordNorm = idx > 0 ? normAr(wordsArr[idx - 1].ar) : "";

      // مَن / مَّنْ (فتحه روی میم یا QUL pos=N) vs مِن (کسره روی میم یا QUL pos=P)
      if (RE_MAN.test(arExact) || (arNorm === "من" && w.pos === "N")) {
        if (["از", "و از", "از میان", "از آن"].includes(glossN)) {
          errors.push(`${w.id} (${w.ar}): مَن with fatha cannot have gloss '${gloss}'`);
        }
        if (!hasAny(gloss, ["کس", "هر کس", "چه کس", "آن که", "آنکه", "آن کس", "کسی"])) {
          errors.push(`${w.id} (${w.ar}): مَن requires person gloss, got '${gloss}'`);
        }
        if (INTERROGATIVE_PERSON_GLOSSES.has(glossN)) {
          const isInterrogative =
            ["سالتهم", "یسئلونک", "سال", "تسئل"].includes(prevWordNorm) ||
            String(gv.fa ?? "").includes("؟") ||
            hasAny(gv.fa ?? "", ["چه کسی", "کیست"]);
          if (!isInterrogative) {
            errors.push(
              `${w.id} (${w.ar}): interrogative gloss '${gloss}' does not match non-interrogative context in verse ${iv.n}`,
            );
          }
        }
      }
      if ((RE_MIN.test(arExact) || w.pos === "P") && ["من", "ممن", "ومن", "فمن"].includes(arNorm)) {
        if (hasAny(gloss, ["کسی که", "هر کس", "چه کس"])) {
          errors.push(`${w.id} (${w.ar}): مِن with kasra cannot have person gloss '${gloss}'`);
        }
      }

      // إِنَّ / وَإِنَّ / فَإِنَّ vs إِنْ vs أَنْ vs أَنَّا vs أَنَا
      if (RE_INNA.test(arExact)) {
        if (hasAny(gloss, ["که", "اگر"]) || !hasAny(gloss, ["همانا", "بی‌گمان", "بی‌تردید", "قطعاً", "به راستی"])) {
          errors.push(`${w.id} (${w.ar}): إِنَّ (emphasis) requires emphasis gloss, got '${gloss}'`);
        }
      }
      if (RE_IN_COND.test(arExact) && arExact.includes("إِ") && !arExact.includes("\u0651")) {
        if (glossN === "که" || hasAny(gloss, ["همانا"])) {
          errors.push(`${w.id} (${w.ar}): إِنْ (conditional) cannot have gloss '${gloss}'`);
        }
      }
      if (RE_AN.test(arExact)) {
        if (["همانا", "بی‌گمان"].includes(glossN)) {
          errors.push(`${w.id} (${w.ar}): أَنْ cannot have gloss '${gloss}'`);
        }
      }
      if (RE_ANA.test(arExact) && !arExact.includes("\u0651")) {
        if (glossN.includes("ما") || !hasAny(gloss, ["من"])) {
          errors.push(`${w.id} (${w.ar}): أَنَا means 'من', got '${gloss}'`);
        }
      }
      if (RE_ANNA_PL.test(arExact)) {
        if (!hasAny(gloss, ["ما"])) {
          errors.push(`${w.id} (${w.ar}): أَنَّا must include 'ما', got '${gloss}'`);
        }
      }

      // أَمْ vs أُمّ
      if (arNorm === "ام" && glossN.includes("مادر")) {
        errors.push(`${w.id} (${w.ar}): أَمْ cannot have gloss '${gloss}'`);
      }

      // أَلِيمٌ vs الْيَمّ
      if (arNorm === "الیم") {
        if (glossN.includes("دریا") || meaningN.includes("دریا") || l.rootAr === "ي م م") {
          errors.push(`${w.id} (${w.ar}): أَلِيم means دردناک (أ ل م), got '${gloss}' / root '${l.rootAr}'`);
        }
        if (!hasAny(gloss, ["درد"])) {
          errors.push(`${w.id} (${w.ar}): أَلِيم must mean دردناک/پردرد, got '${gloss}'`);
        }
      }

      // ءَامَنَّا vs آمِنًا
      if (RE_AAMANNA.test(arExact) || (arNorm === "ءامنا" && w.pos === "V")) {
        if (glossN === "امن" || meaningN.includes("امن و امان")) {
          errors.push(`${w.id} (${w.ar}): آمَنَّا means ایمان آوردیم, got '${gloss}'`);
        }
      }

      // وَلِيّ
      if (arNorm === "ولی" && hasAny(gloss, ["پشت کرد", "برگشت"])) {
        errors.push(`${w.id} (${w.ar}): وَلِيّ means سرپرست/یاور, got '${gloss}'`);
      }

      // لَوْ در لَوْ كَانُوا يَعْلَمُونَ و وَلَوْ شِئْنَا
      if (arNorm === "لو" && nextWordNorm === "کانوا") {
        if (glossN === "ای کاش" && trapFa && normFa(trapFa) === "اگر") {
          errors.push(`${w.id} (${w.ar}): لَوْ in لَوْ كَانُوا يَعْلَمُونَ should not trap 'اگر' as wrong`);
        }
      }
      if (arNorm === "ولو" && nextWordNorm === "شئنا") {
        if (hasAny(gloss, ["کاش"]) || hasAny(meaningFa, ["کاش"])) {
          errors.push(`${w.id} (${w.ar}): وَلَوْ شِئْنَا is conditional ('و اگر'), not wishful ('کاش')`);
        }
      }

      // الٓمٓ (حروف مقطعه) vs أَلَمْ (استفهام و نفی)
      if (arNorm === "الم") {
        const isMuqatta = arExact.includes("\u0653") && !arExact.includes("أ");
        if (isMuqatta && (glossN === "آیا نه" || hasAny(gloss, ["آیا"]))) {
          errors.push(`${w.id} (${w.ar}): muqatta'at الٓمٓ cannot have interrogative gloss '${gloss}'`);
        }
        if (!isMuqatta && hasAny(gloss, ["الف", "لام", "میم"])) {
          errors.push(`${w.id} (${w.ar}): أَلَمْ cannot have muqatta'at gloss '${gloss}'`);
        }
      }

      // خَلْقُ (اسم) vs خَلَقَ (فعل)
      if (arNorm === "خلق") {
        if (w.pos === "N" && (glossN === "آفرید" || gloss.includes("/"))) {
          errors.push(`${w.id} (${w.ar}): noun خَلْقُ (QUL pos=N) cannot have verb/mixed gloss '${gloss}'`);
        }
        if (w.pos === "V" && (glossN === "آفرینش" || gloss.includes("/"))) {
          errors.push(`${w.id} (${w.ar}): verb خَلَقَ (QUL pos=V) cannot have noun/mixed gloss '${gloss}'`);
        }
      }

      // كَانَ (فعل) vs كَأَن / كَأَنَّ (حرف)
      if (arNorm === "کان") {
        if (w.pos === "V" && hasAny(gloss, ["گویی"])) {
          errors.push(`${w.id} (${w.ar}): verb كَانَ (QUL pos=V) cannot have كَأَنَّ gloss '${gloss}'`);
        }
        if (w.pos === "P" && (glossN === "بود" || glossN === "باشد")) {
          errors.push(`${w.id} (${w.ar}): particle كَأَن/كَأَنَّ (QUL pos=P) cannot have verb gloss '${gloss}'`);
        }
      }

      // إِلَىَّ (متکلم وحده) باید ضمیر «من» را نشان دهد (از سورهٔ ۳۰ به بعد؛ سورهٔ ۲۹ فریز است)
      if (surah >= 30 && (arExact === "إِلَىَّ" || arExact === "إِلَيَّ")) {
        if (!hasAny(gloss, ["من"])) {
          errors.push(`${w.id} (${w.ar}): إِلَىَّ (1st-person suffix) must include 'من', got '${gloss}'`);
        }
      }

      // لَا نفی جنس vs لَا نفی فعل
      if (arNorm === "لا" && wordsArr[idx + 1]?.pos === "V" && glossN === "هیچ نیست") {
        errors.push(`${w.id} (${w.ar}): لَا before verb cannot have existential negation gloss 'هیچ نیست'`);
      }

      // گاردهای اعرابی برای سوره‌های ۳۰ به بعد (سورهٔ ۲۹ فریز است)
      if (surah >= 30) {
        if (arNorm === "الا") {
          if (arExact === "أَلَا" || arExact === "أَلَآ") {
            if (glossN === "مگر" || glossN === "جز" || glossN === "مگر جز") {
              errors.push(`${w.id} (${w.ar}): أَلَا (fatha) cannot have exception gloss '${gloss}'`);
            }
          } else if (arExact.startsWith("إِلَّا")) {
            if (hasAny(gloss, ["آگاه باشید", "آیا نه"])) {
              errors.push(`${w.id} (${w.ar}): إِلَّا (kasra) cannot have أَلَا gloss '${gloss}'`);
            }
          }
        }
        if (arNorm === "انی" && (arExact === "أَنِّى" || arExact === "أَنِّىٓ")) {
          if (hasAny(gloss, ["همانا من"])) {
            errors.push(`${w.id} (${w.ar}): أَنِّي (fatha) means 'که من', not '${gloss}'`);
          }
        }
        if (arNorm === "انه" && (arExact === "أَنَّهُ" || arExact === "أَنَّهُۥ")) {
          if (hasAny(gloss, ["همانا او"])) {
            errors.push(`${w.id} (${w.ar}): أَنَّهُ (fatha) means 'که او', not '${gloss}'`);
          }
        }
        if (arNorm === "الاخرین") {
          if (arExact.includes("خِر") && (hasAny(gloss, ["دیگران"]) || gloss.includes("/"))) {
            errors.push(`${w.id} (${w.ar}): ٱلْـَٔاخِرِينَ (kasra) means 'آیندگان', got '${gloss}'`);
          }
          if (arExact.includes("خَر") && (hasAny(gloss, ["آیندگان"]) || gloss.includes("/"))) {
            errors.push(`${w.id} (${w.ar}): ٱلْـَٔاخَرِينَ (fatha) means 'دیگران', got '${gloss}'`);
          }
        }
        if (w.pos && glossN) {
          let arr = posByArNorm.get(arNorm);
          if (!arr) {
            arr = [];
            posByArNorm.set(arNorm, arr);
          }
          arr.push({ id: w.id, pos: w.pos, glossN });
        }
      }

      // گاردهای سخت‌گیرانهٔ کیفیت واژگان برای سوره‌های ۳۳ به بعد
      if (surah >= 33) {
        const RE_FORBIDDEN_PAREN_ROT =
          /\((?:میان|میانِ|بین|بینِ|سوی|سویِ|جانب|جانبِ|طرف|طرفِ|جهت|جهتِ|نزد|پیش|پیشِ|پس|پسِ|درون|درونِ|بیرون|داخل|خارج|ضمن|ضمنِ|گروه|گروهِ|جملهٔ|جمله|جنسِ|نوعِ|پیش از|الِ تعریف|ال|این|آنان|عذاب|خبرهای|مؤمن|تشدید|تشدید نفی|ایمان می‌آوریم|ادغام|مد|خمر\/عسل|نزدِ|مرگ|نفی\/استفهام|دوری)\)/;
        // چرخش پرانتزیِ عمومی: حرف اضافهٔ تنها (از/به/برای/در/...) + هر قید پرانتزی،
        // برای پنهان‌کردن هم‌معناییِ مِن/عَن/إِلَى/لِـ و مانند آن (مثل «از (بینِ)»)
        const RE_BARE_PREP_PAREN_ROT =
          /^(?:و\s+|پس\s+)?(?:از|به|برای|در|بر|با|تا|نزد|سوی|جانب|میان|بین|درباره|دربارهٔ)\s*\([^)]+\)\s*$/;
        if (RE_FORBIDDEN_PAREN_ROT.test(gloss) || RE_BARE_PREP_PAREN_ROT.test(gloss.trim())) {
          errors.push(`${w.id} (${w.ar}): forbidden parenthetical rotation/label in gloss '${gloss}'`);
        }
        const PREPOSITION_PRON_ROT_WORDS = new Set([
          "من", "ومن", "فمن", "منا", "منه", "منها", "منهم", "منک", "منکم", "منی",
          "عن", "عنه", "عنها", "عنهم", "عنک", "عنکم", "عنی", "عنا",
          "له", "وله", "فله", "لها", "ولها", "لهم", "ولهم", "فلهم", "لک", "لکم", "لنا", "لی",
          "الی", "والی", "الیه", "الیها", "الیهم", "الیک", "الیکم", "الینا",
          "علیه", "علیها", "علیهم", "علیک", "علیکم", "علینا",
          "فیه", "فیها", "فیهم", "فیک", "فیکم", "فینا",
          "به", "بها", "بهم", "بک", "بکم", "بنا", "بی",
        ]);
        const RE_FORBIDDEN_PLAIN_ROT =
          /(?:از پسِ|پس ازِ|از جنسِ|از جانبِ|در موردِ|از مسیرِ|از درونِ|از میانِ|از میان|از بینِ|از بین|از جمله|در نهی از|به پیشگاه|از خودشان|پیشاپیش|از سوی خود|(?:برایشان|برایش|برای او|برای آنان|برای آنها|برای ایشان|برای شما|برای ما|برای من|برای تو)[\s\u200C]+(?:است|هست|هستند|بود|باشد)(?=$|[\s\u200C.,،؛:؟!«»()]))/;
        if (PREPOSITION_PRON_ROT_WORDS.has(arNorm) && RE_FORBIDDEN_PLAIN_ROT.test(gloss)) {
          errors.push(`${w.id} (${w.ar}): forbidden non-parenthetical rotation in gloss '${gloss}'`);
        }
        if (gloss.includes("تشدید")) {
          errors.push(`${w.id} (${w.ar}): forbidden 'تشدید' label in gloss '${gloss}'`);
        }
        if (gloss.includes("نفی فعل") && wordsArr[idx + 1]?.pos && wordsArr[idx + 1].pos !== "V") {
          errors.push(`${w.id} (${w.ar}): 'نفی فعل' gloss before non-verb (${wordsArr[idx + 1].ar}) in '${gloss}'`);
        }
        const prevNorm = idx > 0 ? normAr(wordsArr[idx - 1].ar) : "";
        // «را»ی مفعولی با جداکنندهٔ فاصله یا نیم‌فاصله (ZWNJ/ZWJ): «خدا‌را» هم گرفته شود،
        // ولی «به‌راستی» (را پیشوند واژهٔ دیگر) نه.
        const hasObjectRa = /(?:^|[\s\u200C\u200D])را(?=$|[\s\u200C\u200D.,،؛:؟!«»()[\]])/.test(gloss);
        // حروف جر و ظرف‌های مضاف که اسم پس از آن‌ها مجرور است (دُونَ، مَعَ، بَيْنَ، لَدَى...)
        const MAJRUR_GOVERNORS = new Set([
          "فی", "في", "من", "الی", "الي", "علی", "علي", "عن", "عند",
          "دون", "مع", "بین", "لدی", "لدن", "فوق", "تحت",
          "خلف", "امام", "وراء", "حول", "نحو", "منذ", "مذ", "خلا", "عدا", "حاشا",
        ]);
        const prevIsMajrurGovernor =
          MAJRUR_GOVERNORS.has(prevNorm) ||
          (/^[وف]/.test(prevNorm) && MAJRUR_GOVERNORS.has(prevNorm.slice(1))) ||
          // قَبْل/بَعْد فقط وقتی مضاف‌اند (فتحه/کسره روی لام/دال) حاکم‌اند؛
          // قَبْلُ/بَعْدُ منقطع از اضافه است و اسم پس از آن می‌تواند مفعول باشد (۴۰:۷۴).
          ((prevNorm === "قبل" || prevNorm === "بعد") &&
            /[لد][\u064E\u0650]$/.test((wordsArr[idx - 1]?.ar || "").normalize("NFC")));
        if (w.pos === "N" && hasObjectRa && prevIsMajrurGovernor) {
          errors.push(`${w.id} (${w.ar}): noun after preposition '${wordsArr[idx - 1].ar}' cannot have object marker 'را' in '${gloss}'`);
        }
        const RE_BI_LI_PREP_WORD =
          /^(?:وَ|فَ|أَ)?(?:ب(?:\u0650\u0651|\u0651\u0650|\u0650)(?:مَا|هِ|هَا|هِم|هُم|هِمَا|كَ|كُم|نَا|ى|ٱل|هَ|ذَ|عِبَاد|ـَٔابَ|\p{L})|ل(?:\u0650\u0651|\u0651\u0650|\u0650)(?:مَا|ى|ىَ|هُ|هَا|هِم|هُم|كَ|كُم|نَا|رَبّ|ٱل|ـَٔ|لّ|أَ|\p{L})|ل(?:\u064e\u0651|\u0651\u064e|\u064e)(?:هُ|هَا|هُم|هِم|كَ|كُم|نَا))/u;
        const RE_ROOT_BI_LI_NOUN =
          /^(?:وَ|فَ)?(?:لِبَاس|لِسَان|لِقَا|لِوَا|بِلَا|بِرّ|بِشْر|بِئْر|بِنْت)/u;
        if (
          w.pos !== "V" &&
          hasObjectRa &&
          RE_BI_LI_PREP_WORD.test(arExact) &&
          !RE_ROOT_BI_LI_NOUN.test(arExact)
        ) {
          errors.push(`${w.id} (${w.ar}): word with بِـ/لِـ/بِمَا preposition cannot have object marker 'را' in '${gloss}'`);
        }
        const prevArNfc = (wordsArr[idx - 1]?.ar || "").normalize("NFC");
        if (
          w.pos === "N" &&
          hasObjectRa &&
          ["ان", "وان", "فان", "لان"].includes(prevNorm) &&
          /^(?:و[\u064e]|ف[\u064e]|ل[\u0650]|ب[\u0650])?[إأ][\u0650\u064e]ن(?:\u064e\u0651|\u0651\u064e)/.test(prevArNfc)
        ) {
          errors.push(`${w.id} (${w.ar}): ism إِنَّ/أَنَّ after '${wordsArr[idx - 1].ar}' cannot have object marker 'را' in '${gloss}'`);
        }
        // نفی همیشگی (هرگز/هیچ‌گاه/هیچ‌وقت/...) برای نفی عادی ممنوع است؛
        // هیچ‌گاه با نیم‌فاصله یا فاصله یا چسبیده هم همان گریز است.
        const RE_PERPETUAL_NEG =
          /(?:هرگز|هیچ[\s\u200C\u200D]?(?:گاه|وقت|زمان|هنگام|روزی|دم))/;
        if (
          ["ما", "وما", "فما", "لم", "ولم", "فلم", "لا", "ولا", "فلا", "ان", "وان", "فان", "لما", "ولما", "فلما"].includes(arNorm) &&
          RE_PERPETUAL_NEG.test(gloss)
        ) {
          errors.push(`${w.id} (${w.ar}): ordinary negation cannot use perpetual 'هرگز/هیچ‌گاه' in '${gloss}' (reserve for لَنْ/أَبَدًا/كَلَّا)`);
        }
        if ((arNorm === "لو" || arNorm === "ولو" || arNorm === "فلو") && hasAny(gloss, ["ای کاش", "کاش"])) {
          errors.push(`${w.id} (${w.ar}): لَوْ/وَلَوْ/فَلَوْ cannot have wish gloss '${gloss}' (use 'اگر')`);
        }
        if (arExact.includes("إِذَا") && hasAny(gloss + " " + meaningFa, ["در آن صورت", "إذن"])) {
          errors.push(`${w.id} (${w.ar}): إِذَا cannot have إِذًا gloss/meaning '${gloss}'`);
        }
        if ((arExact.includes("إِذًا") || arExact.includes("إِذًۭا")) && hasAny(gloss, ["هنگامی که", "وقتی که"])) {
          errors.push(`${w.id} (${w.ar}): إِذًا cannot have temporal إِذَا gloss '${gloss}'`);
        }
        if (l.hard && !tipFa) {
          errors.push(`${w.id} (${w.ar}): hard word must include contextual tipFa`);
        }
      }

      // لَمَّا با فعل ماضی (ظرف زمان)
      if (RE_LAMMA.test(arExact) && ["جاء", "جاءت", "جاءهم", "نجیهم"].includes(nextWordNorm)) {
        if (hasAny(gloss, ["به آنچه", "آنچه", "از آنچه"])) {
          errors.push(`${w.id} (${w.ar}): لَمَّا before past verb means هنگامی که/چون, got '${gloss}'`);
        }
      }

      // لا نافیه vs لای نهی
      if (arNorm === "لا" && (meaningN.includes("نهی") || normFa(tipFa).includes("نهی"))) {
        if (!hasAny(clauseFa, ["مکن", "نکن", "مترس", "مباش", "نباش", "نباشید", "نروید", "نشوید", "مشوید", "مکنید", "نکنید", "مترسید", "نجویید", "مخور", "نباید", "برمدار", "پیروی مکن", "مجادله نکنید", "میاور", "مرو", "برمتاب"])) {
          errors.push(`${w.id} (${w.ar}): labeled as لای نهی but clause '${clauseFa}' is not prohibitive`);
        }
      }

      // مَا موصوله در برابر مَا نافیه (بر اساس نقش نحوی QUL به‌ازای هر رخداد + بررسی مرز واژه‌ای بافت)
      if (arNorm === "ما") {
        const isNegativeGloss =
          NEGATIVE_MA_GLOSSES.has(glossN) ||
          glossN.startsWith("نه ") ||
          meaningN.includes("حرف نفی");
        const isRelativeGloss = hasAny(gloss, ["آنچه", "آن چه", "هر چه", "چیزی که"]);

        if (w.pos === "N" && isNegativeGloss) {
          errors.push(
            `${w.id} (${w.ar}): nominal/relative مَا (QUL pos=N) cannot have negative gloss '${gloss}'`,
          );
        } else if (w.pos === "P" && isRelativeGloss) {
          errors.push(
            `${w.id} (${w.ar}): particle/negative مَا (QUL pos=P) cannot have relative gloss '${gloss}'`,
          );
        } else {
          const clauseHasRelative = hasAny(clauseFa, ["آنچه", "آن چه", "هر چه", "چیزی که", "چیزهایی که"]);
          const clauseHasNegative = hasNegativeWord(clauseNorm);
          if (clauseHasRelative && !clauseHasNegative && isNegativeGloss) {
            errors.push(`${w.id} (${w.ar}): relative مَا in '${clauseFa}' cannot have negative gloss '${gloss}'`);
          }
          if (clauseHasNegative && !clauseHasRelative && isRelativeGloss) {
            errors.push(`${w.id} (${w.ar}): negative مَا in '${clauseFa}' cannot have relative gloss '${gloss}'`);
          }
        }
      }

      // الناس در حالت فاعلی یا مجرور
      if (arNorm === "الناس" && (arExact.endsWith("سُ") || arExact.endsWith("سِ"))) {
        if (gloss.replace(/[\u200C\u200D]/g, " ").replace(/\s+/g, " ").trim() === "مردم را") {
          errors.push(`${w.id} (${w.ar}): nominative/genitive الناس cannot have object marker 'را' in '${gloss}'`);
        }
      }

      // ۵. یکتایی gloss (و پایش هم‌پوشانی base بدون پرانتز) در هر واحد
      if (glossN) {
        const uk = `${iv.unitId}||${glossN}`;
        let set = unitGlossMap.get(uk);
        if (!set) {
          set = new Set();
          unitGlossMap.set(uk, set);
        }
        set.add(arNorm);

        const baseN = normFaBase(gloss);
        if (baseN) {
          const bk = `${iv.unitId}||${baseN}`;
          let bset = unitBaseGlossMap.get(bk);
          if (!bset) {
            bset = new Set();
            unitBaseGlossMap.set(bk, bset);
          }
          bset.add(arNorm);
        }
      }
    }
  }

  // هم‌معنایی واقعی برخی حروف (مانند «مِن» و «عَن» که هر دو صادقانه «از» معنا می‌شوند)
  // نباید با چرخش مصنوعی معنا پنهان شود؛ تولیدکنندهٔ سؤال رقیب هم‌base را حذف می‌کند.
  const isAllowedSharedGloss = (glossKey, arSet) => {
    const words = [...arSet];
    if (glossKey === "از" && words.every((w) => w === "من" || w === "عن")) return true;
    if (
      (glossKey === "نه" || glossKey === "نه نفی" || glossKey === "نه حصر" || glossKey === "نیست" || glossKey === "نیست نفی") &&
      words.every((w) => w === "ما" || w === "لا" || w === "ان" || w === "لم")
    ) {
      return true;
    }
    if (
      (glossKey === "و نه" || glossKey === "و نه نفی") &&
      words.every((w) => w === "وما" || w === "ولا" || w === "ولم" || w === "وان")
    ) {
      return true;
    }
    if (glossKey === "اگر" && words.every((w) => w === "ان" || w === "لو")) return true;
    if (glossKey === "یا" && words.every((w) => w === "ام" || w === "او")) return true;
    if (glossKey === "مگر" && words.every((w) => w === "الا" || w === "لما")) return true;
    return false;
  };

  if (surah >= 30) {
    for (const [arNorm, items] of posByArNorm.entries()) {
      const byGloss = new Map();
      for (const it of items) {
        let pSet = byGloss.get(it.glossN);
        if (!pSet) {
          pSet = new Set();
          byGloss.set(it.glossN, pSet);
        }
        pSet.add(it.pos);
      }
      for (const [gN, pSet] of byGloss.entries()) {
        if (pSet.size > 1) {
          const sampleIds = items.filter((x) => x.glossN === gN).slice(0, 4).map((x) => `${x.id}(${x.pos})`).join(", ");
          errors.push(
            `POS-divergence homograph '${arNorm}' shares gloss '${gN}' across distinct QUL POS [${[...pSet].join(", ")}]: ${sampleIds}`,
          );
        }
      }
    }
  }

  for (const [uk, arSet] of unitGlossMap.entries()) {
    if (arSet.size > 1) {
      const [unitId, glossN] = uk.split("||");
      if (isAllowedSharedGloss(glossN, arSet)) continue;
      errors.push(
        `Ambiguous WORD_FA_TO_AR gloss '${glossN}' in unit ${unitId} shared by distinct words: ${[...arSet].join(", ")}`,
      );
    }
  }
  for (const [bk, arSet] of unitBaseGlossMap.entries()) {
    if (arSet.size > 1) {
      const [unitId, baseN] = bk.split("||");
      if (isAllowedSharedGloss(baseN, arSet)) continue;
      const msg = `Base-gloss overlap '${baseN}' in unit ${unitId} shared by: ${[...arSet].join(", ")}`;
      if (options.strictBaseGloss) errors.push(msg);
      else warnings.push(msg);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      verses: (golden?.verses ?? []).length,
      lexicon: (golden?.lexicon ?? []).length,
      hardCount,
      sameGlossMeaningCount,
    },
  };
}

export async function validateGolden(surah = 29) {
  const slug = surah === 28 ? "qasas" : `s${String(surah).padStart(3, "0")}`;
  const goldenPath = path.join(ROOT_DIR, "content-golden", `surah-${surah}.golden.json`);
  const inputPath = path.join(ROOT_DIR, "content-golden", "work", `${slug}.golden-input.json`);

  const golden = JSON.parse(await fs.readFile(goldenPath, "utf8"));
  let input;
  try {
    input = JSON.parse(await fs.readFile(inputPath, "utf8"));
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
    const packPath = path.join(ROOT_DIR, "release", "packs", `surah-${surah}.pack.json.gz`);
    const pack = JSON.parse(gunzipSync(await fs.readFile(packPath)).toString("utf8"));
    const unitByVerse = new Map();
    for (const u of pack.base?.unitsPlan ?? []) {
      for (let vn = u.verseFrom; vn <= u.verseTo; vn++) unitByVerse.set(vn, u.id);
    }
    const morphWords = pack.morphology ?? {};
    input = {
      verses: (pack.base?.verses ?? []).map((bv) => ({
        n: bv.n,
        unitId: unitByVerse.get(bv.n) || pack.base?.unitsPlan?.[0]?.id || "",
        arText: bv.arText,
        words: (bv.words ?? []).map((w) => ({
          id: w.id,
          i: w.i,
          ar: w.ar,
          pos: morphWords[w.id]?.pos || "",
          rootAr: morphWords[w.id]?.rootAr || "-",
        })),
      })),
    };
    console.log(`ℹ️ Using ${path.relative(ROOT_DIR, packPath)} as validation input (work file absent).`);
  }

  const res = await validateGoldenData(golden, input, { surah });
  if (!res.ok) {
    console.error(`❌ Golden semantic validation failed with ${res.errors.length} error(s):`);
    for (const e of res.errors.slice(0, 40)) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(
    `✅ Golden data for Surah ${surah} passed semantic & structural gate! (${res.stats.verses} verses, ${res.stats.lexicon} words, ${res.stats.hardCount} hard, 0 errors)`,
  );
  return res.stats;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { surah } = parseCliArgs(process.argv.slice(2));
  validateGolden(surah).catch((err) => {
    console.error("❌ validate-golden failed:", err);
    process.exit(1);
  });
}
