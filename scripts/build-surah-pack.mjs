// scripts/build-surah-pack.mjs
// ساخت پک مستقل سوره (qasas.surah-pack.v1) همراه با امضای قطعی SHA-256 و به‌روزرسانی کاتالوگ پک‌ها
// اجرا: node scripts/build-surah-pack.mjs --surah=1 [--merged-dir=...] [--out-dir=release/packs]
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { fetchBaseDataForSurah } from "./fetch-base-data.mjs";
import { syncQulForSurah } from "./sync-qul-data.mjs";
import { syncTajweedForSurah } from "./sync-tajweed-data.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const DEFAULT_CATALOG_BASE_URL =
  "https://github.com/niniam102030-commits/quran-qasas-journey/releases/latest/download";

const STRUCTURAL_TYPES = new Set([
  "ORDER_VERSES",
  "NEXT_VERSE_CHOICE",
  "PREV_VERSE_CHOICE",
  "VERSE_TO_NUMBER",
  "NUMBER_TO_VERSE_START",
  "MATCH_NUMBER_OPENING",
  "ENDING_CHOICE",
  "BUILD_FROM_NUMBER",
  "BUILD_NEXT_VERSE",
  "BUILD_PREV_VERSE",
  "CLOZE_AR",
  "CLOZE_COMPLETE_REST",
]);

function parseArgs(argv) {
  let surah = 0;
  let version = 1;
  let mergedDir = "";
  let goldenPath = "";
  let outDir = path.join(ROOT_DIR, "release", "packs");
  let catalogBaseUrl = DEFAULT_CATALOG_BASE_URL;
  let gzip = false;
  let compact = false;
  let stripStructural = false;
  const mirrorBaseUrls = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--surah=")) surah = Number(a.slice("--surah=".length));
    else if (a === "--surah" && argv[i + 1]) surah = Number(argv[++i]);
    else if (a.startsWith("--version=")) version = Math.max(1, Math.floor(Number(a.slice("--version=".length)) || 1));
    else if (a === "--version" && argv[i + 1]) version = Math.max(1, Math.floor(Number(argv[++i]) || 1));
    else if (a.startsWith("--merged-dir=")) mergedDir = a.slice("--merged-dir=".length);
    else if (a === "--merged-dir" && argv[i + 1]) mergedDir = argv[++i];
    else if (a.startsWith("--golden=")) goldenPath = path.resolve(a.slice("--golden=".length));
    else if (a === "--golden" && argv[i + 1]) goldenPath = path.resolve(argv[++i]);
    else if (a.startsWith("--out-dir=")) outDir = path.resolve(argv[i].slice("--out-dir=".length));
    else if (a === "--out-dir" && argv[i + 1]) outDir = path.resolve(argv[++i]);
    else if (a.startsWith("--catalog-base-url=")) catalogBaseUrl = a.slice("--catalog-base-url=".length);
    else if (a === "--gzip") gzip = true;
    else if (a === "--compact") compact = true;
    else if (a === "--strip-structural") stripStructural = true;
    else if (a.startsWith("--mirror-base-url=")) mirrorBaseUrls.push(a.slice("--mirror-base-url=".length));
    else if (a === "--mirror-base-url" && argv[i + 1]) mirrorBaseUrls.push(argv[++i]);
  }
  return { surah, version, mergedDir, goldenPath, outDir, catalogBaseUrl, gzip, compact, stripStructural, mirrorBaseUrls };
}

/** تبدیل قطعی و بازگشتی JSON مطابق canonicalJson در src/services/surahPackService.ts */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(",")}]`;
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}

export function computePackHashSync(unsignedPack) {
  const payload = {
    schema: unsignedPack.schema,
    surah: unsignedPack.surah,
    nameAr: unsignedPack.nameAr,
    nameFa: unsignedPack.nameFa,
    verses: unsignedPack.verses,
    base: {
      verses: unsignedPack.base?.verses ?? [],
      unitsPlan: unsignedPack.base?.unitsPlan ?? [],
      ...(unsignedPack.base?.similarity !== undefined ? { similarity: unsignedPack.base.similarity } : {}),
    },
    morphology: unsignedPack.morphology ?? {},
    timings: unsignedPack.timings ?? {},
    ...(unsignedPack.tajweed !== undefined ? { tajweed: unsignedPack.tajweed } : {}),
    mergedParts: unsignedPack.mergedParts ?? [],
  };
  return crypto.createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
}

async function loadMergedParts(mergedDir) {
  if (!mergedDir) return [];
  const entries = (await fs.readdir(mergedDir)).filter((f) => f.endsWith(".json")).sort();
  const byUnit = new Map();
  for (const file of entries) {
    const raw = JSON.parse(await fs.readFile(path.join(mergedDir, file), "utf8"));
    const unitId = String(raw.unitId || "");
    if (!unitId) continue;
    const acc = byUnit.get(unitId) ?? { unitId, questions: [], lexicon: [], chunks: [] };
    if (Array.isArray(raw.questions)) acc.questions.push(...raw.questions);
    if (Array.isArray(raw.lexicon)) acc.lexicon.push(...raw.lexicon);
    if (Array.isArray(raw.chunks)) acc.chunks.push(...raw.chunks);
    byUnit.set(unitId, acc);
  }
  return [...byUnit.values()];
}

export async function buildSurahPack({
  surah,
  version = 1,
  mergedDir = "",
  goldenPath = "",
  outDir,
  catalogBaseUrl = DEFAULT_CATALOG_BASE_URL,
  gzip = false,
  compact = false,
  stripStructural = false,
  mirrorBaseUrls = [],
}) {
  if (!Number.isInteger(surah) || surah < 1 || surah > 114) {
    throw new Error(`Invalid surah number: ${surah}`);
  }

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), `qasas-pack-s${surah}-`));
  try {
    const [baseData, qulData, rawMergedParts] = await Promise.all([
      fetchBaseDataForSurah({ surah, outDir: workDir }),
      syncQulForSurah({ surah, outDir: workDir }),
      loadMergedParts(mergedDir),
    ]);

    let tajweedData = null;
    try {
      tajweedData = await syncTajweedForSurah({ surah, baseVerses: baseData.baseVerses });
    } catch (err) {
      console.warn(`⚠️ Skipping Tajweed for Surah ${surah}:`, err.message);
    }

    let strippedCount = 0;
    let mergedParts = stripStructural
      ? rawMergedParts.map((part) => {
          const kept = (part.questions ?? []).filter((q) => {
            if (STRUCTURAL_TYPES.has(String(q.type ?? ""))) {
              strippedCount++;
              return false;
            }
            return true;
          });
          return { ...part, questions: kept };
        })
      : rawMergedParts;

    if (goldenPath) {
      const golden = JSON.parse(await fs.readFile(goldenPath, "utf8"));
      if (golden.schema !== "qasas.golden.v1" || golden.surah !== surah) {
        throw new Error(`Golden file ${goldenPath} does not match Surah ${surah}`);
      }
      if (!Array.isArray(golden.verses) || golden.verses.length !== baseData.baseVerses.length) {
        throw new Error(`Golden verse count mismatch for Surah ${surah}`);
      }
      const goldenByN = new Map(golden.verses.map((v) => [v.n, v]));
      for (const bv of baseData.baseVerses) {
        const gv = goldenByN.get(bv.n);
        if (gv?.fa) bv.fa = gv.fa;
        if (Array.isArray(gv?.distractorsFa) && gv.distractorsFa.length > 0) {
          bv.distractorsFa = gv.distractorsFa;
        }
      }

      const byUnit = new Map(mergedParts.map((p) => [p.unitId, { ...p }]));
      const ensurePart = (uid) => {
        let p = byUnit.get(uid);
        if (!p) {
          p = { unitId: uid, questions: [], lexicon: [], chunks: [] };
          byUnit.set(uid, p);
        }
        return p;
      };
      for (const gv of golden.verses) {
        if (!gv.unitId) continue;
        const part = ensurePart(gv.unitId);
        part.chunks.push({ verse: gv.n, chunks: gv.chunks });
      }
      for (const lex of golden.lexicon ?? []) {
        if (!lex.unitId) continue;
        const part = ensurePart(lex.unitId);
        part.lexicon.push({
          wordId: lex.wordId,
          gloss: lex.gloss,
          meaningFa: lex.meaningFa,
          hard: Boolean(lex.hard),
          rootAr: lex.rootAr || "-",
          ...(lex.trapFa ? { trapFa: lex.trapFa } : {}),
          ...(lex.tipFa ? { tipFa: lex.tipFa } : {}),
          ...(Array.isArray(lex.distractorsFa) && lex.distractorsFa.length > 0
            ? { distractorsFa: lex.distractorsFa }
            : {}),
        });
      }
      mergedParts = [...byUnit.values()];
      console.log(`✨ Merged Golden Data (${golden.verses.length} verses, ${(golden.lexicon ?? []).length} lexicon) into pack.`);
    }

    if (stripStructural && strippedCount > 0) {
      console.log(`⚡ Stripped ${strippedCount} structural questions (generated locally on device).`);
    }

    const unsignedPack = {
      schema: "qasas.surah-pack.v1",
      surah,
      ...(version > 1 ? { version } : {}),
      slug: baseData.slug,
      nameAr: baseData.nameAr,
      nameFa: baseData.nameFa,
      verses: baseData.verses,
      base: {
        verses: baseData.baseVerses,
        unitsPlan: baseData.unitsPlan,
        similarity: baseData.similarity,
      },
      morphology: qulData.morphology?.words ?? {},
      timings: qulData.audioTiming?.verses ?? {},
      ...(tajweedData ? { tajweed: tajweedData } : {}),
      mergedParts,
    };

    const contentHash = computePackHashSync(unsignedPack);
    const fullPack = {
      schema: unsignedPack.schema,
      surah: unsignedPack.surah,
      ...(version > 1 ? { version } : {}),
      slug: unsignedPack.slug,
      nameAr: unsignedPack.nameAr,
      nameFa: unsignedPack.nameFa,
      verses: unsignedPack.verses,
      contentHash,
      base: unsignedPack.base,
      morphology: unsignedPack.morphology,
      timings: unsignedPack.timings,
      ...(unsignedPack.tajweed ? { tajweed: unsignedPack.tajweed } : {}),
      mergedParts: unsignedPack.mergedParts,
    };

    await fs.mkdir(outDir, { recursive: true });
    const packFileName = gzip ? `surah-${surah}.pack.json.gz` : `surah-${surah}.pack.json`;
    const packPath = path.join(outDir, packFileName);
    const packJson = gzip || compact ? JSON.stringify(fullPack) : JSON.stringify(fullPack, null, 2);
    const writtenBytes = gzip ? gzipSync(Buffer.from(packJson, "utf8"), { level: 9 }) : Buffer.from(packJson, "utf8");
    await fs.writeFile(packPath, writtenBytes);

    const catalogPath = path.join(outDir, "packs-catalog.json");
    let catalog = [];
    try {
      const existing = JSON.parse(await fs.readFile(catalogPath, "utf8"));
      if (Array.isArray(existing)) catalog = existing;
    } catch {
      // ignore missing/empty catalog
    }

    const prevEntry = catalog.find((e) => e && e.surah === surah);
    const preservedDeltas = Array.isArray(prevEntry?.deltas)
      ? prevEntry.deltas.filter((d) => d.toContentHash === contentHash)
      : [];
    const totalQuestions = mergedParts.reduce((s, p) => s + (p.questions?.length ?? 0), 0);
    const totalLexicon = mergedParts.reduce((s, p) => s + (p.lexicon?.length ?? 0), 0);
    const totalChunks = mergedParts.reduce((s, p) => s + (p.chunks?.length ?? 0), 0);
    const cleanBase = catalogBaseUrl.replace(/\/+$/, "");
    const mirrors = mirrorBaseUrls
      .map((b) => `${b.replace(/\/+$/, "")}/${packFileName}`)
      .filter((u) => u !== `${cleanBase}/${packFileName}`);
    const nextEntry = {
      surah,
      ...(version > 1 ? { version } : {}),
      slug: baseData.slug,
      nameAr: baseData.nameAr,
      nameFa: baseData.nameFa,
      verses: baseData.verses,
      sizeKb: Math.max(1, Math.round(writtenBytes.byteLength / 1024)),
      url: `${cleanBase}/${packFileName}`,
      ...(mirrors.length > 0 ? { mirrors } : {}),
      ...(gzip ? { encoding: "gzip" } : {}),
      contentHash,
      hasMergedContent: totalQuestions > 0 || totalLexicon > 0 || totalChunks > 0,
      ...(preservedDeltas.length > 0 ? { deltas: preservedDeltas } : {}),
    };

    catalog = catalog.filter((e) => e && e.surah !== surah);
    catalog.push(nextEntry);
    catalog.sort((a, b) => a.surah - b.surah);

    await fs.writeFile(catalogPath, JSON.stringify(catalog, null, 2), "utf8");

    console.log(`\n🎉 Built surah pack: ${packPath}`);
    console.log(`🔐 SHA-256: ${contentHash}`);
    console.log(`📚 Updated catalog: ${catalogPath}`);

    return { packPath, catalogPath, contentHash, entry: nextEntry };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.surah) {
    console.error("Usage: node scripts/build-surah-pack.mjs --surah=<1..114> [--merged-dir=...] [--out-dir=release/packs]");
    process.exit(1);
  }
  buildSurahPack(args).catch((err) => {
    console.error("❌ build-surah-pack failed:", err);
    process.exit(1);
  });
}
