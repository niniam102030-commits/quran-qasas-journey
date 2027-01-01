// scripts/prepare-golden-input.mjs
// گردآوری ۵ ترجمهٔ معتبر فارسی از Tanzil + مورفولوژی QUL + کشِ صرفاً glossِ واژگان غیرهم‌نگاره برای تولید سریع دادهٔ طلایی
// اجرا: node scripts/prepare-golden-input.mjs --surah=29
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { fetchBaseDataForSurah } from "./fetch-base-data.mjs";
import { syncQulForSurah } from "./sync-qul-data.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const TANZIL_SOURCES = [
  { key: "fooladvand", url: "https://tanzil.net/trans/fa.fooladvand" },
  { key: "makarem", url: "https://tanzil.net/trans/fa.makarem" },
  { key: "ayati", url: "https://tanzil.net/trans/fa.ayati" },
  { key: "khorramshahi", url: "https://tanzil.net/trans/fa.khorramshahi" },
  { key: "ansarian", url: "https://tanzil.net/trans/fa.ansarian" },
];

// حروف و هم‌نگاره‌های چندمعنای سخت‌گیرانه که هرگز نباید fallback بی‌اعراب در wordLexicon یا کش بین‌سوره‌ای داشته باشند
export const STRICT_EXACT_HOMOGRAPHS = new Set([
  "ما", "وما", "فما", "بما", "مما", "لما", "ولما", "فلما",
  "من", "ومن", "فمن",
  "ان", "وان", "لئن", "انا", "وانا",
  "ام", "لا", "ولا", "فلا", "لو", "ولو",
  "الم", "کان", "عن", "خلق", "تعملون", "الی", "علیه",
  "الا", "اذا", "واذا", "فاذا", "انی", "انه", "الاخرین", "بعد", "الخلق", "کتب",
]);

// واژگان پرتکرار وابسته‌به‌بافت سوره که از کش بین‌سوره‌ای مستثنا می‌شوند
export const SURAH_CONTEXT_NON_CACHEABLE = new Set([
  "عما", "ممن", "بمن", "لمن",
  "فان", "ولئن", "انما", "وانما", "فانما", "انهم", "انکم",
  "او", "لولا", "ولولا",
  "اذ", "اذا", "فاذا", "کل", "بکل", "شیء",
  "هو", "وهو", "هی", "لهی", "هم", "لهم", "بهم", "فیهم", "علیهم", "عنهم", "منهم", "فمنهم", "ومنهم",
  "الله", "بالله", "والله", "لله", "الناس", "للناس", "والی", "علی", "وعلی", "فی", "به", "له", "لک", "لکم",
  "الیم", "ولی", "ءامنا", "جاء", "جاءه", "جاءهم", "جاءت", "کانوا", "وکانوا", "کانت", "کنا", "کنت", "کنتم",
  "الیه", "والیه", "الیک", "الیکم", "الینا", "هذا", "هذه", "ذلک", "ذلکم", "تلک", "وتلک", "اولئک", "واولئک", "هؤلاء",
]);

// هم‌نگاره‌ها و حروف پرکاربردی که هرگز نباید از کش بین‌سوره‌ای مقدار بگیرند
export const NON_CACHEABLE_HOMOGRAPHS = new Set([
  ...STRICT_EXACT_HOMOGRAPHS,
  ...SURAH_CONTEXT_NON_CACHEABLE,
]);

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

/** نرمال‌سازیِ حافظ اعراب و یکدست‌سازی ترتیب نشانه‌های ترکیبی (NFC) */
export function normalizeArExact(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[\u06D6-\u06ED\u06DE\s]+/g, "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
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

async function fetchTanzilTranslation(url, surah) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const text = await res.text();
  const map = new Map();
  const surahStr = String(surah);
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split("|");
    if (parts.length < 3) continue;
    if (parts[0] === surahStr) {
      map.set(Number(parts[1]), parts.slice(2).join("|").trim());
    }
  }
  return map;
}

async function fetchAllPersianTranslations(surah) {
  const results = await Promise.allSettled(
    TANZIL_SOURCES.map(async (src) => {
      const map = await fetchTanzilTranslation(src.url, surah);
      return { key: src.key, map };
    }),
  );
  const out = {};
  let okCount = 0;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const key = TANZIL_SOURCES[i].key;
    if (r.status === "fulfilled" && r.value.map.size > 0) {
      out[key] = r.value.map;
      okCount++;
    } else {
      console.warn(`⚠️ Translation source '${key}' unavailable or empty.`);
    }
  }
  if (okCount < 3) {
    throw new Error(`Fewer than 3 Tanzil translations succeeded (got ${okCount}).`);
  }
  console.log(`✅ Loaded ${okCount}/${TANZIL_SOURCES.length} Persian translations from Tanzil.`);
  return out;
}

function recordGlossCandidate(bucket, key, gloss) {
  const g = String(gloss ?? "").trim();
  if (!key || !g) return;
  let list = bucket.get(key);
  if (!list) {
    list = [];
    bucket.set(key, list);
  }
  list.push(g);
}

function pickBestGloss(candidates) {
  if (!candidates || candidates.length === 0) return null;
  const counts = new Map();
  for (const g of candidates) {
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  let bestGloss = null;
  let bestCount = 0;
  for (const [g, count] of counts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestGloss = g;
    }
  }
  return bestGloss ? { gloss: bestGloss } : null;
}

/**
 * ساخت کشِ صرفاً gloss (بدون انتقال tipFa / trapFa / meaningFa / hard بین سوره‌ها)
 * و فقط روی شکل اعراب‌دارِ غیرهم‌نگاره و غیرحرف (pos !== "P").
 */
async function buildGlobalLexiconCache(targetSurah) {
  const byExact = new Map();

  if (targetSurah !== 28) {
    try {
      const base28 = JSON.parse(
        await fs.readFile(path.join(ROOT_DIR, "public", "content", "base", "qasas.base.json"), "utf8"),
      );
      const morph28Raw = JSON.parse(
        await fs.readFile(path.join(ROOT_DIR, "public", "content", "base", "qasas.morphology.json"), "utf8"),
      );
      const morph28 = morph28Raw.words ?? {};
      const wordTextById = new Map();
      for (const v of base28) {
        for (const w of v.words ?? []) {
          wordTextById.set(w.id, w.ar);
        }
      }

      const mergedDir = path.join(ROOT_DIR, "public", "content", "merged");
      const files = (await fs.readdir(mergedDir)).filter((f) => f.endsWith(".partA.json")).sort();
      for (const f of files) {
        const part = JSON.parse(await fs.readFile(path.join(mergedDir, f), "utf8"));
        for (const l of part.lexicon ?? []) {
          const ar = wordTextById.get(l.wordId);
          if (!ar) continue;
          const arNorm = normalizeArWord(ar);
          const arExact = normalizeArExact(ar);
          const m = morph28[l.wordId];
          if (m?.pos === "P" || NON_CACHEABLE_HOMOGRAPHS.has(arNorm)) continue;
          recordGlossCandidate(byExact, arExact, l.gloss);
        }
      }
    } catch (err) {
      console.warn("⚠️ Could not read Surah 28 lexicon for cache:", err.message);
    }
  }

  const goldenDir = path.join(ROOT_DIR, "content-golden");
  try {
    const entries = await fs.readdir(goldenDir);
    for (const f of entries) {
      const m = /^surah-(\d+)\.golden\.json$/.exec(f);
      if (!m || Number(m[1]) === targetSurah) continue;
      const g = JSON.parse(await fs.readFile(path.join(goldenDir, f), "utf8"));
      for (const l of g.lexicon ?? []) {
        if (!l.ar) continue;
        const arNorm = l.arNorm || normalizeArWord(l.ar);
        const arExact = normalizeArExact(l.ar);
        if (NON_CACHEABLE_HOMOGRAPHS.has(arNorm)) continue;
        recordGlossCandidate(byExact, arExact, l.gloss);
      }
    }
  } catch {
    // content-golden may not exist yet
  }

  const exactGlossMap = {};
  for (const [k, list] of byExact.entries()) {
    const best = pickBestGloss(list);
    if (best) exactGlossMap[k] = best;
  }

  return { exactGlossMap };
}

async function loadBaseAndQul(surah, workDir) {
  const gzPackPath = path.join(ROOT_DIR, "release", "packs", `surah-${surah}.pack.json.gz`);
  try {
    const gz = await fs.readFile(gzPackPath);
    const pack = JSON.parse(gunzipSync(gz).toString("utf8"));
    if (pack?.surah === surah && Array.isArray(pack?.base?.verses) && pack.base.verses.length > 0) {
      console.log(`📦 Reusing existing pack base & QUL data from ${gzPackPath}`);
      return {
        surah,
        slug: pack.slug || `s${String(surah).padStart(3, "0")}`,
        nameAr: pack.nameAr,
        nameFa: pack.nameFa,
        versesCount: pack.verses,
        baseVerses: pack.base.verses,
        unitsPlan: pack.base.unitsPlan,
        morphWords: pack.morphology ?? {},
      };
    }
  } catch {
    // fall back to live fetch
  }

  const [baseData, qulData] = await Promise.all([
    fetchBaseDataForSurah({ surah, outDir: workDir }),
    syncQulForSurah({ surah, outDir: workDir }),
  ]);
  return {
    surah,
    slug: baseData.slug,
    nameAr: baseData.nameAr,
    nameFa: baseData.nameFa,
    versesCount: baseData.verses,
    baseVerses: baseData.baseVerses,
    unitsPlan: baseData.unitsPlan,
    morphWords: qulData.morphology?.words ?? {},
  };
}

export async function prepareGoldenInput(surah = 29) {
  const slug = surah === 28 ? "qasas" : `s${String(surah).padStart(3, "0")}`;
  const workRoot = path.join(ROOT_DIR, "content-golden", "work");
  const surahWork = path.join(workRoot, slug);
  await fs.mkdir(surahWork, { recursive: true });

  const [surahData, translations, cache] = await Promise.all([
    loadBaseAndQul(surah, surahWork),
    fetchAllPersianTranslations(surah),
    buildGlobalLexiconCache(surah),
  ]);

  const unitByVerse = new Map();
  for (const u of surahData.unitsPlan) {
    for (let v = u.verseFrom; v <= u.verseTo; v++) {
      unitByVerse.set(v, u.id);
    }
  }

  let totalWords = 0;
  let cacheHintWords = 0;
  const uniqueNormSet = new Set();
  const newWordsMap = new Map();

  const verses = surahData.baseVerses.map((v) => {
    const unitId = unitByVerse.get(v.n) || surahData.unitsPlan[0]?.id || "";
    const words = (v.words ?? []).map((w) => {
      totalWords++;
      const arNorm = normalizeArWord(w.ar);
      const arExact = normalizeArExact(w.ar);
      uniqueNormSet.add(arNorm);
      const m = surahData.morphWords[w.id] ?? {};
      const isHomographOrParticle = m.pos === "P" || NON_CACHEABLE_HOMOGRAPHS.has(arNorm);
      const cachedHint = isHomographOrParticle ? undefined : cache.exactGlossMap[arExact];
      if (cachedHint) {
        cacheHintWords++;
      } else {
        const key = isHomographOrParticle ? `${w.id}` : arNorm;
        let nw = newWordsMap.get(key);
        if (!nw) {
          nw = {
            key,
            arNorm,
            arExact,
            arSample: w.ar,
            rootAr: m.rootAr || "-",
            lemmaAr: m.lemmaAr || "",
            pos: m.pos || "",
            posFa: m.posFa || "",
            isHomographOrParticle,
            count: 0,
            verses: [],
          };
          newWordsMap.set(key, nw);
        }
        nw.count++;
        if (!nw.verses.includes(v.n)) nw.verses.push(v.n);
      }
      return {
        id: w.id,
        i: w.i,
        ar: w.ar,
        arNorm,
        arExact,
        rootAr: m.rootAr || "-",
        lemmaAr: m.lemmaAr || "",
        pos: m.pos || "",
        posFa: m.posFa || "",
        ...(cachedHint ? { glossHint: cachedHint.gloss } : {}),
      };
    });

    const tr = {};
    for (const src of TANZIL_SOURCES) {
      if (translations[src.key]?.has(v.n)) {
        tr[src.key] = translations[src.key].get(v.n);
      }
    }

    return {
      n: v.n,
      unitId,
      arText: v.arText,
      words,
      translations: tr,
    };
  });

  const newWords = [...newWordsMap.values()];
  const stats = {
    totalWords,
    uniqueNormalizedWords: uniqueNormSet.size,
    cacheHintWords,
    cacheHintPercent: totalWords > 0 ? Number(((cacheHintWords / totalWords) * 100).toFixed(1)) : 0,
    wordsRequiringSurahCuration: newWords.length,
  };

  const payload = {
    surah,
    slug,
    nameAr: surahData.nameAr,
    nameFa: surahData.nameFa,
    versesCount: surahData.versesCount,
    unitsPlan: surahData.unitsPlan,
    stats,
    verses,
    newWords,
  };

  const inputPath = path.join(workRoot, `${slug}.golden-input.json`);
  const cachePath = path.join(workRoot, "global-lexicon-cache.json");
  await Promise.all([
    fs.writeFile(inputPath, JSON.stringify(payload, null, 2), "utf8"),
    fs.writeFile(cachePath, JSON.stringify(cache, null, 2), "utf8"),
  ]);

  console.log(`🎉 Prepared Golden Input: ${inputPath}`);
  console.log(`📊 Stats:`, stats);
  return { inputPath, cachePath, stats };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { surah } = parseCliArgs(process.argv.slice(2));
  prepareGoldenInput(surah).catch((err) => {
    console.error("❌ prepare-golden-input failed:", err);
    process.exit(1);
  });
}
