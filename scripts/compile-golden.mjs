// scripts/compile-golden.mjs
// تجمیع و بسط دسته‌های پالایش‌شدهٔ سوره به فایل استاندارد qasas.golden.v1
// قانون قطعی: هیچ tipFa / trapFa / meaningFa / hard از سورهٔ دیگر به ارث نمی‌رسد.
// اجرا: node scripts/compile-golden.mjs --surah=29
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const PLACEHOLDER_TRAPS = new Set(["-", "ندارد", "ندارد.", "هیچ", "ندارند"]);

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

export async function compileGolden(surah = 29) {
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

  const curatedVerses = new Map();
  const wordLexiconExact = {};
  const wordLexicon = {};
  const wordOverrides = {};

  for (const f of sourceFiles) {
    const raw = JSON.parse(await fs.readFile(path.join(sourcesDir, f), "utf8"));
    for (const v of raw.verses ?? []) {
      curatedVerses.set(Number(v.n), v);
    }
    if (raw.wordLexiconExact && typeof raw.wordLexiconExact === "object") {
      for (const [k, val] of Object.entries(raw.wordLexiconExact)) {
        wordLexiconExact[normalizeArExact(k)] = val;
      }
    }
    if (raw.wordLexicon && typeof raw.wordLexicon === "object") {
      for (const [k, val] of Object.entries(raw.wordLexicon)) {
        wordLexicon[normalizeArWord(k)] = val;
      }
    }
    if (raw.wordOverrides && typeof raw.wordOverrides === "object") {
      Object.assign(wordOverrides, raw.wordOverrides);
    }
  }

  const goldenVerses = [];
  const goldenLexicon = [];
  const missingWords = [];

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

    for (const w of iv.words) {
      const arExact = w.arExact || normalizeArExact(w.ar);
      const baseEntry = wordLexiconExact[arExact] || wordLexicon[w.arNorm] || null;
      const override = wordOverrides[w.id] || null;
      const merged = baseEntry || override ? { ...(baseEntry ?? {}), ...(override ?? {}) } : null;

      if (!merged || !merged.gloss || !merged.meaningFa) {
        missingWords.push({ wordId: w.id, verse: iv.n, ar: w.ar, arNorm: w.arNorm });
        continue;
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
  await fs.writeFile(outPath, JSON.stringify(outObj, null, 2), "utf8");
  console.log(`🎉 Compiled Golden Data: ${outPath} (${goldenVerses.length} verses, ${goldenLexicon.length} lexicon entries)`);
  return { outPath, versesCount: goldenVerses.length, lexiconCount: goldenLexicon.length };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { surah } = parseCliArgs(process.argv.slice(2));
  compileGolden(surah).catch((err) => {
    console.error("❌ compile-golden failed:", err);
    process.exit(1);
  });
}
