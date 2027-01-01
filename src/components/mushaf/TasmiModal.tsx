// src/components/mushaf/TasmiModal.tsx
// تسمیع نیم‌صفحه: متن پنهان ← تلاوت از حفظ با ضبط‌کننده موجود ← نمایش متن و علامت‌زدن آیه‌های لغزیده
import { useEffect, useState } from "react";
import { X, Eye, EyeOff, Mic, CheckCircle2, AlertTriangle, Info, Play } from "lucide-react";
import { ldb, verseKey } from "../../db/learningDb";
import { formatSurahCardKey, getActiveSurahNumber } from "../../config/surahConfig";
import { planTasmiCards } from "../../learning/tasmi";
import { getMeta, setMeta } from "../../services/metaStore";
import { scheduleAutoBackup } from "../../services/autoBackupService";
import { getMushafFontCssStack } from "../../services/mushafFontService";
import { formatQuranDisplay } from "../../utils/quranDisplay";
import { getLocalDateIso } from "../../services/profileService";
import { usePreferencesStore } from "../../store/usePreferencesStore";
import SelfReciteRecorder from "../audio/SelfReciteRecorder";

interface Props {
  unitId: string;
  page?: number;
  half?: string;
  verseFrom?: number;
  verseTo?: number;
  onClose: () => void;
  onStartReview: () => void;
}

interface VerseEntry {
  n: number;
  textAr: string;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFarsi = (n: number | string) => String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);

export default function TasmiModal({
  unitId,
  page,
  half,
  verseFrom,
  verseTo,
  onClose,
  onStartReview,
}: Props) {
  const arabicFontSize = usePreferencesStore((s) => s.arabicFontSize);
  const mushafFont = usePreferencesStore((s) => s.mushafFont);
  const fontStack = getMushafFontCssStack(mushafFont);
  const [verses, setVerses] = useState<VerseEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState<"recite" | "evaluate" | "done">("recite");
  const [slipped, setSlipped] = useState<Set<number>>(new Set());
  const [savedCounts, setSavedCounts] = useState<{ clean: number; slipped: number } | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const chunks = await ldb.chunks.where("unitId").equals(unitId).toArray();
        let nums = [...new Set(chunks.map((c) => c.verse))].sort((a, b) => a - b);
        if (nums.length === 0 && verseFrom && verseTo) {
          nums = Array.from({ length: verseTo - verseFrom + 1 }, (_, i) => verseFrom + i);
        }
        const surah = getActiveSurahNumber();
        const rows = await Promise.all(nums.map((n) => ldb.baseVerses.get(verseKey(surah, n))));
        const loaded: VerseEntry[] = rows
          .filter((r): r is NonNullable<typeof r> => !!r)
          .map((r) => {
            const words = (r.words as { ar: string }[] | undefined) ?? [];
            const textAr =
              String(r.ar ?? r.textAr ?? "").trim() || words.map((w) => w.ar).join(" ").trim();
            return { n: r.n, textAr };
          })
          .filter((v) => v.textAr.length > 0);
        if (active) {
          setVerses(loaded);
        }
      } catch {
        if (active) setVerses([]);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [unitId, verseFrom, verseTo]);

  const toggleSlipped = (verseNum: number) => {
    setSlipped((prev) => {
      const next = new Set(prev);
      if (next.has(verseNum)) next.delete(verseNum);
      else next.add(verseNum);
      return next;
    });
  };

  const handleSave = async () => {
    if (saving || verses.length === 0) return;
    setSaving(true);
    try {
      const surah = getActiveSurahNumber();
      const verseNums = verses.map((v) => v.n);
      const allKeys = [
        ...verseNums.flatMap((v) => [
          formatSurahCardKey("vr", v, surah),
          formatSurahCardKey("sq", v, surah),
          formatSurahCardKey("vt", v, surah),
          formatSurahCardKey("vn", v, surah),
        ]),
        formatSurahCardKey("pg", unitId, surah),
      ];
      const existingRows = await ldb.cards.bulkGet(allKeys);
      const existingCards = new Map(
        existingRows.filter((c): c is NonNullable<typeof c> => !!c).map((c) => [c.key, c]),
      );
      const now = new Date();
      const toSave = planTasmiCards({
        verses: verseNums,
        slippedVerses: slipped,
        existingCards,
        unitId,
        surahNumber: surah,
        now,
      });
      if (toSave.length > 0) {
        await ldb.cards.bulkPut(toSave);
      }
      // ثبت در tasmiiLog برای برنامه امروز (U1)، مأموریت روزانه (G3) و شاخص دقت لفظی (L4)
      const prevLog = await getMeta<
        { at: number; dateIso: string; unitId: string; total: number; slipped: number }[]
      >("tasmiiLog", []);
      const nextLog = [
        ...prevLog,
        {
          at: now.getTime(),
          dateIso: getLocalDateIso(now),
          unitId,
          total: verseNums.length,
          slipped: slipped.size,
        },
      ].slice(-200);
      await setMeta("tasmiiLog", nextLog);
      scheduleAutoBackup();

      setSavedCounts({ clean: verseNums.length - slipped.size, slipped: slipped.size });
      setStep("done");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-termeh-bg dark:bg-lapis-bg overflow-y-auto">
      <div className="max-w-2xl mx-auto p-4 sm:p-5 space-y-4 pb-16">
        {/* Header */}
        <header className="flex items-center justify-between gap-2 pb-3 border-b border-brand-recite/25">
          <div className="flex items-center gap-2.5">
            <div className="w-11 h-11 rounded-2xl bg-brand-recite text-white flex items-center justify-center shadow-sm shrink-0">
              <Mic className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-black text-base text-slate-900 dark:text-white">
                ازبرخوانی نیم‌صفحه{" "}
                {page
                  ? `— صفحه ${toFarsi(page)}${half === "a" ? " (نیمه اول)" : half === "b" ? " (نیمه دوم)" : ""}`
                  : ""}
              </h2>
              {verses.length > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  آیات {toFarsi(verses[0].n)} تا {toFarsi(verses[verses.length - 1].n)}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2.5 rounded-2xl bg-termeh-card dark:bg-lapis-card border border-termeh-border dark:border-lapis-border text-slate-600 dark:text-slate-300 flex items-center justify-center"
            title="بستن"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Explicit disclaimer */}
        <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2 leading-relaxed">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            ازبرخوانی و آزمون میانبر «گذراندن مراحل» را ثبت می‌کنند و جایگزین دقت حرف‌به‌حرف در تلاوت نیستند.
          </span>
        </div>

        {loading ? (
          <div className="py-16 text-center text-sm font-bold text-slate-500">در حال بارگذاری آیات...</div>
        ) : verses.length === 0 ? (
          <div className="recite-surface p-6 text-center space-y-3">
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
              آیه‌ای برای این نیم‌صفحه پیدا نشد.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="btn-3d-recite min-h-[44px] py-2.5 px-5 text-xs"
            >
              بازگشت
            </button>
          </div>
        ) : step === "recite" ? (
          <div className="space-y-4">
            <div className="recite-surface p-6 border-dashed border-brand-recite/45 text-center space-y-2.5">
              <EyeOff className="w-8 h-8 mx-auto text-brand-recite" />
              <h3 className="font-black text-sm sm:text-base text-slate-800 dark:text-slate-100">
                متن نیم‌صفحه پنهان است
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                این نیم‌صفحه را از حفظ تلاوت کن (در صورت تمایل با ضبط‌کننده زیر صدایت را ضبط و گوش کن)؛ سپس متن را آشکار کن و آیه‌هایی را که لغزش داشتی علامت بزن.
              </p>
            </div>

            <SelfReciteRecorder />

            <button
              type="button"
              onClick={() => setStep("evaluate")}
              className="btn-3d-recite w-full min-h-[48px] py-3.5 px-6 text-sm flex items-center justify-center gap-2"
            >
              <Eye className="w-4 h-4" />
              <span>نمایش متن و بررسی حفظ خودت</span>
            </button>
          </div>
        ) : step === "evaluate" ? (
          <div className="space-y-4">
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
              روی هر آیه‌ای که در تلاوت لغزش یا توقف داشتی ضربه بزن تا برای مرور امروز علامت بخورد:
            </p>

            <div className="space-y-2.5">
              {verses.map((v) => {
                const isSlipped = slipped.has(v.n);
                return (
                  <button
                    key={v.n}
                    type="button"
                    onClick={() => toggleSlipped(v.n)}
                    className={`min-h-[44px] w-full p-4 rounded-2xl border-2 text-right transition-all space-y-2 ${
                      isSlipped
                        ? "bg-rose-50 dark:bg-rose-950/40 border-rose-400 dark:border-rose-700"
                        : "bg-termeh-card dark:bg-lapis-card border-emerald-300/80 dark:border-emerald-800/70 hover:border-amber-400"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-extrabold">
                      <span className="text-slate-500 dark:text-slate-400">آیه {toFarsi(v.n)}</span>
                      {isSlipped ? (
                        <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          لغزش داشتم (مرور امروز)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          سالم خواندم
                        </span>
                      )}
                    </div>
                    <p
                      className="text-slate-900 dark:text-slate-100 leading-loose"
                      style={{
                        fontFamily: fontStack,
                        fontSize: `${arabicFontSize}px`,
                      }}
                    >
                      {formatQuranDisplay(v.textAr)}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="btn-3d-success flex-1 min-h-[48px] py-3.5 px-5 disabled:opacity-60 text-sm"
              >
                {saving ? "در حال ثبت..." : `ثبت نتیجهٔ ازبرخوانی (${toFarsi(slipped.size)} آیه لغزیده)`}
              </button>
              <button
                type="button"
                onClick={() => setStep("recite")}
                className="min-h-[48px] py-3.5 px-4 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs"
              >
                بازگشت
              </button>
            </div>
          </div>
        ) : (
          <div className="recite-surface p-6 text-center space-y-4 shadow-lg">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <h3 className="font-black text-lg text-slate-900 dark:text-white">نتیجهٔ ازبرخوانی ثبت شد</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {toFarsi(savedCounts?.clean ?? 0)} آیهٔ سالم کارت مرور هوشمند (۱۷ روزه برای حفظ و توالی، ۷ روزه برای ترجمه و شماره) گرفتند
                {savedCounts && savedCounts.slipped > 0
                  ? ` و ${toFarsi(savedCounts.slipped)} آیهٔ لغزیده برای مرور امروز در صف قرار گرفتند.`
                  : " و همهٔ آیات بدون لغزش ثبت شدند."}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              {savedCounts && savedCounts.slipped > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartReview();
                  }}
                  className="btn-3d-amber flex-1 min-h-[44px] py-3 px-4 text-xs flex items-center justify-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5 fill-white" />
                  <span>مرور آیه‌های لغزیده</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="btn-3d-recite flex-1 min-h-[44px] py-3 px-4 text-xs"
              >
                بازگشت به نقشه
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
