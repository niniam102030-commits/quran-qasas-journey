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
import { validateGoldenData } from "./validate-golden.mjs";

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

// نگهبان سازگاری گلیف با فونت همراه برنامه (هم‌راستا با src/utils/quranDisplay.ts)
export const KFGQPC_SUPPORTED_0600_CODEPOINTS = new Set([
  0x061c,
  ...Array.from({ length: 0x063a - 0x0621 + 1 }, (_, i) => 0x0621 + i),
  ...Array.from({ length: 0x0657 - 0x0640 + 1 }, (_, i) => 0x0640 + i),
  0x065e,
  ...Array.from({ length: 0x0669 - 0x0660 + 1 }, (_, i) => 0x0660 + i),
  0x066e,
  0x0670,
  0x0671,
  ...Array.from({ length: 0x06dd - 0x06d6 + 1 }, (_, i) => 0x06d6 + i),
  0x06de,
  0x06e0,
  0x06e1,
  0x06e2,
  0x06e4,
  0x06e5,
  0x06e6,
  0x06e7,
  0x06e8,
  0x06e9,
  0x06ea,
  0x06ec,
  0x06ed,
]);

export const DISPLAY_STRIPPED_QURAN_MARKS_CODEPOINTS = new Set([
  0x0615,
  0x0616,
  0x0617,
  0x0618,
  0x0619,
  0x061a,
  0x06df,
  0x06e3,
  0x06eb,
]);

const PERSIAN_ONLY_CHARS_RE = /[\u067E\u0686\u0698\u06A9\u06AF\u06CC]/;

function isPersianLabelInArSlot(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return false;
  if (PERSIAN_ONLY_CHARS_RE.test(trimmed)) return true;
  if (/^[\u06F0-\u06F9\s.,:()\-–—]+$/.test(trimmed)) return true;
  return false;
}

/**
 * بررسی همهٔ متن‌های عربی پک سوره در برابر فهرست گلیف‌های واقعی KFGQPC-Hafs.woff2.
 * نشانه‌هایی که در لایهٔ نمایش حذف می‌شوند (مثل U+06DF) فقط گزارش می‌شوند،
 * اما هر نویسهٔ پشتیبانی‌نشدهٔ جدید خطا تولید می‌کند.
 */
export function assertSupportedQuranGlyphs(pack) {
  const sanitizedSeen = new Map();
  const unsupported = [];

  const checkText = (raw, location, allowPersianLabel = false) => {
    if (typeof raw !== "string" || !raw) return;
    if (allowPersianLabel && isPersianLabelInArSlot(raw)) return;
    for (const ch of raw) {
      const cp = ch.codePointAt(0);
      if (
        cp === 0x20 ||
        cp === 0x00a0 ||
        cp === 0x200c ||
        cp === 0x200d ||
        cp === 0x200e ||
        cp === 0x200f ||
        KFGQPC_SUPPORTED_0600_CODEPOINTS.has(cp)
      ) {
        continue;
      }
      if (DISPLAY_STRIPPED_QURAN_MARKS_CODEPOINTS.has(cp)) {
        const hex = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
        sanitizedSeen.set(hex, (sanitizedSeen.get(hex) ?? 0) + 1);
        continue;
      }
      // ارقام فارسی در رشتهٔ ترکیبی توسط formatQuranDisplay به ارقام عربی-هندی تبدیل می‌شوند
      if (allowPersianLabel && cp >= 0x06f0 && cp <= 0x06f9) continue;
      if (cp < 0x80) continue;
      if ((cp >= 0x0600 && cp <= 0x06ff) || /\p{M}/u.test(ch)) {
        unsupported.push({
          hex: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`,
          location,
          sample: raw.slice(0, 60),
        });
      }
    }
  };

  for (const v of pack.base?.verses ?? []) {
    checkText(v.arText, `verse:${v.n}.arText`, false);
    for (const w of v.words ?? []) {
      checkText(w.ar, `word:${w.id}.ar`, false);
    }
  }

  for (const part of pack.mergedParts ?? []) {
    for (const q of part.questions ?? []) {
      const qid = q.id ?? "unknown";
      checkText(q.stem?.ar, `q:${qid}.stem.ar`, true);
      checkText(q.stem?.arText, `q:${qid}.stem.arText`, true);
      checkText(q.stem?.openingAr, `q:${qid}.stem.openingAr`, false);
      checkText(q.stem?.arPrefix, `q:${qid}.stem.arPrefix`, false);
      for (const field of ["options", "left", "right", "bank"]) {
        for (const item of q[field] ?? []) {
          checkText(item?.ar, `q:${qid}.${field}[${item?.id ?? "?"}].ar`, true);
          for (const wa of item?.wordsAr ?? []) {
            checkText(wa, `q:${qid}.${field}[${item?.id ?? "?"}].wordsAr`, false);
          }
        }
      }
    }
    for (const lex of part.lexicon ?? []) {
      checkText(lex?.ar, `lex:${lex?.wordId ?? "?"}.ar`, false);
      checkText(lex?.rootAr, `lex:${lex?.wordId ?? "?"}.rootAr`, false);
      for (const seg of lex?.segments ?? []) {
        checkText(seg?.text, `lex:${lex?.wordId ?? "?"}.segments`, false);
      }
    }
  }

  if (unsupported.length > 0) {
    const summary = unsupported
      .slice(0, 10)
      .map((u) => `${u.hex} @ ${u.location} (${u.sample})`)
      .join("\n  - ");
    throw new Error(
      `Unsupported Quran font glyph(s) detected for bundled KFGQPC-Hafs.woff2 (${unsupported.length} hit(s)):\n  - ${summary}`,
    );
  }

  return {
    sanitizedMarks: Object.fromEntries(sanitizedSeen),
  };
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
      const unitByVerse = new Map();
      for (const u of baseData.unitsPlan) {
        for (let vn = u.verseFrom; vn <= u.verseTo; vn++) unitByVerse.set(vn, u.id);
      }
      const morphWords = qulData.morphology?.words ?? {};
      const validationInput = {
        verses: baseData.baseVerses.map((bv) => ({
          n: bv.n,
          unitId: unitByVerse.get(bv.n) || baseData.unitsPlan[0]?.id || "",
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
      const semCheck = await validateGoldenData(golden, validationInput, { surah });
      if (!semCheck.ok) {
        throw new Error(
          `Golden semantic validation failed (${semCheck.errors.length} error(s)):\n  - ${semCheck.errors.slice(0, 15).join("\n  - ")}`,
        );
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

    const glyphReport = assertSupportedQuranGlyphs(unsignedPack);
    const sanitizedKeys = Object.entries(glyphReport.sanitizedMarks);
    if (sanitizedKeys.length > 0) {
      const desc = sanitizedKeys.map(([hex, n]) => `${hex}×${n}`).join(", ");
      console.log(`ℹ️ Display-sanitized Quran marks (stripped in UI for KFGQPC-Hafs): ${desc}`);
    }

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
