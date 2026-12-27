// src/utils/quranDisplay.ts
// پاک‌سازی نمایش متن قرآن برای فونت‌های همراه برنامه (KFGQPC-Hafs / UthmanTaha)
// بدون دست‌کاری دادهٔ زیرین، کلیدهای هم‌ترازی یا داوری تلاوت.

/**
 * فهرست دقیق نویسه‌های محدودهٔ U+0600–U+06FF که در فونت همراه
 * public/fonts/KFGQPC-Hafs.woff2 (و نسخهٔ همسان UthmanTahaNaskh-Regular.woff2)
 * گلیف واقعی دارند. سایر نویسه‌های این محدوده در cmap فونت به دایرهٔ سیاه (●)
 * نگاشت شده‌اند و مرورگر برایشان fallback نمی‌زند.
 */
export const KFGQPC_SUPPORTED_0600_CODEPOINTS: ReadonlySet<number> = new Set([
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

/**
 * نشانه‌های قرآنیِ ترکیبی که در فونت‌های همراه برنامه گلیف واقعی ندارند
 * و به‌صورت دایرهٔ سیاه (● داخل حلقهٔ نقطه‌چین) رندر می‌شوند:
 * - U+06DF (۟): صفر مستدیر بالای حرف ناخوانا مثل يُتْرَكُوٓا۟ / يَقُولُوٓا۟
 * - U+06E3 (ۣ): سین کوچک پایین
 * - U+06EB (۫): نشانهٔ اشمام / توقف دایره‌ای خالی بالا
 * - U+0615–U+061A: علائم بالای حرف (ط، صلی، ز، فتحه/ضمه/کسرهٔ کوچک)
 */
export const DISPLAY_STRIPPED_QURAN_MARKS_CODEPOINTS: ReadonlySet<number> = new Set([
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

const DISPLAY_STRIPPED_QURAN_MARKS_RE = /[\u0615-\u061A\u06DF\u06E3\u06EB]/g;

/** نویسه‌های اختصاصی فارسی که در KFGQPC-Hafs گلیف دایرهٔ سیاه دارند. */
export const PERSIAN_ONLY_CHARS_RE = /[\u067E\u0686\u0698\u06A9\u06AF\u06CC]/;

/** تشخیص ارقام فارسی (۰–۹) */
const PERSIAN_DIGITS_RE = /[\u06F0-\u06F9]/g;

/** تشخیص متن کاملاً فارسی‌محور (مثلاً «آیه ۲۵» یا «۵۳») برای پرهیز از فونت قرآنی */
export function isPersianLabelInArSlot(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (PERSIAN_ONLY_CHARS_RE.test(trimmed)) return true;
  if (/^[\u06F0-\u06F9\s.,:()\-–—]+$/.test(trimmed)) return true;
  return false;
}

/**
 * تبدیل متن قرآنی برای نمایش امن با فونت‌های همراه برنامه، بی‌آن‌که دادهٔ متنی،
 * هم‌ترازی تلاوت یا شناسهٔ کلمات تغییر کند.
 * - نشانه‌های قرآنی فاقد گلیف در KFGQPC-Hafs (از جمله U+06DF) فقط در لایهٔ نمایش حذف می‌شوند.
 * - ارقام فارسیِ (۰–۹) همراه با عبارت عربی به ارقام عربی-هندی (٠–٩) که در فونت گلیف دارند تبدیل می‌شوند.
 */
export function formatQuranDisplay(text: string): string {
  if (!text) return text;
  return text
    .replace(DISPLAY_STRIPPED_QURAN_MARKS_RE, "")
    .replace(PERSIAN_DIGITS_RE, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x06f0 + 0x0660));
}

/**
 * یافتن نویسه‌هایی از محدودهٔ U+0600–U+06FF یا نویسه‌های غیرعربیِ ترکیبی که پس از
 * formatQuranDisplay همچنان در فونت همراه KFGQPC-Hafs گلیف واقعی ندارند.
 */
export function findUnsupportedQuranFontChars(
  text: string,
  options: { checkRaw?: boolean; allowPersianInMixed?: boolean } = {},
): Array<{ codePoint: number; hex: string; char: string }> {
  const { checkRaw = false, allowPersianInMixed = false } = options;
  const source = checkRaw ? text : formatQuranDisplay(text);
  const found = new Map<number, { codePoint: number; hex: string; char: string }>();

  for (const ch of source) {
    const cp = ch.codePointAt(0)!;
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
    if (allowPersianInMixed && (PERSIAN_ONLY_CHARS_RE.test(ch) || (cp >= 0x06f0 && cp <= 0x06f9))) {
      continue;
    }
    // حروف لاتین/ارقام/علائم پایه ASCII که fallback تمیزی دارند نادیده گرفته می‌شوند
    if (cp < 0x80) continue;
    // سایر نویسه‌های عربی/فارسی U+0600–U+06FF که در فونت همراه دایرهٔ سیاه می‌سازند،
    // یا نویسه‌های ترکیبی خارجی مثل U+0A41 که دایرهٔ نقطه‌چین می‌سازند.
    const inArabicBlock = cp >= 0x0600 && cp <= 0x06ff;
    const isForeignCombining = /\p{M}/u.test(ch);
    if (inArabicBlock || isForeignCombining) {
      if (!found.has(cp)) {
        found.set(cp, {
          codePoint: cp,
          hex: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`,
          char: ch,
        });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.codePoint - b.codePoint);
}
