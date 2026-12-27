// scripts/prepare-golden-input.mjs
// گردآوری ۵ ترجمهٔ معتبر فارسی از Tanzil + حافظهٔ واژگان مشترک سوره‌ها + مورفولوژی QUL برای تولید سریع دادهٔ طلایی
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

function recordCandidate(bucket, key, entry) {
  if (!key || !entry.gloss || !entry.meaningFa) return;
  let list = bucket.get(key);
  if (!list) {
    list = [];
    bucket.set(key, list);
  }
  list.push(entry);
}

function pickBestEntry(candidates) {
  if (!candidates || candidates.length === 0) return null;
  const counts = new Map();
  for (const c of candidates) {
    const sig = `${c.gloss}||${c.meaningFa}`;
    const prev = counts.get(sig);
    if (prev) prev.count++;
    else counts.set(sig, { count: 1, entry: c });
  }
  let best = null;
  for (const item of counts.values()) {
    if (
      !best ||
      item.count > best.count ||
      (item.count === best.count && (item.entry.distractorsFa?.length ?? 0) > (best.entry.distractorsFa?.length ?? 0))
    ) {
      best = item;
    }
  }
  return best?.entry ?? null;
}

async function buildGlobalLexiconCache(targetSurah) {
  const byNorm = new Map();
  const byLemmaPos = new Map();

  // ۱. خواندن واژگان پالایش‌شدهٔ سوره قصص (۲۸)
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
        const qByWordId = new Map();
        for (const q of part.questions ?? []) {
          if (q.type === "WORD_AR_TO_FA" && q.stem?.wordId && Array.isArray(q.options)) {
            const distractors = q.options
              .filter((o) => o.id !== q.answer && typeof o.fa === "string" && o.fa.trim())
              .map((o) => o.fa.trim());
            if (distractors.length > 0) qByWordId.set(q.stem.wordId, distractors.slice(0, 2));
          }
        }
        for (const l of part.lexicon ?? []) {
          const ar = wordTextById.get(l.wordId);
          if (!ar) continue;
          const arNorm = normalizeArWord(ar);
          const m = morph28[l.wordId];
          const entry = {
            gloss: String(l.gloss ?? "").trim(),
            meaningFa: String(l.meaningFa ?? "").trim(),
            hard: Boolean(l.hard),
            rootAr: String(l.rootAr || m?.rootAr || "-"),
            ...(l.trapFa && l.trapFa !== "-" ? { trapFa: String(l.trapFa).trim() } : {}),
            ...(l.tipFa && l.tipFa !== "-" ? { tipFa: String(l.tipFa).trim() } : {}),
            ...(qByWordId.get(l.wordId) ? { distractorsFa: qByWordId.get(l.wordId) } : {}),
          };
          recordCandidate(byNorm, arNorm, entry);
          if (m?.lemmaAr && m?.pos) {
            recordCandidate(byLemmaPos, `${normalizeArWord(m.lemmaAr)}|${m.pos}`, entry);
          }
        }
      }
    } catch (err) {
      console.warn("⚠️ Could not read Surah 28 lexicon for cache:", err.message);
    }
  }

  // ۲. خواندن فایل‌های golden سایر سوره‌ها در content-golden/
  const goldenDir = path.join(ROOT_DIR, "content-golden");
  try {
    const entries = await fs.readdir(goldenDir);
    for (const f of entries) {
      const m = /^surah-(\d+)\.golden\.json$/.exec(f);
      if (!m || Number(m[1]) === targetSurah) continue;
      const g = JSON.parse(await fs.readFile(path.join(goldenDir, f), "utf8"));
      for (const l of g.lexicon ?? []) {
        if (!l.arNorm && !l.ar) continue;
        const arNorm = l.arNorm || normalizeArWord(l.ar);
        const entry = {
          gloss: String(l.gloss ?? "").trim(),
          meaningFa: String(l.meaningFa ?? "").trim(),
          hard: Boolean(l.hard),
          rootAr: String(l.rootAr || "-"),
          ...(l.trapFa ? { trapFa: l.trapFa } : {}),
          ...(l.tipFa ? { tipFa: l.tipFa } : {}),
          ...(Array.isArray(l.distractorsFa) ? { distractorsFa: l.distractorsFa } : {}),
        };
        recordCandidate(byNorm, arNorm, entry);
      }
    }
  } catch {
    // content-golden may not exist yet
  }

  const normMap = {};
  for (const [k, list] of byNorm.entries()) {
    const best = pickBestEntry(list);
    if (best) normMap[k] = best;
  }
  const lemmaPosMap = {};
  for (const [k, list] of byLemmaPos.entries()) {
    const best = pickBestEntry(list);
    if (best) lemmaPosMap[k] = best;
  }

  return { normMap, lemmaPosMap };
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
  let cacheHitWords = 0;
  const uniqueNormSet = new Set();
  const newWordsMap = new Map();

  const verses = surahData.baseVerses.map((v) => {
    const unitId = unitByVerse.get(v.n) || surahData.unitsPlan[0]?.id || "";
    const words = (v.words ?? []).map((w) => {
      totalWords++;
      const arNorm = normalizeArWord(w.ar);
      uniqueNormSet.add(arNorm);
      const m = surahData.morphWords[w.id] ?? {};
      const lemmaKey = m.lemmaAr && m.pos ? `${normalizeArWord(m.lemmaAr)}|${m.pos}` : "";
      const cachedLex = cache.normMap[arNorm] || (lemmaKey ? cache.lemmaPosMap[lemmaKey] : undefined);
      if (cachedLex) {
        cacheHitWords++;
      } else {
        let nw = newWordsMap.get(arNorm);
        if (!nw) {
          nw = {
            arNorm,
            arSample: w.ar,
            rootAr: m.rootAr || "-",
            lemmaAr: m.lemmaAr || "",
            pos: m.pos || "",
            posFa: m.posFa || "",
            count: 0,
            verses: [],
          };
          newWordsMap.set(arNorm, nw);
        }
        nw.count++;
        if (!nw.verses.includes(v.n)) nw.verses.push(v.n);
      }
      return {
        id: w.id,
        i: w.i,
        ar: w.ar,
        arNorm,
        rootAr: m.rootAr || "-",
        lemmaAr: m.lemmaAr || "",
        pos: m.pos || "",
        posFa: m.posFa || "",
        ...(cachedLex ? { cachedLex } : {}),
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
    cacheHitWords,
    cacheHitPercent: totalWords > 0 ? Number(((cacheHitWords / totalWords) * 100).toFixed(1)) : 0,
    newUniqueWords: newWords.length,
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
