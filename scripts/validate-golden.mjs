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

const reExact = (pattern) => new RegExp(pattern.normalize("NFC"));
const RE_MAN = reExact("^(?:وَ|فَ)?مَ(?:ّ)?نْ?$");
const RE_MIN = reExact("^(?:وَ|فَ)?مِ(?:ّ)?ن");
const RE_INNA = reExact("^(?:وَ|فَ)?إِنَّ$");
const RE_IN_COND = reExact("^(?:وَ)?إِنْ?$");
const RE_AN = reExact("^(?:أَن|أَنْ)$");
const RE_ANA = reExact("^أَنَا");
const RE_ANNA_PL = reExact("^(?:أَنَّا|أَنَّآ|وَأَنَّا)");
const RE_AAMANNA = reExact("^(?:ءَامَنَّا|آمَنَّا)");
const RE_LAMMA = reExact("^(?:وَلَمَّا|فَلَمَّا|لَمَّا)ٓ?$");
const RE_CONTEXT_AR_REF =
  /(?:در|در\s+ترکیب|در\s+کنار|در\s+عبارت|در\s+آیه|بر\s+سر|همراه|پیش\s+از|پس\s+از|مضاف[\u200C ]?الیه\s+برای|برای)\s+«([^»]+)»/g;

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

  let hardCount = 0;
  let sameGlossMeaningCount = 0;

  for (const iv of input?.verses ?? []) {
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

      if (glossN && glossN === meaningN) sameGlossMeaningCount++;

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
      for (const refMatch of metaCombined.matchAll(RE_CONTEXT_AR_REF)) {
        const q = String(refMatch[1] ?? "").trim();
        if (!q || /[پچژگ]/.test(q) || !/[\u0621-\u064A]/.test(q)) continue;
        const tokens = normAr(q).split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || tokens.every((t) => t.length <= 1)) continue;
        for (const tok of tokens) {
          if (tok.length >= 2 && !verseArNormText.includes(tok)) {
            errors.push(
              `${w.id}: contextual reference «${q}» in tip/trap/meaning mentions word '${tok}' absent from verse ${iv.n}`,
            );
            break;
          }
        }
      }

      // ۴. فهرست سفید هم‌نگاره‌ها و حروف با اعراب دقیق (NFC-normalized)
      const arExact = normArExact(w.ar);
      const arNorm = w.arNorm || normAr(w.ar);
      const coveringChunk = chunks.find((c) => w.i >= c.from && w.i <= c.to);
      const clauseFa = coveringChunk?.fa || gv.fa || "";
      const nextWordNorm = wordsArr[idx + 1] ? normAr(wordsArr[idx + 1].ar) : "";

      // مَن / مَّنْ (فتحه روی میم) vs مِن (کسره روی میم)
      if (RE_MAN.test(arExact)) {
        if (["از", "و از", "از میان", "از آن"].includes(glossN)) {
          errors.push(`${w.id} (${w.ar}): مَن with fatha cannot have gloss '${gloss}'`);
        }
        if (!hasAny(gloss, ["کس", "هر کس", "چه کس", "آن که", "آنکه", "آن کس", "کسی"])) {
          errors.push(`${w.id} (${w.ar}): مَن requires person gloss, got '${gloss}'`);
        }
      }
      if (RE_MIN.test(arExact) && ["من", "ممن", "ومن", "فمن"].includes(arNorm)) {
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

      // لَوْ در لَوْ كَانُوا يَعْلَمُونَ
      if (arNorm === "لو" && nextWordNorm === "کانوا") {
        if (glossN === "ای کاش" && trapFa && normFa(trapFa) === "اگر") {
          errors.push(`${w.id} (${w.ar}): لَوْ in لَوْ كَانُوا يَعْلَمُونَ should not trap 'اگر' as wrong`);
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
        if (!hasAny(clauseFa, ["مکن", "نکن", "مترس", "مباش", "مخور", "نباید", "برمدار", "پیروی مکن", "مجادله نکنید"])) {
          errors.push(`${w.id} (${w.ar}): labeled as لای نهی but clause '${clauseFa}' is not prohibitive`);
        }
      }

      // مَا موصوله در برابر مَا نافیه
      if (arNorm === "ما") {
        const clauseHasRelative = hasAny(clauseFa, ["آنچه", "آن چه", "هر چه", "چیزی که", "چیزهایی که"]);
        const clauseHasNegative = hasAny(clauseFa, ["نیست", "نبود", "نمی", "هیچ", "نه ", "ندار", "نجست", "نگردید"]);
        if (clauseHasRelative && !clauseHasNegative && ["نه", "نیست", "و نه"].includes(glossN)) {
          errors.push(`${w.id} (${w.ar}): relative مَا in '${clauseFa}' cannot have negative gloss '${gloss}'`);
        }
        if (clauseHasNegative && !clauseHasRelative && hasAny(gloss, ["آنچه", "آن چه"])) {
          errors.push(`${w.id} (${w.ar}): negative مَا in '${clauseFa}' cannot have relative gloss '${gloss}'`);
        }
      }

      // الناس در حالت فاعلی یا مجرور
      if (arNorm === "الناس" && (arExact.endsWith("سُ") || arExact.endsWith("سِ"))) {
        if (glossN === "مردم را") {
          errors.push(`${w.id} (${w.ar}): nominative/genitive الناس cannot have object marker 'را' in '${gloss}'`);
        }
      }

      // ۵. یکتایی gloss در هر واحد برای جلوگیری از ابهام WORD_FA_TO_AR
      if (glossN) {
        const uk = `${iv.unitId}||${glossN}`;
        let set = unitGlossMap.get(uk);
        if (!set) {
          set = new Set();
          unitGlossMap.set(uk, set);
        }
        set.add(arNorm);
      }
    }
  }

  for (const [uk, arSet] of unitGlossMap.entries()) {
    if (arSet.size > 1) {
      const [unitId, glossN] = uk.split("||");
      errors.push(
        `Ambiguous WORD_FA_TO_AR gloss '${glossN}' in unit ${unitId} shared by distinct words: ${[...arSet].join(", ")}`,
      );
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
