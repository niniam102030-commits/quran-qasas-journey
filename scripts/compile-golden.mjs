// scripts/compile-golden.mjs
// تجمیع و بسط دسته‌های پالایش‌شدهٔ سوره به فایل استاندارد qasas.golden.v1
// قانون قطعی: هیچ tipFa / trapFa / meaningFa / hard از سورهٔ دیگر به ارث نمی‌رسد.
// اجرا: node scripts/compile-golden.mjs --surah=29
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STRICT_EXACT_HOMOGRAPHS } from "./prepare-golden-input.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const PLACEHOLDER_TRAPS = new Set(["-", "ندارد", "ندارد.", "هیچ", "ندارند"]);
const INTERROGATIVE_PERSON_GLOSSES = new Set(["چه کسی", "چه کس", "کیست", "و چه کسی", "و کیست"]);

function normFaKey(text) {
  return String(text ?? "")
    .replace(/[\u200C\u200D]/g, "")
    .replace(/[ي]/g, "ی")
    .replace(/[ك]/g, "ک")
    .replace(/\s+/g, " ")
    .trim();
}

function parseCliArgs(argv) {
  let surah = 29;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--surah=")) surah = Number(a.slice("--surah=".length)) || 29;
    else if (a === "--surah" && argv[i + 1]) surah = Number(argv[++i]) || 29;
  }
  return { surah };
}

export function normalizeArWord(text) {
  return String(text ?? "")
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .trim();
}

export function normalizeArExact(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[\u06D6-\u06ED\u06DE\s]+/g, "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .trim();
}

function cleanOptionalText(val) {
  const s = String(val ?? "").trim();
  if (!s || PLACEHOLDER_TRAPS.has(s)) return undefined;
  return s;
}

const LEGACY_SURAH29_HOMOGRAPHS = new Set(["الم", "کان", "عن", "خلق", "تعملون", "الی", "علیه", "ولو"]);
const LEGACY_PRE38_HOMOGRAPHS = new Set([
  "الا", "اذا", "واذا", "فاذا", "انی", "انه", "الاخرین", "بعد", "الخلق", "کتب",
]);

function isStrictHomographForSurah(normW, surah) {
  if (!STRICT_EXACT_HOMOGRAPHS.has(normW)) return false;
  if (surah <= 29 && LEGACY_SURAH29_HOMOGRAPHS.has(normW)) return false;
  if (surah <= 37 && LEGACY_PRE38_HOMOGRAPHS.has(normW)) return false;
  return true;
}

export async function compileGoldenFromObjects(input, sourceObjects, options = {}) {
  const surah = Number(options.surah ?? input?.surah ?? 29);
  const slug = options.slug ?? (surah === 28 ? "qasas" : `s${String(surah).padStart(3, "0")}`);
  const writeFile = options.writeFile !== false;

  const curatedVerses = new Map();
  const wordLexiconExact = {};
  const exactKeyRawMap = new Map();
  const wordLexicon = {};
  const wordOverrides = {};

  for (const { fileName: f, data: raw } of sourceObjects) {
    for (const v of raw.verses ?? []) {
      curatedVerses.set(Number(v.n), v);
    }
    if (raw.wordLexiconExact && typeof raw.wordLexiconExact === "object") {
      for (const [k, val] of Object.entries(raw.wordLexiconExact)) {
        const normKey = normalizeArExact(k);
        if (exactKeyRawMap.has(normKey)) {
          throw new Error(
            `Duplicate normalized wordLexiconExact key '${normKey}' (from '${exactKeyRawMap.get(normKey)}' and '${k}' in ${f})`,
          );
        }
        exactKeyRawMap.set(normKey, k);
        wordLexiconExact[normKey] = val;
      }
    }
    if (raw.wordLexicon && typeof raw.wordLexicon === "object") {
      for (const [k, val] of Object.entries(raw.wordLexicon)) {
        const normW = normalizeArWord(k);
        if (isStrictHomographForSurah(normW, surah)) {
          throw new Error(
            `Forbidden ambiguous fallback in wordLexicon for homograph '${k}' (normalized: '${normW}') in ${f}. Use wordLexiconExact or wordOverrides instead.`,
          );
        }
        wordLexicon[normW] = val;
      }
    }
    if (raw.wordOverrides && typeof raw.wordOverrides === "object") {
      Object.assign(wordOverrides, raw.wordOverrides);
    }
  }

  const goldenVerses = [];
  const goldenLexicon = [];
  const missingWords = [];
  const contextErrors = [];
  const matchedExactKeys = new Set();
  const matchedOverrideKeys = new Set();

  for (const iv of input.verses) {
    const cv = curatedVerses.get(iv.n);
    if (!cv) {
      throw new Error(`Missing curated verse ${iv.n} for Surah ${surah}`);
    }
    goldenVerses.push({
      n: iv.n,
      unitId: iv.unitId,
      fa: String(cv.fa ?? "").trim(),
      chunks: Array.isArray(cv.chunks) ? cv.chunks : [],
      ...(Array.isArray(cv.distractorsFa) && cv.distractorsFa.length > 0 ? { distractorsFa: cv.distractorsFa } : {}),
    });

    const wordsArr = iv.words ?? [];
    for (let idx = 0; idx < wordsArr.length; idx++) {
      const w = wordsArr[idx];
      const arExact = normalizeArExact(w.ar);
      const exactHit = Object.prototype.hasOwnProperty.call(wordLexiconExact, arExact);
      if (exactHit) matchedExactKeys.add(arExact);
      const overrideHit = Object.prototype.hasOwnProperty.call(wordOverrides, w.id);
      if (overrideHit) matchedOverrideKeys.add(w.id);

      const baseEntry = exactHit
        ? wordLexiconExact[arExact]
        : isStrictHomographForSurah(w.arNorm, surah)
        ? null
        : wordLexicon[w.arNorm] || null;
      const override = overrideHit ? wordOverrides[w.id] : null;
      const merged = baseEntry || override ? { ...(baseEntry ?? {}), ...(override ?? {}) } : null;

      if (!merged || !merged.gloss || !merged.meaningFa) {
        missingWords.push({ wordId: w.id, verse: iv.n, ar: w.ar, arNorm: w.arNorm });
        continue;
      }

      if ((w.arNorm === "من" || w.arNorm === "ومن") && !overrideHit && INTERROGATIVE_PERSON_GLOSSES.has(normFaKey(merged.gloss))) {
        const prevWordNorm = idx > 0 ? normalizeArWord(wordsArr[idx - 1].ar) : "";
        const verseFa = String(cv.fa ?? "");
        const hasInterrogativeCue =
          ["سالتهم", "یسئلونک", "سال", "تسئل"].includes(prevWordNorm) ||
          verseFa.includes("؟") ||
          verseFa.includes("چه کسی") ||
          verseFa.includes("کیست");
        if (!hasInterrogativeCue) {
          contextErrors.push(
            `Contextual wordOverride required for polysemous exact form '${w.ar}' at ${w.id} (verse ${iv.n}): exact gloss '${merged.gloss}' is interrogative in a non-interrogative verse`,
          );
        }
      }

      const hard = Boolean(merged.hard);
      const trapFa = cleanOptionalText(merged.trapFa);
      const tipFa = cleanOptionalText(merged.tipFa);
      const distractorsFa = Array.isArray(merged.distractorsFa)
        ? merged.distractorsFa.map((x) => cleanOptionalText(x)).filter(Boolean)
        : [];

      // حروف و کلمات بدون ریشه در QUL هرگز نباید ریشهٔ ساختگی داشته باشند
      const qulRoot = String(w.rootAr || "-").trim();
      const rootAr = qulRoot === "-" ? "-" : String(merged.rootAr && merged.rootAr !== "-" ? merged.rootAr : qulRoot);

      goldenLexicon.push({
        wordId: w.id,
        unitId: iv.unitId,
        ar: w.ar,
        arNorm: w.arNorm,
        gloss: String(merged.gloss).trim(),
        meaningFa: String(merged.meaningFa).trim(),
        hard,
        rootAr,
        ...(trapFa ? { trapFa } : {}),
        ...(tipFa ? { tipFa } : {}),
        ...(distractorsFa.length > 0 ? { distractorsFa } : {}),
      });
    }
  }

  if (missingWords.length > 0) {
    throw new Error(
      `Missing Surah-native lexicon entries for ${missingWords.length} words (first 5: ${JSON.stringify(missingWords.slice(0, 5))})`,
    );
  }
  if (contextErrors.length > 0) {
    throw new Error(contextErrors.join("\n"));
  }

  const exactTotal = Object.keys(wordLexiconExact).length;
  const overridesTotal = Object.keys(wordOverrides).length;
  const unusedExact = Object.keys(wordLexiconExact).filter((k) => !matchedExactKeys.has(k));
  const unusedOverrides = Object.keys(wordOverrides).filter((k) => !matchedOverrideKeys.has(k));
  if (writeFile) {
    console.log(
      `🎯 Exact keys matched: ${matchedExactKeys.size}/${exactTotal} | Overrides matched: ${matchedOverrideKeys.size}/${overridesTotal}`,
    );
  }
  if (unusedExact.length > 0 || unusedOverrides.length > 0) {
    throw new Error(
      `Unmatched lexicon keys detected (exact unused=${unusedExact.length}: ${unusedExact.join(", ")}; overrides unused=${unusedOverrides.length}: ${unusedOverrides.join(", ")})`,
    );
  }

  const outObj = {
    schema: "qasas.golden.v1",
    surah,
    slug,
    nameAr: input.nameAr,
    nameFa: input.nameFa,
    versesCount: input.versesCount,
    verses: goldenVerses,
    lexicon: goldenLexicon,
  };

  const outPath = path.join(ROOT_DIR, "content-golden", `surah-${surah}.golden.json`);
  if (writeFile) {
    await fs.writeFile(outPath, JSON.stringify(outObj, null, 2), "utf8");
    console.log(`🎉 Compiled Golden Data: ${outPath} (${goldenVerses.length} verses, ${goldenLexicon.length} lexicon entries)`);
  }
  return {
    outPath,
    versesCount: goldenVerses.length,
    lexiconCount: goldenLexicon.length,
    exactMatched: matchedExactKeys.size,
    exactTotal,
    overridesMatched: matchedOverrideKeys.size,
    overridesTotal,
    golden: outObj,
  };
}

export async function compileGolden(surah = 29, options = {}) {
  const slug = surah === 28 ? "qasas" : `s${String(surah).padStart(3, "0")}`;
  const workRoot = path.join(ROOT_DIR, "content-golden", "work");
  const sourcesDir = path.join(ROOT_DIR, "content-golden", "sources");

  const input = JSON.parse(await fs.readFile(path.join(workRoot, `${slug}.golden-input.json`), "utf8"));

  const sourceFiles = (await fs.readdir(sourcesDir))
    .filter(
      (f) =>
        f === `surah-${surah}.curated.json` ||
        new RegExp(`^surah-${surah}\\.(batch|lexicon|overrides).*\\.json$`).test(f),
    )
    .sort();

  if (sourceFiles.length === 0) {
    throw new Error(`No curated source files found in ${sourcesDir} for Surah ${surah}`);
  }

  const sourceObjects = await Promise.all(
    sourceFiles.map(async (fileName) => ({
      fileName,
      data: JSON.parse(await fs.readFile(path.join(sourcesDir, fileName), "utf8")),
    })),
  );

  return compileGoldenFromObjects(input, sourceObjects, {
    surah,
    slug,
    writeFile: options.writeFile !== false,
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { surah } = parseCliArgs(process.argv.slice(2));
  compileGolden(surah).catch((err) => {
    console.error("❌ compile-golden failed:", err);
    process.exit(1);
  });
}
