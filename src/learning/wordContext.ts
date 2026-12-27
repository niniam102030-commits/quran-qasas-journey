// src/learning/wordContext.ts
// تشخیص واژه‌ها و حروف چندمعنایی/وابسته‌به‌بافت و استخراج برش کوتاه آیه برای رفع ابهام معنایی
import { normalizeArabic } from "./mutashabihat";

export interface WordContextSnippet {
  beforeAr: string;
  targetAr: string;
  afterAr: string;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
}

const RAW_POLYSEMOUS_WORDS = [
  // خانوادهٔ «ما» (نافیه، موصوله، استفهامیه، مصدریه، تعجبیه، کافه)
  "ما", "وما", "فما", "بما", "عما", "مما", "كما", "لما", "ولما", "فلما",
  "انما", "وانما", "فانما", "كانما",
  // خانوادهٔ «لا» (نافیه، نهی، عاطفه، استثنا)
  "لا", "ولا", "فلا", "الا", "والا", "لئلا", "كيلا",
  // خانوادهٔ «مَن / مِنْ»
  "من", "ومن", "فمن", "ممن", "بمن", "لمن", "عمن",
  // خانوادهٔ «إِنَّ / إِنْ / أَنَّ / أَنْ / أَنَا»
  "ان", "وان", "فان", "لئن", "ولئن", "انا", "وانا", "فانا", "بانا",
  // حروف عطف و تردید و اضراب
  "ام", "وام", "او", "بل", "اما", "واما", "فاما",
  // شرط، زمان، پرسش و حروف پرکاربرد
  "لو", "ولو", "لولا", "ولولا", "اذ", "واذ", "اذا", "واذا", "فاذا",
  "حتى", "ثم", "قد", "وقد", "لقد", "هل", "لم", "ولم", "فلم",
  "لن", "ولن", "لعل", "عسى", "كلا", "كيف", "اين", "اي", "ايا", "كم", "متى",
  // حروف جر و ضمایر و اسمای وابسته‌به‌بافت
  "عن", "في", "على", "إلى", "مع", "عند", "بين", "دون", "غير",
  "كل", "بكل", "مثل", "بعض", "ذو", "ذي", "ذا", "ذات",
  "به", "بها", "بهم", "له", "لها", "لهم", "لك", "لكم",
  "فيه", "فيها", "فيهم", "عليه", "عليها", "عليهم",
  "اليه", "اليها", "اليهم", "منه", "منها", "منهم", "عنه", "عنها", "عنهم",
  // موصولات و افعال/هم‌نگاره‌های چندمعنایی
  "الذي", "التي", "الذين",
  "كان", "كانوا", "كانت", "كنت", "كنتم", "كنا",
  "جاء", "جاءت", "جاءهم",
  "ولي", "اليم", "ءامنا", "امنا", "يقدر", "ويقدر", "تطعهما",
];

export const POLYSEMOUS_AR_NORMS: ReadonlySet<string> = new Set(
  RAW_POLYSEMOUS_WORDS.map((w) => normalizeArabic(w)).filter(Boolean),
);

function bareArabicLength(ar: string): number {
  return ar
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\s]/g, "")
    .length;
}

/**
 * تشخیص اینکه آیا واژهٔ عربی برای درک درست معنا نیاز به نمایش بافت (کلمات مجاور) دارد یا خیر
 */
export function isContextDependentWord(
  ar: string,
  opts?: { pos?: string; glossVariantCount?: number },
): boolean {
  const norm = normalizeArabic(ar ?? "");
  if (!norm) return false;
  if (opts?.pos === "P") return true;
  if ((opts?.glossVariantCount ?? 1) >= 2) return true;
  return POLYSEMOUS_AR_NORMS.has(norm);
}

/**
 * استخراج شماره آیه و شماره کلمه از wordId یا آرایهٔ targets (مانند w29_028_008 یا s29:w:w29_028_008)
 */
export function extractWordIdRef(
  wordId?: string,
  targets?: readonly string[],
): { verse: number; wordIndex: number } | null {
  const candidates: string[] = [];
  if (typeof wordId === "string" && wordId.trim()) candidates.push(wordId.trim());
  if (Array.isArray(targets)) {
    for (const t of targets) {
      if (typeof t === "string" && t.trim()) candidates.push(t.trim());
    }
  }
  for (const cand of candidates) {
    const m = /(?:^|[:_])w\d+_(\d+)_(\d+)$/.exec(cand);
    if (!m) continue;
    const verse = Number(m[1]);
    const wordIndex = Number(m[2]);
    if (Number.isInteger(verse) && verse > 0 && Number.isInteger(wordIndex) && wordIndex > 0) {
      return { verse, wordIndex };
    }
  }
  return null;
}

/**
 * استخراج برش کوتاه و خوانا از کلمات پیرامون کلمهٔ هدف (معمولاً ۱ کلمه قبل و ۱ تا ۲ کلمه بعد)
 * تا نقش دستوری و معنای دقیق کلمه (مثل «ما» نافیه در برابر «ما» موصوله) بدون لو رفتن پاسخ روشن شود.
 */
export function buildWordContextSnippet(
  words: readonly { i: number; ar: string }[],
  targetWordIndex: number,
): WordContextSnippet | null {
  if (!Array.isArray(words) || words.length <= 1) return null;
  const pos = words.findIndex((w) => w.i === targetWordIndex);
  if (pos < 0) return null;

  let beforeCount = pos > 0 ? 1 : 0;
  let afterCount = pos < words.length - 1 ? 1 : 0;

  if (pos + 2 < words.length) {
    const nextWord = words[pos + 1].ar;
    const nextIsShortOrParticle =
      bareArabicLength(nextWord) <= 3 || POLYSEMOUS_AR_NORMS.has(normalizeArabic(nextWord));
    if (beforeCount === 0 || nextIsShortOrParticle) {
      afterCount = 2;
    }
  }

  if (pos - 2 >= 0) {
    const prevWord = words[pos - 1].ar;
    if (afterCount === 0 || (afterCount === 1 && bareArabicLength(prevWord) <= 3)) {
      beforeCount = 2;
    }
  }

  const beforeWords = words.slice(pos - beforeCount, pos);
  const afterWords = words.slice(pos + 1, pos + 1 + afterCount);

  return {
    beforeAr: beforeWords.map((w) => w.ar).join(" "),
    targetAr: words[pos].ar,
    afterAr: afterWords.map((w) => w.ar).join(" "),
    hasMoreBefore: pos - beforeCount > 0,
    hasMoreAfter: pos + 1 + afterCount < words.length,
  };
}
