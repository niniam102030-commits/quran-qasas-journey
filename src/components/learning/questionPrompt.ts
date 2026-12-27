// src/components/learning/questionPrompt.ts
// ساده‌سازی، یکدست‌سازی و روان کردن صورت سؤال‌ها و توضیحات برای درک فوری در نگاه اول
import { PERSIAN_ONLY_CHARS_RE } from "../../utils/quranDisplay";

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
function toFarsiNum(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);
}

/** تشخیص عبارت قرآنی (دارای اعراب و بدون حروف اختصاصی فارسی) */
export function hasQuranicMarks(s: string): boolean {
  if (PERSIAN_ONLY_CHARS_RE.test(s) || /[\u06F0-\u06F9]/.test(s)) return false;
  const letters = (s.match(/[\u0621-\u064A\u066E-\u06D3]/g) ?? []).length;
  if (letters === 0) return false;
  const marks = (s.match(/[\u064B-\u0652\u0670\u06D6-\u06ED]/g) ?? []).length;
  return marks / letters >= 0.15;
}

function normSpaces(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function extractQuranQuotes(prompt: string): string[] {
  const out: string[] = [];
  const re = /«([^»]+)»/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(prompt)) !== null) {
    const inner = normSpaces(m[1]);
    if (inner && hasQuranicMarks(inner)) out.push(inner);
  }
  return out;
}

/**
 * پاک‌سازی عبارت‌های خشک، تکراری یا فنی از صورت سؤال‌های متفرقه
 */
export function cleanFallbackPrompt(prompt: string, verseNumberEnabled: boolean): string {
  let res = prompt
    .replace(/\s*\(پوشش محو[^)]*\)/g, "")
    .replace(/\s*بر اساس ترجمه[ٔی]?\s*دقیق/g, "")
    .replace(/\s*مطابق ترتیب دقیق ترجمه[ٔی]?\s*دقیق/g, "")
    .replace(/\s*در ترجمه[ٔی]?\s*دقیق/g, "")
    .replace(/\s*با عبارات دقیق ترجمه[ٔی]?\s*دقیق/g, "")
    .replace(/ترجمه[ٔی]?\s*دقیق/g, "ترجمه")
    .replace(/از بانک (?:کلمات|واژگان|لغات)/g, "از گزینه‌های زیر")
    .replace(/مطلع\s*\((?:آغاز|شروع)\)/g, "آغاز")
    .replace(/مطلع/g, "آغاز")
    .replace(/فاصله[ٔی]?\s*پایانی/g, "پایان")
    .replace(/رسم‌الخط مصحف مدینه/g, "متن قرآن")
    .replace(/منطبق با مصحف/g, "مطابق متن قرآن")
    .replace(/ترتیب صحیح مصحف/g, "ترتیب درست قرآن")
    .replace(/به ترتیب مصحف/g, "به ترتیب قرآن")
    .replace(/مصحف/g, "قرآن")
    .replace(/ضبط دقیق/g, "متن درست");

  if (!verseNumberEnabled) {
    res = res
      .replace(/\(\s*آیه[ٔی]?\s*[۰-۹0-9]+\s*\)/g, "")
      .replace(/آیات\s+[۰-۹0-9]+\s*(?:و|تا)\s*[۰-۹0-9]+(?:\s+سوره[ٔی]?\s*(?:مبارکه[ٔی]?\s*)?قصص)?/g, "این آیات")
      .replace(
        /آیه[ٔی]?\s*(?:شماره[ٔی]?\s*)?(?:[۰-۹0-9]+|اول|دوم|سوم|چهارم|پنجم)(?:\s+سوره[ٔی]?\s*(?:مبارکه[ٔی]?\s*)?قصص)?/g,
        "این آیه",
      );
  }

  return res.replace(/\s{2,}/g, " ").replace(/\s+([؟?،.:؛])/g, "$1").trim();
}

export interface PromptBuildInput {
  id: string;
  type: string;
  shape: string;
  promptFa?: string;
  verse?: number;
  stem?: {
    ar?: string;
    arText?: string;
    fa?: string;
    verse?: number;
    num?: number;
    number?: number;
    showVerse?: boolean;
    showAr?: boolean;
    showFa?: boolean;
    wordId?: string;
  };
  bankLength?: number;
  answerLength?: number;
  gapCount?: number;
  framedAr?: string;
  hasFramedFa?: boolean;
  hasWordContext?: boolean;
  verseNumberEnabled: boolean;
}

/**
 * ساخت صورت سؤال کوتاه، روان، شفاف و قابل درک در نگاه اول برای همهٔ انواع سؤال‌ها
 */
export function buildClearQuestionPrompt(input: PromptBuildInput): string {
  const {
    id,
    type,
    shape,
    promptFa = "",
    stem,
    framedAr,
    hasFramedFa,
    verseNumberEnabled,
  } = input;

  const verseNum =
    typeof stem?.num === "number"
      ? stem.num
      : typeof stem?.number === "number"
      ? stem.number
      : typeof stem?.verse === "number"
      ? stem.verse
      : typeof input.verse === "number"
      ? input.verse
      : undefined;

  const hasDistractors =
    typeof input.bankLength === "number" &&
    typeof input.answerLength === "number" &&
    input.answerLength > 0 &&
    input.bankLength > input.answerLength;

  // ۱) سؤال‌های تولیدی آزمون تخصصی و تمرین پیوستگی
  if (id.startsWith("exam:conj:")) {
    return "کدام حرف در جای خالی «ـٰـ» قرار می‌گیرد؟";
  }
  if (id.startsWith("exam:irab:")) {
    return "حرکت آخر کلمهٔ داخل « » هنگام خواندن پیوسته کدام است؟";
  }
  if (id.startsWith("exam:waqf:")) {
    return "هنگام توقف (وقف) روی آخرین کلمهٔ این آیه، چگونه خوانده می‌شود؟";
  }
  if (id.startsWith("exam:midstart:")) {
    return "کلمهٔ بعدی این آیه کدام است؟";
  }
  if (id.startsWith("exam:link:")) {
    return "آیهٔ آغازین بخش بعدی کدام است؟";
  }

  // ۲) ۲۲ نوع سؤال اصلی بانک و زمان اجرا
  switch (type) {
    case "WORD_AR_TO_FA": {
      if (shape === "match") {
        return "هر کلمه را به معنای درست آن وصل کن";
      }
      const quotes = extractQuranQuotes(promptFa);
      const normFramed = framedAr ? normSpaces(framedAr) : "";
      const showingFullVerse = Boolean(stem?.showVerse || stem?.showAr);

      if (input.hasWordContext && !showingFullVerse) {
        return "معنای کلمهٔ مشخص‌شده در عبارت زیر چیست؟";
      }

      if (framedAr && !showingFullVerse) {
        // خود کلمه داخل کادر نمایش داده شده است
        const contextQuote = quotes.find(
          (q) => q !== normFramed && q.includes(" ") && q.length > normFramed.length,
        );
        if (contextQuote) {
          return `معنای این کلمه در عبارت «${contextQuote}» چیست؟`;
        }
        return "معنای این کلمه چیست؟";
      }

      if (quotes.length > 0) {
        const targetWord = quotes[0];
        if (framedAr && showingFullVerse) {
          return `معنای «${targetWord}» در این آیه چیست؟`;
        }
        const contextQuote = quotes.find((q, idx) => idx > 0 && q.includes(" "));
        if (contextQuote) {
          return `معنای «${targetWord}» در عبارت «${contextQuote}» چیست؟`;
        }
        return `معنای «${targetWord}» چیست؟`;
      }
      return "معنای این کلمه چیست؟";
    }

    case "WORD_FA_TO_AR":
    case "REVERSE_MEANING":
      if (input.hasWordContext) {
        return "کدام کلمه در جای خالیِ عبارت زیر این معنا را دارد؟";
      }
      if (hasFramedFa) {
        return "کدام کلمهٔ قرآنی این معنا را دارد؟";
      }
      return cleanFallbackPrompt(promptFa, verseNumberEnabled) || "کدام کلمهٔ قرآنی این معنا را دارد؟";

    case "MATCH_WORDS":
      return "هر کلمه را به معنای درست آن وصل کن";

    case "MATCH_PHRASES":
      return "هر عبارت قرآنی را به معنای آن وصل کن";

    case "MATCH_NUMBER_OPENING":
      return "شمارهٔ هر آیه را به آغاز آن وصل کن";

    case "VERSE_TO_TRANSLATION":
      if (framedAr) return "معنای درست این آیه کدام است؟";
      if (verseNumberEnabled && verseNum) return `معنای درست آیهٔ ${toFarsiNum(verseNum)} کدام است؟`;
      return "معنای درست این آیه کدام است؟";

    case "TRANSLATION_TO_VERSE":
      return "این ترجمه مربوط به کدام آیه است؟";

    case "CLOZE_FA":
      return "جاهای خالی ترجمه را پر کن";

    case "ORDER_TRANSLATION_CHUNKS":
      return hasDistractors
        ? "بخش‌های درست ترجمهٔ این آیه را به ترتیب بچین"
        : "ترجمهٔ این آیه را به ترتیب درست بچین";

    case "BUILD_FROM_TRANSLATION":
      return hasDistractors
        ? "با انتخاب بخش‌های درست، آیهٔ این ترجمه را بساز"
        : "بر اساس این ترجمه، آیه را به ترتیب درست بچین";

    case "BUILD_FROM_NUMBER":
      if (verseNum) {
        return hasDistractors
          ? `با انتخاب بخش‌های درست، آیهٔ ${toFarsiNum(verseNum)} را بساز`
          : `آیهٔ ${toFarsiNum(verseNum)} را به ترتیب درست بچین`;
      }
      return "آیه را به ترتیب درست بچین";

    case "CLOZE_AR":
      if (input.gapCount === 1) {
        return "کلمهٔ جاافتادهٔ این آیه را انتخاب کن";
      }
      return "جاهای خالی این آیه را پر کن";

    case "CLOZE_COMPLETE_REST":
      return "ادامهٔ این آیه را تا پایان کامل کن";

    case "ENDING_CHOICE":
      if (framedAr) return "پایان درست این آیه کدام است؟";
      if (verseNumberEnabled && verseNum) return `پایان درست آیهٔ ${toFarsiNum(verseNum)} کدام است؟`;
      return "پایان درست این آیه کدام است؟";

    case "MUTASHABIH_SPOT":
      return "کدام گزینه دقیقاً مطابق متن قرآن است؟";

    case "NEXT_VERSE_CHOICE":
      return "آیهٔ بعدی کدام است؟";

    case "PREV_VERSE_CHOICE":
      return "آیهٔ قبلی کدام است؟";

    case "BUILD_NEXT_VERSE":
      return hasDistractors
        ? "بخش‌های درست آیهٔ بعدی را به ترتیب بچین"
        : "آیهٔ بعدی را به ترتیب درست بچین";

    case "BUILD_PREV_VERSE":
      return hasDistractors
        ? "بخش‌های درست آیهٔ قبلی را به ترتیب بچین"
        : "آیهٔ قبلی را به ترتیب درست بچین";

    case "ORDER_VERSES":
      return hasDistractors
        ? "آیات درست را به ترتیب قرآن بچین"
        : "آیات زیر را به ترتیب قرآن بچین";

    case "NUMBER_TO_VERSE_START":
      if (verseNum) return `آیهٔ ${toFarsiNum(verseNum)} چگونه آغاز می‌شود؟`;
      return "آغاز این آیه کدام است؟";

    case "VERSE_TO_NUMBER":
      return "شمارهٔ این آیه چند است؟";

    default:
      return cleanFallbackPrompt(promptFa, verseNumberEnabled);
  }
}

/**
 * تمیزسازی توضیح پاسخ (explanationFa) از آثار جایگزینی «ترجمه دقیق» و اصطلاحات خشک
 */
export function humanizeExplanationFa(text: string | undefined): string {
  if (!text) return "";
  return text
    .replace(/و\s+ترجمه[ٔی]?\s*دقیق\s+آن\s+را\s+(«[^»]+»)\s+ترجمه\s+کرده‌اند/g, "و به معنای $1 ترجمه شده است")
    .replace(/و\s+ترجمه[ٔی]?\s*دقیق\s+(«[^»]+»)\s+را\s+(«[^»]+»)\s+ترجمه\s+کرده‌اند/g, "و $1 به معنای $2 ترجمه شده است")
    .replace(/ترجمه[ٔی]?\s*دقیق\s+(«[^»]+»)\s+را\s+(«[^»]+»)\s+ترجمه\s+کرده‌اند/g, "$1 به معنای $2 ترجمه شده است")
    .replace(/در\s+ترجمه[ٔی]?\s*دقیق[،,]?\s*/g, "در ترجمه، ")
    .replace(/بر\s+اساس\s+ترجمه[ٔی]?\s*دقیق/g, "بر اساس ترجمه")
    .replace(/ترجمه[ٔی]?\s*دقیق/g, "ترجمه")
    .replace(/مطلع\s+آیه/g, "آغاز آیه")
    .replace(/رسم‌الخط\s+مصحف\s+مدینه/g, "متن قرآن")
    .replace(/مصحف/g, "متن قرآن")
    .replace(/\s{2,}/g, " ")
    .trim();
}
