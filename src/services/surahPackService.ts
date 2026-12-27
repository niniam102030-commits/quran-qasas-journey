// src/services/surahPackService.ts
// مدیریت دانلود، بررسی امضای SHA-256، نصب و حذف پک‌های چندسوره‌ای (بخش D)
import {
  ldb,
  verseKey,
  type BaseVerseRow,
  type ChunkRow,
  type LexiconRow,
  type QuestionRow,
  type SurahPackRow,
} from "../db/learningDb";
import { clearQulReferenceCache, type QulMorphologyEntry, type WordAudioSegment } from "./qulReferenceService";
import { clearAudioCache } from "./menshawiAudio";
import { sha256Hex } from "./sherpaAsr";
import { usePreferencesStore } from "../store/usePreferencesStore";
import type { SurahTajweedData } from "../learning/tajweed";
import type { BaseVerse, UnitPlan } from "../types/learning";

export const PACKS_CATALOG_URL =
  "https://github.com/niniam102030-commits/quran-qasas-journey/releases/latest/download/packs-catalog.json";

export const PACKS_CATALOG_MIRRORS: readonly string[] = [
  PACKS_CATALOG_URL,
  "https://cdn.jsdelivr.net/gh/niniam102030-commits/quran-qasas-journey@master/release/packs/packs-catalog.json",
];

export const CUSTOM_CATALOG_URL_STORAGE_KEY = "surah_packs_custom_catalog_url";

export const SURAH_PACK_SCHEMA = "qasas.surah-pack.v1" as const;
export const SURAH_DELTA_SCHEMA = "qasas.surah-delta.v1" as const;

export interface PackDeltaEntry {
  fromVersion: number;
  toVersion: number;
  fromContentHash: string;
  toContentHash: string;
  url: string;
  mirrors?: string[];
  sizeKb: number;
  encoding?: "gzip" | "json";
}

export interface SurahPackDeltaFile {
  schema: typeof SURAH_DELTA_SCHEMA;
  surah: number;
  fromVersion: number;
  toVersion: number;
  fromContentHash: string;
  toContentHash: string;
  upsertVerses?: BaseVerse[];
  unitsPlan?: UnitPlan[];
  upsertQuestions?: Record<string, unknown>[];
  deleteQuestionIds?: string[];
  upsertLexicon?: Record<string, unknown>[];
  deleteLexiconIds?: string[];
  upsertChunks?: Record<string, unknown>[];
}

export interface SurahPackMergedPart {
  unitId: string;
  questions?: Record<string, unknown>[];
  lexicon?: Record<string, unknown>[];
  chunks?: Record<string, unknown>[];
}

export interface SurahPackFile {
  schema: typeof SURAH_PACK_SCHEMA;
  surah: number;
  version?: number;
  slug?: string;
  nameAr: string;
  nameFa: string;
  verses: number;
  contentHash: string;
  base: {
    verses: BaseVerse[];
    unitsPlan: UnitPlan[];
    similarity?: Record<string, unknown>;
  };
  morphology: Record<string, QulMorphologyEntry>;
  timings: Record<string, WordAudioSegment[]>;
  tajweed?: SurahTajweedData;
  mergedParts: SurahPackMergedPart[];
}

export interface PacksCatalogEntry {
  surah: number;
  version?: number;
  slug?: string;
  nameAr: string;
  nameFa: string;
  verses: number;
  sizeKb: number;
  url: string;
  mirrors?: string[];
  encoding?: "gzip" | "json";
  contentHash: string;
  hasMergedContent?: boolean;
  deltas?: PackDeltaEntry[];
}

export interface SurahPackMeta {
  surah: number;
  version?: number;
  slug: string;
  nameAr: string;
  nameFa: string;
  verses: number;
  contentHash: string;
  units: UnitPlan[];
  questionCount: number;
  hasMergedContent: boolean;
}

export interface InstalledSurahInfo {
  surahNumber: number;
  version?: number;
  slug: string;
  nameAr: string;
  nameFa: string;
  verses: number;
  unitCount: number;
  questionCount: number;
  hasMergedContent: boolean;
  builtIn: boolean;
  contentHash?: string;
  updatedAt: number;
}

/** تبدیل قطعی و بازگشتی به رشته JSON با کلیدهای مرتب‌شده برای همخوانی دقیق SHA-256 بین Node و مرورگر */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

/** محاسبهٔ هش SHA-256 روی بار قطعی پک سوره (بدون فیلدهای متا/امضا) */
export async function computePackContentHash(
  pack: Omit<SurahPackFile, "contentHash" | "slug"> & { contentHash?: string; slug?: string },
): Promise<string> {
  const payload = {
    schema: pack.schema,
    surah: pack.surah,
    nameAr: pack.nameAr,
    nameFa: pack.nameFa,
    verses: pack.verses,
    base: {
      verses: pack.base?.verses ?? [],
      unitsPlan: pack.base?.unitsPlan ?? [],
      ...(pack.base?.similarity !== undefined ? { similarity: pack.base.similarity } : {}),
    },
    morphology: pack.morphology ?? {},
    timings: pack.timings ?? {},
    ...(pack.tajweed !== undefined ? { tajweed: pack.tajweed } : {}),
    mergedParts: pack.mergedParts ?? [],
  };
  const bytes = new TextEncoder().encode(canonicalJson(payload));
  return sha256Hex(bytes);
}

export function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function getCustomCatalogUrl(): string {
  try {
    if (typeof localStorage === "undefined") return "";
    const stored = localStorage.getItem(CUSTOM_CATALOG_URL_STORAGE_KEY) ?? "";
    const trimmed = stored.trim();
    return isValidHttpUrl(trimmed) ? trimmed : "";
  } catch {
    return "";
  }
}

export function setCustomCatalogUrl(url: string): void {
  const trimmed = url.trim();
  if (trimmed && !isValidHttpUrl(trimmed)) {
    throw new Error("آدرس واردشده معتبر نیست؛ باید با https:// یا http:// شروع شود.");
  }
  try {
    if (typeof localStorage === "undefined") return;
    if (!trimmed) {
      localStorage.removeItem(CUSTOM_CATALOG_URL_STORAGE_KEY);
      return;
    }
    localStorage.setItem(CUSTOM_CATALOG_URL_STORAGE_KEY, trimmed);
  } catch {
    // ignore storage quota/security errors
  }
}

export function getEffectiveCatalogUrls(explicitUrl?: string | readonly string[]): string[] {
  const rawList =
    explicitUrl !== undefined
      ? Array.isArray(explicitUrl)
        ? explicitUrl
        : [explicitUrl as string]
      : [
          ...(getCustomCatalogUrl() ? [getCustomCatalogUrl()] : []),
          ...PACKS_CATALOG_MIRRORS,
        ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const trimmed = typeof item === "string" ? item.trim() : "";
    if (isValidHttpUrl(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

export function buildPackDownloadUrls(entry: Pick<PacksCatalogEntry, "url" | "mirrors">): string[] {
  const rawList = [entry.url, ...(Array.isArray(entry.mirrors) ? entry.mirrors : [])];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const trimmed = typeof item === "string" ? item.trim() : "";
    if (isValidHttpUrl(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export async function decodePackBytes<T = SurahPackFile>(bytes: Uint8Array): Promise<T> {
  if (isGzipBytes(bytes)) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("مرورگر یا دستگاه شما از بازکردن بسته‌های فشرده (gzip) پشتیبانی نمی‌کند.");
    }
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("gzip"));
    const text = await new Response(stream).text();
    return JSON.parse(text) as T;
  }
  const text = new TextDecoder("utf-8").decode(bytes);
  return JSON.parse(text) as T;
}

export async function parseSurahPackFileInput(file: {
  arrayBuffer?: () => Promise<ArrayBuffer>;
  text?: () => Promise<string>;
}): Promise<SurahPackFile> {
  if (typeof file.arrayBuffer === "function") {
    const buf = await file.arrayBuffer();
    return decodePackBytes(new Uint8Array(buf));
  }
  if (typeof file.text === "function") {
    return JSON.parse(await file.text()) as SurahPackFile;
  }
  throw new Error("خواندن فایل بستهٔ سوره ممکن نشد.");
}

function extractPackFileName(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? "";
  } catch {
    const clean = url.split("?")[0].split("#")[0];
    const parts = clean.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? "";
  }
}

/** دریافت کاتالوگ آنلاین پک‌های سوره (پشتیبانی از آدرس سفارشی، آینه‌ها و حالت آفلاین) */
export async function fetchPacksCatalog(
  catalogUrl?: string | readonly string[],
  signal?: AbortSignal,
): Promise<PacksCatalogEntry[]> {
  const urls = getEffectiveCatalogUrls(catalogUrl);
  for (const url of urls) {
    if (signal?.aborted) return [];
    try {
      const res = await fetch(url, { signal, cache: "no-store" });
      if (!res.ok) continue;
      const data = (await res.json()) as unknown;
      const rawList = Array.isArray(data)
        ? data
        : typeof data === "object" && data !== null && Array.isArray((data as { packs?: unknown }).packs)
        ? (data as { packs: unknown[] }).packs
        : [];
      const baseMirrors =
        !Array.isArray(data) &&
        typeof data === "object" &&
        data !== null &&
        Array.isArray((data as { baseMirrors?: unknown }).baseMirrors)
          ? (data as { baseMirrors: unknown[] }).baseMirrors.filter(
              (m): m is string => typeof m === "string" && isValidHttpUrl(m),
            )
          : [];

      const valid = rawList.filter(
        (item): item is PacksCatalogEntry =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as PacksCatalogEntry).surah === "number" &&
          typeof (item as PacksCatalogEntry).url === "string" &&
          typeof (item as PacksCatalogEntry).contentHash === "string",
      );

      return valid.map((entry) => {
        const entryMirrors = Array.isArray(entry.mirrors)
          ? entry.mirrors.filter((m) => typeof m === "string" && isValidHttpUrl(m))
          : [];
        const fileName = extractPackFileName(entry.url);
        const derivedMirrors = fileName
          ? baseMirrors.map((b) => `${b.trim().replace(/\/+$/, "")}/${fileName}`)
          : [];
        const combined = [...new Set([...entryMirrors, ...derivedMirrors])].filter(
          (m) => m !== entry.url,
        );

        const normalizedDeltas = Array.isArray(entry.deltas)
          ? entry.deltas
              .filter(
                (d): d is PackDeltaEntry =>
                  typeof d === "object" &&
                  d !== null &&
                  typeof d.url === "string" &&
                  typeof d.fromContentHash === "string" &&
                  typeof d.toContentHash === "string",
              )
              .map((d) => {
                const dMirrors = Array.isArray(d.mirrors)
                  ? d.mirrors.filter((m) => typeof m === "string" && isValidHttpUrl(m))
                  : [];
                const dFileName = extractPackFileName(d.url);
                const dDerived = dFileName
                  ? baseMirrors.map((b) => `${b.trim().replace(/\/+$/, "")}/${dFileName}`)
                  : [];
                const dCombined = [...new Set([...dMirrors, ...dDerived])].filter((m) => m !== d.url);
                return dCombined.length > 0 ? { ...d, mirrors: dCombined } : d;
              })
          : undefined;

        return {
          ...entry,
          ...(combined.length > 0 ? { mirrors: combined } : {}),
          ...(normalizedDeltas && normalizedDeltas.length > 0 ? { deltas: normalizedDeltas } : {}),
        };
      });
    } catch {
      // ادامه به آینهٔ بعدی
    }
  }
  return [];
}

export async function downloadJsonOrGzipWithProgress<T>(
  urlOrUrls: string | readonly string[],
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  const rawUrls = Array.isArray(urlOrUrls) ? urlOrUrls : [urlOrUrls as string];
  const urls = [...new Set(rawUrls.map((u) => u.trim()).filter(isValidHttpUrl))];
  if (urls.length === 0) {
    throw new Error("آدرس معتبری برای دانلود بستهٔ سوره وجود ندارد.");
  }

  let lastError: unknown = null;
  for (const url of urls) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) {
        lastError = new Error(`خطا در دانلود بستهٔ سوره (${res.status})`);
        continue;
      }

      const totalBytes = Number(res.headers.get("content-length") || 0);
      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let loaded = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.byteLength;
            onProgress?.(loaded, totalBytes);
          }
        }
        const merged = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return await decodePackBytes<T>(merged);
      }

      if (typeof res.arrayBuffer === "function") {
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        onProgress?.(bytes.byteLength, totalBytes || bytes.byteLength);
        return await decodePackBytes<T>(bytes);
      }

      const text = await res.text();
      onProgress?.(text.length, totalBytes || text.length);
      return JSON.parse(text) as T;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("خطا در دانلود بستهٔ سوره از همهٔ آدرس‌های در دسترس.");
}

/** دانلود پک سوره با گزارش پیشرفت، پشتیبانی از فایل فشرده (.gz) و آینه‌های پشتیبان */
export async function downloadSurahPackWithProgress(
  urlOrUrls: string | readonly string[],
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<SurahPackFile> {
  return downloadJsonOrGzipWithProgress<SurahPackFile>(urlOrUrls, onProgress, signal);
}

/** دانلود بستهٔ به‌روزرسانی سبک (Delta) */
export async function downloadSurahDeltaWithProgress(
  urlOrUrls: string | readonly string[],
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<SurahPackDeltaFile> {
  return downloadJsonOrGzipWithProgress<SurahPackDeltaFile>(urlOrUrls, onProgress, signal);
}

export function findMatchingDelta(
  entry: Pick<PacksCatalogEntry, "contentHash" | "deltas">,
  installedHash?: string,
): PackDeltaEntry | null {
  if (!installedHash || !Array.isArray(entry.deltas) || entry.deltas.length === 0) return null;
  const fromNorm = installedHash.trim().toLowerCase();
  const toNorm = entry.contentHash.trim().toLowerCase();
  return (
    entry.deltas.find(
      (d) =>
        d.fromContentHash.trim().toLowerCase() === fromNorm &&
        d.toContentHash.trim().toLowerCase() === toNorm,
    ) ?? null
  );
}

/**
 * اعتبارسنجی ساختار و امضای SHA-256 پک سوره و نصب ایزوله در دیتابیس.
 * در صورت عدم تطابق هش، پیش از هرگونه نوشتن در دیتابیس خطا می‌دهد.
 */
function normalizePackWordId(wordId: string, surah: number, unitPrefix: string): string {
  if (!wordId) return wordId;
  if (wordId.startsWith(unitPrefix) || new RegExp(`^w0*${surah}_`).test(wordId)) {
    return wordId;
  }
  return `${unitPrefix}${wordId}`;
}

export async function validateAndInstallSurahPack(pack: SurahPackFile): Promise<SurahPackMeta> {
  if (!pack || pack.schema !== SURAH_PACK_SCHEMA) {
    throw new Error("قالب فایل بستهٔ سوره نامعتبر است.");
  }
  if (!Number.isInteger(pack.surah) || pack.surah < 1 || pack.surah > 114) {
    throw new Error("شماره سوره در بسته معتبر نیست.");
  }
  if (pack.surah === 28) {
    throw new Error("سوره قصص به‌صورت پیش‌فرض در برنامه نصب است.");
  }
  if (!Array.isArray(pack.base?.verses) || pack.base.verses.length === 0) {
    throw new Error("بستهٔ سوره فاقد متن آیات است.");
  }
  if (typeof pack.contentHash !== "string" || !/^[0-9a-f]{64}$/i.test(pack.contentHash.trim())) {
    throw new Error("کد تأیید اصالت فایل (SHA-256) نامعتبر یا موجود نیست.");
  }

  const actualHash = await computePackContentHash(pack);
  if (actualHash.toLowerCase() !== pack.contentHash.trim().toLowerCase()) {
    throw new Error("تأیید اصالت فایل (SHA-256) ناموفق بود؛ فایل بسته معتبر نیست یا دستکاری شده است.");
  }

  const slug = pack.slug || `s${String(pack.surah).padStart(3, "0")}`;
  const now = Date.now();
  const unitPrefix = `s${pack.surah}_`;

  const rawUnits: UnitPlan[] = Array.isArray(pack.base.unitsPlan) && pack.base.unitsPlan.length > 0
    ? pack.base.unitsPlan.map((u, idx) => ({
        ...u,
        id: u.id.startsWith(unitPrefix) ? u.id : `${unitPrefix}${u.id}`,
        order: Number.isFinite(u.order) ? u.order : idx + 1,
      }))
    : [
        {
          id: `${unitPrefix}u_all`,
          page: Number(pack.base.verses[0]?.page || 1),
          half: "a",
          verseFrom: Number(pack.base.verses[0]?.n || 1),
          verseTo: Number(pack.base.verses[pack.base.verses.length - 1]?.n || pack.verses),
          verses: pack.base.verses.map((v) => `v${pack.surah}_${v.n}`),
          lines: { from: 1, to: 15 },
          order: 1,
        },
      ];

  const baseVerseRows: BaseVerseRow[] = pack.base.verses.map((v) => {
    const n = Number(v.n);
    const prevId = typeof v.id === "string" ? v.id : undefined;
    return {
      ...(v as unknown as Record<string, unknown>),
      n,
      surah: pack.surah,
      ...(prevId ? { verseId: prevId } : {}),
      id: verseKey(pack.surah, n),
    };
  });

  const questionRows: QuestionRow[] = [];
  const lexiconRows: LexiconRow[] = [];
  const chunkRows: ChunkRow[] = [];

  for (const part of pack.mergedParts ?? []) {
    const partUnitId = part.unitId.startsWith(unitPrefix) ? part.unitId : `${unitPrefix}${part.unitId}`;
    for (const q of part.questions ?? []) {
      const qId = String(q.id ?? "");
      questionRows.push({
        ...q,
        id: qId.startsWith(unitPrefix) ? qId : `${unitPrefix}${qId}`,
        unitId: partUnitId,
      } as unknown as QuestionRow);
    }
    for (const l of part.lexicon ?? []) {
      const wordId = String(l.wordId ?? "");
      lexiconRows.push({
        ...l,
        wordId: normalizePackWordId(wordId, pack.surah, unitPrefix),
        unitId: partUnitId,
      } as unknown as LexiconRow);
    }
    for (const c of part.chunks ?? []) {
      const verse = Number((c as { verse?: number }).verse ?? 0);
      chunkRows.push({
        ...c,
        id: `${partUnitId}:${verse}`,
        unitId: partUnitId,
        verse,
      } as unknown as ChunkRow);
    }
  }

  const packMeta: SurahPackMeta = {
    surah: pack.surah,
    version: pack.version ?? 1,
    slug,
    nameAr: pack.nameAr,
    nameFa: pack.nameFa,
    verses: pack.verses || baseVerseRows.length,
    contentHash: actualHash,
    units: rawUnits,
    questionCount: questionRows.length,
    hasMergedContent: questionRows.length > 0 || lexiconRows.length > 0 || chunkRows.length > 0,
  };

  await ldb.transaction(
    "rw",
    [ldb.baseVerses, ldb.unitProgress, ldb.questions, ldb.lexicon, ldb.chunks, ldb.meta, ldb.surahPacks],
    async () => {
      const prevMeta = (await ldb.meta.get(`surahPackMeta:${pack.surah}`))?.value as SurahPackMeta | undefined;
      const oldUnitIds = new Set<string>((prevMeta?.units ?? []).map((u) => u.id));
      const newUnitIds = new Set<string>(rawUnits.map((u) => u.id));
      const unitMatches = (uid: string) => uid.startsWith(unitPrefix) || oldUnitIds.has(uid) || newUnitIds.has(uid);

      await ldb.baseVerses.where("surah").equals(pack.surah).delete();
      await ldb.questions.filter((q) => unitMatches(q.unitId)).delete();
      await ldb.lexicon.filter((l) => unitMatches(l.unitId)).delete();
      await ldb.chunks.filter((c) => unitMatches(c.unitId)).delete();

      await ldb.baseVerses.bulkPut(baseVerseRows);
      if (questionRows.length) await ldb.questions.bulkPut(questionRows);
      if (lexiconRows.length) await ldb.lexicon.bulkPut(lexiconRows);
      if (chunkRows.length) await ldb.chunks.bulkPut(chunkRows);

      for (const u of rawUnits) {
        const existing = await ldb.unitProgress.get(u.id);
        if (!existing) {
          await ldb.unitProgress.put({
            unitId: u.id,
            unlocked: true,
            stagePassed: {},
            stageLessons: {},
            currentStage: 1,
            mastered: false,
            updatedAt: now,
          });
        }
      }

      const metaRows: { key: string; value: unknown }[] = [
        { key: `surahPackMeta:${pack.surah}`, value: packMeta },
        { key: `surahTimings:${pack.surah}`, value: pack.timings ?? {} },
        { key: `surahMorph:${pack.surah}`, value: pack.morphology ?? {} },
        { key: `surahTajweed:${pack.surah}`, value: pack.tajweed ?? null },
      ];
      if (pack.base.similarity !== undefined) {
        metaRows.push({ key: `surahSimilarity:${pack.surah}`, value: pack.base.similarity });
      }
      await ldb.meta.bulkPut(metaRows);

      const packRow: SurahPackRow = {
        surahNumber: pack.surah,
        slug,
        nameFa: pack.nameFa,
        installed: true,
        contentHash: actualHash,
        updatedAt: now,
      };
      await ldb.surahPacks.put(packRow);
    },
  );

  clearQulReferenceCache();
  return packMeta;
}

/** اعمال بستهٔ به‌روزرسانی سبک (Delta) روی سورهٔ نصب‌شده بدون پاک‌کردن پیشرفت و کارت‌ها */
export async function applySurahPackDelta(delta: SurahPackDeltaFile): Promise<SurahPackMeta> {
  if (!delta || delta.schema !== SURAH_DELTA_SCHEMA) {
    throw new Error("قالب بستهٔ به‌روزرسانی نامعتبر است.");
  }
  if (!Number.isInteger(delta.surah) || delta.surah < 1 || delta.surah > 114 || delta.surah === 28) {
    throw new Error("شماره سوره در بستهٔ به‌روزرسانی معتبر نیست.");
  }
  if (
    typeof delta.fromContentHash !== "string" ||
    !/^[0-9a-f]{64}$/i.test(delta.fromContentHash.trim()) ||
    typeof delta.toContentHash !== "string" ||
    !/^[0-9a-f]{64}$/i.test(delta.toContentHash.trim())
  ) {
    throw new Error("امضای SHA-256 بستهٔ به‌روزرسانی نامعتبر است.");
  }

  const unitPrefix = `s${delta.surah}_`;
  const now = Date.now();
  let nextMeta!: SurahPackMeta;

  await ldb.transaction(
    "rw",
    [ldb.baseVerses, ldb.unitProgress, ldb.questions, ldb.lexicon, ldb.chunks, ldb.meta, ldb.surahPacks],
    async () => {
      const prevMeta = (await ldb.meta.get(`surahPackMeta:${delta.surah}`))?.value as SurahPackMeta | undefined;
      const prevPackRow = await ldb.surahPacks.get(delta.surah);
      const currentHash = (prevPackRow?.contentHash ?? prevMeta?.contentHash ?? "").trim().toLowerCase();
      if (!prevMeta || !currentHash || currentHash !== delta.fromContentHash.trim().toLowerCase()) {
        throw new Error("نسخهٔ فعلی سوره با بستهٔ به‌روزرسانی همخوانی ندارد؛ دانلود کامل انجام می‌شود.");
      }

      if (delta.upsertVerses?.length) {
        const verseRows: BaseVerseRow[] = delta.upsertVerses.map((v) => {
          const n = Number(v.n);
          const prevId = typeof v.id === "string" ? v.id : undefined;
          return {
            ...(v as unknown as Record<string, unknown>),
            n,
            surah: delta.surah,
            ...(prevId ? { verseId: prevId } : {}),
            id: verseKey(delta.surah, n),
          };
        });
        await ldb.baseVerses.bulkPut(verseRows);
      }

      if (delta.deleteQuestionIds?.length) {
        const qDeleteKeys = delta.deleteQuestionIds.flatMap((id) =>
          id.startsWith(unitPrefix) ? [id] : [id, `${unitPrefix}${id}`],
        );
        await ldb.questions.bulkDelete(qDeleteKeys);
      }
      if (delta.upsertQuestions?.length) {
        const qRows = delta.upsertQuestions.map((q) => {
          const qId = String(q.id ?? "");
          const rawUid = String(q.unitId ?? "");
          return {
            ...q,
            id: qId.startsWith(unitPrefix) ? qId : `${unitPrefix}${qId}`,
            unitId: rawUid.startsWith(unitPrefix) ? rawUid : `${unitPrefix}${rawUid}`,
          } as unknown as QuestionRow;
        });
        await ldb.questions.bulkPut(qRows);
      }

      if (delta.deleteLexiconIds?.length) {
        const lDeleteKeys = delta.deleteLexiconIds.flatMap((id) =>
          id.startsWith(unitPrefix) ? [id] : [id, `${unitPrefix}${id}`],
        );
        await ldb.lexicon.bulkDelete(lDeleteKeys);
      }
      if (delta.upsertLexicon?.length) {
        const lRows = delta.upsertLexicon.map((l) => {
          const wordId = String(l.wordId ?? "");
          const rawUid = String(l.unitId ?? "");
          return {
            ...l,
            wordId: normalizePackWordId(wordId, delta.surah, unitPrefix),
            unitId: rawUid.startsWith(unitPrefix) ? rawUid : `${unitPrefix}${rawUid}`,
          } as unknown as LexiconRow;
        });
        await ldb.lexicon.bulkPut(lRows);
      }

      if (delta.upsertChunks?.length) {
        const cRows = delta.upsertChunks.map((c) => {
          const rawUid = String(c.unitId ?? "");
          const partUnitId = rawUid.startsWith(unitPrefix) ? rawUid : `${unitPrefix}${rawUid}`;
          const verse = Number((c as { verse?: number }).verse ?? 0);
          return {
            ...c,
            id: `${partUnitId}:${verse}`,
            unitId: partUnitId,
            verse,
          } as unknown as ChunkRow;
        });
        await ldb.chunks.bulkPut(cRows);
      }

      let nextUnits = prevMeta.units ?? [];
      if (delta.unitsPlan?.length) {
        nextUnits = delta.unitsPlan.map((u, idx) => ({
          ...u,
          id: u.id.startsWith(unitPrefix) ? u.id : `${unitPrefix}${u.id}`,
          order: Number.isFinite(u.order) ? u.order : idx + 1,
        }));
        for (const u of nextUnits) {
          const existing = await ldb.unitProgress.get(u.id);
          if (!existing) {
            await ldb.unitProgress.put({
              unitId: u.id,
              unlocked: true,
              stagePassed: {},
              stageLessons: {},
              currentStage: 1,
              mastered: false,
              updatedAt: now,
            });
          }
        }
      }

      const unitIds = new Set<string>(nextUnits.map((u) => u.id));
      const questionCount = await ldb.questions
        .filter((q) => q.unitId.startsWith(unitPrefix) || unitIds.has(q.unitId))
        .count();
      const lexiconCount = await ldb.lexicon
        .filter((l) => l.unitId.startsWith(unitPrefix) || unitIds.has(l.unitId))
        .count();
      const chunkCount = await ldb.chunks
        .filter((c) => c.unitId.startsWith(unitPrefix) || unitIds.has(c.unitId))
        .count();

      nextMeta = {
        ...prevMeta,
        version: delta.toVersion,
        contentHash: delta.toContentHash.trim().toLowerCase(),
        units: nextUnits,
        questionCount,
        hasMergedContent: questionCount > 0 || lexiconCount > 0 || chunkCount > 0,
      };

      await ldb.meta.put({ key: `surahPackMeta:${delta.surah}`, value: nextMeta });
      await ldb.surahPacks.put({
        surahNumber: delta.surah,
        slug: prevPackRow?.slug ?? prevMeta.slug,
        nameFa: prevPackRow?.nameFa ?? prevMeta.nameFa,
        installed: true,
        contentHash: nextMeta.contentHash,
        updatedAt: now,
      });
    },
  );

  clearQulReferenceCache();
  return nextMeta;
}

/**
 * به‌روزرسانی هوشمند سوره: ابتدا در صورت وجود Delta سازگار همان را اعمال می‌کند،
 * وگرنه بستهٔ کامل را دانلود و جایگزین می‌کند.
 */
export async function updateSurahPackSmart(
  entry: PacksCatalogEntry,
  installedHash: string | undefined,
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal,
): Promise<{ meta: SurahPackMeta; usedDelta: boolean }> {
  const deltaEntry = findMatchingDelta(entry, installedHash);
  if (deltaEntry) {
    try {
      const deltaFile = await downloadSurahDeltaWithProgress(
        buildPackDownloadUrls(deltaEntry),
        onProgress,
        signal,
      );
      const meta = await applySurahPackDelta(deltaFile);
      return { meta, usedDelta: true };
    } catch (err) {
      if (signal?.aborted) throw err;
      // بازگشت خودکار به دانلود کامل در صورت خطا در پچ
    }
  }

  const fullPack = await downloadSurahPackWithProgress(
    buildPackDownloadUrls(entry),
    onProgress,
    signal,
  );
  const meta = await validateAndInstallSurahPack(fullPack);
  return { meta, usedDelta: false };
}

/** حذف کامل داده‌های یک پک سورهٔ نصب‌شده بدون دست‌زدن به سورهٔ قصص یا سایر سوره‌ها */
export async function uninstallSurahPack(surahNumber: number): Promise<void> {
  if (surahNumber === 28) {
    throw new Error("سوره قصص سورهٔ پایهٔ برنامه است و قابل حذف نیست.");
  }

  const unitPrefix = `s${surahNumber}_`;
  await ldb.transaction(
    "rw",
    [ldb.baseVerses, ldb.unitProgress, ldb.questions, ldb.lexicon, ldb.chunks, ldb.meta, ldb.surahPacks],
    async () => {
      const prevMeta = (await ldb.meta.get(`surahPackMeta:${surahNumber}`))?.value as SurahPackMeta | undefined;
      const metaUnitIds = new Set<string>((prevMeta?.units ?? []).map((u) => u.id));
      const unitMatches = (uid: string) => uid.startsWith(unitPrefix) || metaUnitIds.has(uid);

      await ldb.baseVerses.where("surah").equals(surahNumber).delete();
      await ldb.questions.filter((q) => unitMatches(q.unitId)).delete();
      await ldb.lexicon.filter((l) => unitMatches(l.unitId)).delete();
      await ldb.chunks.filter((c) => unitMatches(c.unitId)).delete();
      await ldb.unitProgress.filter((p) => unitMatches(p.unitId)).delete();
      await ldb.meta.bulkDelete([
        `surahPackMeta:${surahNumber}`,
        `surahTimings:${surahNumber}`,
        `surahMorph:${surahNumber}`,
        `surahTajweed:${surahNumber}`,
        `surahSimilarity:${surahNumber}`,
      ]);
      await ldb.surahPacks.delete(surahNumber);
    },
  );

  clearQulReferenceCache();
  await clearAudioCache(undefined, surahNumber).catch(() => {});

  if (usePreferencesStore.getState().activeSurah === surahNumber) {
    usePreferencesStore.getState().setActiveSurah(28);
  } else {
    try {
      if (typeof localStorage !== "undefined" && Number(localStorage.getItem("active_surah")) === surahNumber) {
        localStorage.setItem("active_surah", "28");
      }
    } catch {
      // ignore
    }
  }
}

/** فهرست سوره‌های نصب‌شده روی پروفایل فعال (سوره قصص همیشه به‌عنوان سورهٔ پایه حاضر است) */
export async function listInstalledSurahs(): Promise<InstalledSurahInfo[]> {
  const [packRows, qasasMetaRow, qasasQuestionCount] = await Promise.all([
    ldb.surahPacks.toArray(),
    ldb.meta.get("contentHash"),
    ldb.questions.filter((q) => !/^s\d+_/.test(q.unitId)).count(),
  ]);

  const result: InstalledSurahInfo[] = [];
  const qasasRow = packRows.find((p) => p.surahNumber === 28);
  result.push({
    surahNumber: 28,
    slug: "qasas",
    nameAr: "القصص",
    nameFa: "سوره قصص",
    verses: 88,
    unitCount: 22,
    questionCount: qasasQuestionCount,
    hasMergedContent: true,
    builtIn: true,
    contentHash: qasasRow?.contentHash ?? (typeof qasasMetaRow?.value === "string" ? qasasMetaRow.value : undefined),
    updatedAt: qasasRow?.updatedAt ?? 0,
  });

  const others = packRows.filter((p) => p.surahNumber !== 28 && p.installed);
  for (const row of others) {
    const meta = (await ldb.meta.get(`surahPackMeta:${row.surahNumber}`))?.value as SurahPackMeta | undefined;
    result.push({
      surahNumber: row.surahNumber,
      version: meta?.version ?? 1,
      slug: row.slug,
      nameAr: meta?.nameAr ?? "",
      nameFa: meta?.nameFa ?? row.nameFa,
      verses: meta?.verses ?? 0,
      unitCount: meta?.units?.length ?? 0,
      questionCount: meta?.questionCount ?? 0,
      hasMergedContent: meta?.hasMergedContent ?? false,
      builtIn: false,
      contentHash: row.contentHash ?? meta?.contentHash,
      updatedAt: row.updatedAt,
    });
  }

  return result.sort((a, b) => (a.surahNumber === 28 ? -1 : b.surahNumber === 28 ? 1 : a.surahNumber - b.surahNumber));
}
