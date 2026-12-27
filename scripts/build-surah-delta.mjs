// scripts/build-surah-delta.mjs
// ساخت بستهٔ به‌روزرسانی سبک (qasas.surah-delta.v1) بین دو نسخهٔ پک یک سوره
// اجرا: node scripts/build-surah-delta.mjs --old=v1.pack.json --new=v2.pack.json [--out-dir=release/packs] [--gzip]
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DEFAULT_CATALOG_BASE_URL =
  "https://github.com/niniam102030-commits/quran-qasas-journey/releases/latest/download";

function parseArgs(argv) {
  let oldPath = "";
  let newPath = "";
  let outDir = path.join(ROOT_DIR, "release", "packs");
  let catalogBaseUrl = DEFAULT_CATALOG_BASE_URL;
  let gzip = false;
  const mirrorBaseUrls = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--old=")) oldPath = path.resolve(a.slice("--old=".length));
    else if (a === "--old" && argv[i + 1]) oldPath = path.resolve(argv[++i]);
    else if (a.startsWith("--new=")) newPath = path.resolve(a.slice("--new=".length));
    else if (a === "--new" && argv[i + 1]) newPath = path.resolve(argv[++i]);
    else if (a.startsWith("--out-dir=")) outDir = path.resolve(a.slice("--out-dir=".length));
    else if (a === "--out-dir" && argv[i + 1]) outDir = path.resolve(argv[++i]);
    else if (a.startsWith("--catalog-base-url=")) catalogBaseUrl = a.slice("--catalog-base-url=".length);
    else if (a === "--gzip") gzip = true;
    else if (a.startsWith("--mirror-base-url=")) mirrorBaseUrls.push(a.slice("--mirror-base-url=".length));
    else if (a === "--mirror-base-url" && argv[i + 1]) mirrorBaseUrls.push(argv[++i]);
  }
  return { oldPath, newPath, outDir, catalogBaseUrl, gzip, mirrorBaseUrls };
}

async function readPackJson(filePath) {
  const buf = await fs.readFile(filePath);
  const isGz = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  const text = isGz ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  return JSON.parse(text);
}

function flattenMerged(pack) {
  const questions = new Map();
  const lexicon = new Map();
  const chunks = new Map();
  for (const part of pack.mergedParts ?? []) {
    const unitId = String(part.unitId ?? "");
    for (const q of part.questions ?? []) {
      questions.set(String(q.id), { ...q, unitId });
    }
    for (const l of part.lexicon ?? []) {
      lexicon.set(String(l.wordId), { ...l, unitId });
    }
    for (const c of part.chunks ?? []) {
      chunks.set(`${unitId}:${c.verse}`, { ...c, unitId });
    }
  }
  return { questions, lexicon, chunks };
}

export async function buildSurahDelta({
  oldPath,
  newPath,
  outDir,
  catalogBaseUrl = DEFAULT_CATALOG_BASE_URL,
  gzip = false,
  mirrorBaseUrls = [],
}) {
  const [oldPack, newPack] = await Promise.all([readPackJson(oldPath), readPackJson(newPath)]);
  if (oldPack.surah !== newPack.surah) {
    throw new Error(`Surah mismatch: old=${oldPack.surah}, new=${newPack.surah}`);
  }

  const surah = newPack.surah;
  const fromVersion = oldPack.version ?? 1;
  const toVersion = Math.max(fromVersion + 1, newPack.version ?? fromVersion + 1);

  const oldVerses = new Map((oldPack.base?.verses ?? []).map((v) => [v.n, JSON.stringify(v)]));
  const upsertVerses = (newPack.base?.verses ?? []).filter((v) => oldVerses.get(v.n) !== JSON.stringify(v));

  const oldUnitsJson = JSON.stringify(oldPack.base?.unitsPlan ?? []);
  const newUnitsJson = JSON.stringify(newPack.base?.unitsPlan ?? []);
  const unitsPlan = oldUnitsJson !== newUnitsJson ? newPack.base?.unitsPlan ?? [] : undefined;

  const oldFlat = flattenMerged(oldPack);
  const newFlat = flattenMerged(newPack);

  const upsertQuestions = [];
  const deleteQuestionIds = [];
  for (const [id, q] of newFlat.questions) {
    const prev = oldFlat.questions.get(id);
    if (!prev || JSON.stringify(prev) !== JSON.stringify(q)) {
      upsertQuestions.push(q);
    }
  }
  for (const id of oldFlat.questions.keys()) {
    if (!newFlat.questions.has(id)) deleteQuestionIds.push(id);
  }

  const upsertLexicon = [];
  const deleteLexiconIds = [];
  for (const [id, l] of newFlat.lexicon) {
    const prev = oldFlat.lexicon.get(id);
    if (!prev || JSON.stringify(prev) !== JSON.stringify(l)) {
      upsertLexicon.push(l);
    }
  }
  for (const id of oldFlat.lexicon.keys()) {
    if (!newFlat.lexicon.has(id)) deleteLexiconIds.push(id);
  }

  const upsertChunks = [];
  for (const [id, c] of newFlat.chunks) {
    const prev = oldFlat.chunks.get(id);
    if (!prev || JSON.stringify(prev) !== JSON.stringify(c)) {
      upsertChunks.push(c);
    }
  }

  const delta = {
    schema: "qasas.surah-delta.v1",
    surah,
    fromVersion,
    toVersion,
    fromContentHash: oldPack.contentHash,
    toContentHash: newPack.contentHash,
    ...(upsertVerses.length > 0 ? { upsertVerses } : {}),
    ...(unitsPlan ? { unitsPlan } : {}),
    ...(upsertQuestions.length > 0 ? { upsertQuestions } : {}),
    ...(deleteQuestionIds.length > 0 ? { deleteQuestionIds } : {}),
    ...(upsertLexicon.length > 0 ? { upsertLexicon } : {}),
    ...(deleteLexiconIds.length > 0 ? { deleteLexiconIds } : {}),
    ...(upsertChunks.length > 0 ? { upsertChunks } : {}),
  };

  await fs.mkdir(outDir, { recursive: true });
  const deltaFileName = `surah-${surah}.delta.v${fromVersion}-to-v${toVersion}.json${gzip ? ".gz" : ""}`;
  const deltaPath = path.join(outDir, deltaFileName);
  const deltaJson = JSON.stringify(delta);
  const writtenBytes = gzip ? gzipSync(Buffer.from(deltaJson, "utf8"), { level: 9 }) : Buffer.from(deltaJson, "utf8");
  await fs.writeFile(deltaPath, writtenBytes);

  const catalogPath = path.join(outDir, "packs-catalog.json");
  let catalog = [];
  try {
    const existing = JSON.parse(await fs.readFile(catalogPath, "utf8"));
    if (Array.isArray(existing)) catalog = existing;
  } catch {
    // ignore missing catalog
  }

  const cleanBase = catalogBaseUrl.replace(/\/+$/, "");
  const deltaUrl = `${cleanBase}/${deltaFileName}`;
  const mirrors = mirrorBaseUrls
    .map((b) => `${b.replace(/\/+$/, "")}/${deltaFileName}`)
    .filter((u) => u !== deltaUrl);
  const deltaEntry = {
    fromVersion,
    toVersion,
    fromContentHash: oldPack.contentHash,
    toContentHash: newPack.contentHash,
    url: deltaUrl,
    ...(mirrors.length > 0 ? { mirrors } : {}),
    sizeKb: Math.max(1, Math.round(writtenBytes.byteLength / 1024)),
    ...(gzip ? { encoding: "gzip" } : {}),
  };

  const idx = catalog.findIndex((e) => e && e.surah === surah);
  if (idx !== -1) {
    const existingDeltas = Array.isArray(catalog[idx].deltas) ? catalog[idx].deltas : [];
    const filtered = existingDeltas.filter(
      (d) => !(d.fromContentHash === deltaEntry.fromContentHash && d.toContentHash === deltaEntry.toContentHash),
    );
    catalog[idx] = { ...catalog[idx], deltas: [...filtered, deltaEntry] };
    await fs.writeFile(catalogPath, JSON.stringify(catalog, null, 2), "utf8");
  }

  console.log(`⚡ Built delta patch: ${deltaPath} (${deltaEntry.sizeKb} KB)`);
  return { deltaPath, deltaEntry };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.oldPath || !args.newPath) {
    console.error("Usage: node scripts/build-surah-delta.mjs --old=<oldPack> --new=<newPack> [--out-dir=release/packs] [--gzip]");
    process.exit(1);
  }
  buildSurahDelta(args).catch((err) => {
    console.error("❌ build-surah-delta failed:", err);
    process.exit(1);
  });
}
