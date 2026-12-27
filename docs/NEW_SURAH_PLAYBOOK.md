# نقشهٔ راه استاندارد افزودن سورهٔ جدید (New Surah Playbook)

این سند دستورالعمل رسمی، کم‌مصرف (کم‌توکن) و بدون خطای تکرار برای افزودن هر سورهٔ جدید (`۱..۱۱۴`) با **کیفیت کامل (مراحل ۱ تا ۸، مصحف ۱۵ سطری، تجوید، صرف QUL، صوت منشاوی و تسلط سراسری واژگان)** در حجم بسیار کم (`.pack.json.gz`) است.

---

## ۱. چک‌لیست فایل‌های کد (پیش از ساخت پک)
1. **`scripts/fetch-base-data.mjs`**:
   - نام فارسی سوره (و سورهٔ قبلی/بعدی در صورت نیاز) را به `SURAH_NAMES_FA` اضافه کنید.
   - اگر سوره روی صفحهٔ اول خود از نیمهٔ دوم (`سطر >= ۸`) شروع می‌شود (مثل قصص در ۳۸۵ یا عنکبوت در ۳۹۶)، در `buildUnitsPlan` شرط `if (surah === <N> && page === <START_PAGE>) half = "b";` را اضافه کنید.
2. **`src/components/mushaf/MushafHalfPage.tsx`**:
   - اگر صفحهٔ اول یا آخر سوره با سورهٔ دیگری مشترک است، جایگاه نیمهٔ خالی را برای `activeSurah === <N>` در نمای صفحهٔ کامل اضافه کنید (مثل «پایان سورهٔ قبلی» در بالا و «آغاز سورهٔ بعدی» در پایین).

---

## ۲. خط تولید ۴ مرحله‌ای دادهٔ طلایی و پک سوره

### گام ۱: گردآوری ورودی ۵ ترجمه + کش واژگان مشترک
```powershell
node scripts/prepare-golden-input.mjs --surah=<N>
```
- خروجی: `content-golden/work/s<NNN>.golden-input.json` (این پوشه در `.gitignore` است و وارد Git نمی‌شود).
- هم‌زمان ۵ ترجمهٔ معتبر Tanzil (فولادوند، مکارم، آیتی، خرمشاهی، انصاریان)، ریشه و نقش دستوری QUL و واژگان تکراریِ دقیقِ سوره‌های قبلی را جمع‌آوری می‌کند.

### گام ۲: پالایش دادهٔ طلایی در `content-golden/sources/`
فایل‌های دسته (مثلاً `surah-<N>.batch1.json` تا `batchK.json`، هر دسته ۱۵–۲۰ آیه) را با ساختار زیر بسازید:
```json
{
  "verses": [
    {
      "n": 1,
      "fa": "ترجمهٔ پیراسته، روان و دقیق فارسی (سنتز از ۵ ترجمهٔ معتبر، بدون کروشهٔ مزاحم)",
      "chunks": [
        { "from": 1, "to": 3, "fa": "معنای عبارت اول" },
        { "from": 4, "to": 7, "fa": "معنای عبارت دوم" }
      ],
      "distractorsFa": ["ترجمهٔ انحرافی نزدیک ولی نادرست (اختیاری)"]
    }
  ],
  "wordLexicon": {
    "<arNorm>": {
      "gloss": "معنای کوتاه و دقیق",
      "meaningFa": "معنای کامل‌تر در بافت آیه",
      "hard": true,
      "trapFa": "اشتباه رایج فارسی‌زبان (برای hard=true الزامی و غیرتکراری)",
      "tipFa": "نکتهٔ آموزشی کوتاه (ریشه یا تفاوت معنایی)",
      "distractorsFa": ["گزینهٔ انحرافی ۱", "گزینهٔ انحرافی ۲"]
    }
  }
}
```

#### قوانین قطعی کیفیت (برای جلوگیری از خطای تکراری)
- **تقطیع پیوسته (`chunks`)**: باید از `from: 1` شروع شود، `next.from === prev.to + 1` باشد و دقیقاً به `to: words.length` برسد (حتی برای آیات تک‌کلمه‌ای مثل حروف مقطعه).
- **ممنوعیت تطبیق ریشه‌ای (`lemmaPosMap`)**: تطبیق خودکار واژگان فقط روی **شکل نرمال‌شدهٔ دقیق (`arNorm`)** مجاز است. هیچ‌گاه معنای صیغه یا ضمیر متفاوتی را از روی ریشه قرض نگیرید.
- **واژگان سخت (`hard: true`)**: حتماً `trapFa` معتبر (غیر از `"-"` و غیرهمسان با `gloss`) و در صورت امکان ۲ گزینهٔ `distractorsFa` داشته باشند.
- **ترجمهٔ اختصاصی**: ترجمهٔ نهایی باید روان، یکدست و امروزی باشد (نه کپی مکانیکی یک ترجمهٔ واحد).

### گام ۳: کامپایل و اعتبارسنجی سخت‌گیرانه
```powershell
node scripts/compile-golden.mjs --surah=<N>
node scripts/validate-golden.mjs --surah=<N>
```
- باید دقیقاً `0 errors` بدهد و ۱۰۰٪ آیات و کلمات سوره را پوشش دهد.

### گام ۴: ساخت پک نهایی `.pack.json.gz` (با تجوید و آینهٔ jsDelivr)
```powershell
node scripts/build-surah-pack.mjs --surah=<N> --gzip --golden=content-golden/surah-<N>.golden.json --out-dir=release/packs --mirror-base-url=https://cdn.jsdelivr.net/gh/niniam102030-commits/quran-qasas-journey@master/release/packs
```
این دستور به‌صورت خودکار موارد زیر را در پک و کاتالوگ قرار می‌دهد:
- متن عثمانی + مختصات ۱۵ سطری مصحف مدینه + واحدهای نیم‌صفحه‌ای (با ادغام خودکار تک‌آیهٔ پایانی)
- زمان‌بندی کلمه‌به‌کلمه منشاوی + صرف و ریشهٔ QUL + **احکام تجوید QUL (`tajweed`)** + تشابه درون‌سوره‌ای
- ترجمهٔ طلایی + تقطیع عبارتی + واژه‌نامهٔ کامل (`hasMergedContent: true`)
- امضای قطعی `SHA-256` و به‌روزرسانی `release/packs/packs-catalog.json`

---

## ۳. تست یکپارچه و بررسی نهایی
1. در `src/services/__tests__/surahPackService.test.ts` (یا تست اختصاصی سوره)، نصب پک `.pack.json.gz`، تولید پرسش‌های مراحل ۱ و ۲ (`semanticGen.ts`) و ۳ تا ۸ (`structuralGen.ts`) روی تمام واحدها، بارگذاری تجوید (`loadTajweedData`)، آزمون جامع و حذف بدون آسیب به سورهٔ ۲۸ را بررسی کنید.
2. دستورات زیر را تا سبز شدن کامل اجرا کنید:
   - `node scripts/validate-golden.mjs --surah=<N>`
   - `npm run validate:all`
   - `npm test`
   - `npm run lint`
   - `npm run build`
   - `graphify update .`
3. قبل از `git commit` مطمئن شوید `content-golden/work/` در `git status` نیست. پس از `git push origin master`، ورک‌فلو `.github/workflows/android-apk.yml` فایل‌های `release/packs/*` و APK را به‌صورت خودکار در GitHub Releases منتشر می‌کند.

---

## ۴. دام‌های شناخته‌شده (درس‌آموخته‌ها)
- **تک‌آیهٔ پایانی صفحهٔ آخر**: سورهٔ ۲۹ آیهٔ ۶۹ را در `buildUnitsPlan` به‌طور خودکار در واحد قبلی ادغام کردیم تا واحد تک‌آیه‌ای بدون تنوع سؤال ساخته نشود.
- **تست‌های محیط Node (`vitest`)**: `usePreferencesStore.setActiveSurah` به `window` وابسته است؛ در تست‌های Node برای تغییر سورهٔ فعال باید `localStorage.setItem("active_surah", "<N>")` را هم ستاد کرد.
- **هش `SHA-256` پک‌های قدیمی**: فیلد `tajweed` فقط وقتی وجود دارد وارد محاسبهٔ هش می‌شود تا پک‌های قدیمی (مثل سورهٔ ۱) سازگار بمانند.
- **قطعی موقت `raw.githubusercontent.com`**: `sync-qul-data.mjs` از کش محلی `content-golden/work/quran-morphology.txt` و آینهٔ `cdn.jsdelivr.net` پشتیبانی می‌کند.
