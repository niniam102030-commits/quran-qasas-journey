// src/services/mushafFontService.ts
// مدیریت فونت‌ها و رسم‌الخط‌های مختلف مصحف (پیش‌فرض آفلاین + دانلود و ذخیرهٔ آفلاین در Cache API)

export type MushafFontId =
  | "kfgqpc-hafs"
  | "amiri-quran"
  | "scheherazade-new"
  | "lateef"
  | "noto-naskh";

export interface MushafFontDef {
  id: MushafFontId;
  nameFa: string;
  subtitleFa: string;
  fontFamily: string;
  bundled: boolean;
  sizeKb: number;
  lineHeight: number;
  url?: string;
}

export const MUSHAF_FONTS: readonly MushafFontDef[] = [
  {
    id: "kfgqpc-hafs",
    nameFa: "خط عثمان طه (قرآن مدینه — ۱۵ سطری)",
    subtitleFa: "استاندارد قرآن حفظ ۱۵ سطری — آفلاین روی برنامه",
    fontFamily: "KFGQPC-Hafs",
    bundled: true,
    sizeKb: 88,
    lineHeight: 2.02,
  },
  {
    id: "amiri-quran",
    nameFa: "خط امیری (چاپ قاهره)",
    subtitleFa: "خط نسخ کلاسیک چاپ بولاق و قاهره",
    fontFamily: "AmiriQuranDL",
    bundled: false,
    sizeKb: 46,
    lineHeight: 2.3,
    url: "https://cdn.jsdelivr.net/fontsource/fonts/amiri-quran@latest/arabic-400-normal.woff2",
  },
  {
    id: "scheherazade-new",
    nameFa: "نسخ سنتی (شهرزاد)",
    subtitleFa: "خط نسخ سنتی با اعراب درشت و واضح",
    fontFamily: "ScheherazadeNewDL",
    bundled: false,
    sizeKb: 79,
    lineHeight: 2.18,
    url: "https://cdn.jsdelivr.net/fontsource/fonts/scheherazade-new@latest/arabic-400-normal.woff2",
  },
  {
    id: "lateef",
    nameFa: "خط لطیف (هندی-پاکستانی)",
    subtitleFa: "سبک خطاطی قرآن‌های حفظ شبه‌قاره",
    fontFamily: "LateefQuranDL",
    bundled: false,
    sizeKb: 62,
    lineHeight: 2.0,
    url: "https://cdn.jsdelivr.net/fontsource/fonts/lateef@latest/arabic-400-normal.woff2",
  },
  {
    id: "noto-naskh",
    nameFa: "نسخ مدرن (Noto Naskh)",
    subtitleFa: "خط ساده و امروزی برای مرور سریع",
    fontFamily: "NotoNaskhQuranDL",
    bundled: false,
    sizeKb: 53,
    lineHeight: 2.1,
    url: "https://cdn.jsdelivr.net/fontsource/fonts/noto-naskh-arabic@latest/arabic-400-normal.woff2",
  },
] as const;

const FONT_CACHE_NAME = "qasas-mushaf-fonts-v1";
const loadedFontFaces = new Set<MushafFontId>();

export function isMushafFontId(v: string | null): v is MushafFontId {
  return MUSHAF_FONTS.some((f) => f.id === v);
}

export function getMushafFontDef(id: MushafFontId): MushafFontDef {
  return MUSHAF_FONTS.find((f) => f.id === id) ?? MUSHAF_FONTS[0];
}

export function getMushafFontCssStack(id: MushafFontId): string {
  const def = getMushafFontDef(id);
  if (def.id === "kfgqpc-hafs") {
    return "'KFGQPC-Hafs', 'UthmanTaha', serif";
  }
  return `'${def.fontFamily}', 'KFGQPC-Hafs', 'UthmanTaha', serif`;
}

async function registerFontBuffer(def: MushafFontDef, buffer: ArrayBuffer): Promise<void> {
  if (loadedFontFaces.has(def.id)) return;
  if (typeof FontFace === "undefined" || typeof document === "undefined" || !document.fonts) return;
  const face = new FontFace(def.fontFamily, buffer, { weight: "400", style: "normal" });
  const loaded = await face.load();
  document.fonts.add(loaded);
  loadedFontFaces.add(def.id);
}

export async function getDownloadedMushafFontIds(): Promise<Set<MushafFontId>> {
  const result = new Set<MushafFontId>();
  for (const f of MUSHAF_FONTS) {
    if (f.bundled) result.add(f.id);
  }
  if (typeof caches === "undefined") return result;
  try {
    const cache = await caches.open(FONT_CACHE_NAME);
    for (const f of MUSHAF_FONTS) {
      if (f.bundled || !f.url) continue;
      const match = await cache.match(f.url);
      if (match) result.add(f.id);
    }
  } catch {
    // ignore cache errors in restricted environments
  }
  return result;
}

export async function ensureMushafFontLoaded(id: MushafFontId): Promise<boolean> {
  const def = getMushafFontDef(id);
  if (def.bundled) {
    try {
      if (typeof document !== "undefined" && document.fonts?.load) {
        await document.fonts.load(`24px "${def.fontFamily}"`, "بِسْمِ ٱللَّهِ");
      }
    } catch {
      // ignore font load hint errors
    }
    return true;
  }
  if (loadedFontFaces.has(def.id)) return true;
  if (!def.url || typeof caches === "undefined") return false;
  try {
    const cache = await caches.open(FONT_CACHE_NAME);
    const match = await cache.match(def.url);
    if (!match) return false;
    const buffer = await match.arrayBuffer();
    await registerFontBuffer(def, buffer);
    return true;
  } catch {
    return false;
  }
}

export async function downloadMushafFont(id: MushafFontId): Promise<void> {
  const def = getMushafFontDef(id);
  if (def.bundled || !def.url) return;
  const res = await fetch(def.url);
  if (!res.ok) {
    throw new Error(`خطا در دریافت فونت (${res.status})`);
  }
  const clone = res.clone();
  const buffer = await res.arrayBuffer();
  if (typeof caches !== "undefined") {
    const cache = await caches.open(FONT_CACHE_NAME);
    await cache.put(def.url, clone);
  }
  await registerFontBuffer(def, buffer);
}

export async function deleteMushafFont(id: MushafFontId): Promise<void> {
  const def = getMushafFontDef(id);
  if (def.bundled || !def.url) return;
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(FONT_CACHE_NAME);
      await cache.delete(def.url);
    } catch {
      // ignore
    }
  }
  loadedFontFaces.delete(def.id);
}
