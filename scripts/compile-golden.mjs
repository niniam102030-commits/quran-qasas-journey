// scripts/compile-golden.mjs
// تجمیع و بسط دسته‌های پالایش‌شدهٔ سوره (sources/surah-<N>.batch*.json) + حافظهٔ واژگان مشترک به فایل استاندارد qasas.golden.v1
// اجرا: node scripts/compile-golden.mjs --surah=29
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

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

export async function compileGolden(surah = 29) {
  const slug = surah === 28 ? "qasas" : `s${String(surah).padStart(3, "0")}`;
  const workRoot = path.join(ROOT_DIR, "content-golden", "work");
  const sourcesDir = path.join(ROOT_DIR, "content-golden", "sources");

  const input = JSON.parse(await fs.readFile(path.join(workRoot, `${slug}.golden-input.json`), "utf8"));
  const cache = JSON.parse(await fs.readFile(path.join(workRoot, "global-lexicon-cache.json"), "utf8"));

  const sourceFiles = (await fs.readdir(sourcesDir))
    .filter((f) => f === `surah-${surah}.curated.json` || new RegExp(`^surah-${surah}\\.batch.*\\.json$`).test(f))
    .sort();

  if (sourceFiles.length === 0) {
    throw new Error(`No curated source files found in ${sourcesDir} for Surah ${surah}`);
  }

  const curatedVerses = new Map();
  const wordLexicon = {};
  const wordOverrides = {};

  for (const f of sourceFiles) {
    const raw = JSON.parse(await fs.readFile(path.join(sourcesDir, f), "utf8"));
    for (const v of raw.verses ?? []) {
      curatedVerses.set(Number(v.n), v);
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
      const lemmaKey = w.lemmaAr && w.pos ? `${normalizeArWord(w.lemmaAr)}|${w.pos}` : "";
      const baseEntry =
        wordLexicon[w.arNorm] ||
        cache.normMap?.[w.arNorm] ||
        (lemmaKey ? cache.lemmaPosMap?.[lemmaKey] : undefined) ||
        null;
      const override = wordOverrides[w.id] || null;
      const merged = baseEntry || override ? { ...(baseEntry ?? {}), ...(override ?? {}) } : null;
      if (!merged || !merged.gloss || !merged.meaningFa) {
        missingWords.push({ wordId: w.id, verse: iv.n, ar: w.ar, arNorm: w.arNorm });
        continue;
      }
      goldenLexicon.push({
        wordId: w.id,
        unitId: iv.unitId,
        ar: w.ar,
        arNorm: w.arNorm,
        gloss: String(merged.gloss).trim(),
        meaningFa: String(merged.meaningFa).trim(),
        hard: Boolean(merged.hard),
        rootAr: String(merged.rootAr && merged.rootAr !== "-" ? merged.rootAr : w.rootAr || "-"),
        ...(merged.trapFa ? { trapFa: String(merged.trapFa).trim() } : {}),
        ...(merged.tipFa ? { tipFa: String(merged.tipFa).trim() } : {}),
        ...(Array.isArray(merged.distractorsFa) && merged.distractorsFa.length > 0
          ? { distractorsFa: merged.distractorsFa.map((x) => String(x).trim()).filter(Boolean) }
          : {}),
      });
    }
  }

  if (missingWords.length > 0) {
    throw new Error(
      `Missing lexicon entries for ${missingWords.length} words (first 5: ${JSON.stringify(missingWords.slice(0, 5))})`,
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
