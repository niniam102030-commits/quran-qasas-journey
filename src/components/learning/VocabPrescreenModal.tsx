// src/components/learning/VocabPrescreenModal.tsx
// فلش‌کارت پیش‌غربال واژگان با تأیید دومرحله‌ای (بلدم ← نمایش معنی ← درست گفتم / اشتباه گفتم)
import { useEffect, useRef, useState } from "react";
import { X, CheckCircle2, XCircle, Sparkles, BookOpen } from "lucide-react";
import { ldb, verseKey } from "../../db/learningDb";
import { formatSurahCardKey, getActiveSurahNumber } from "../../config/surahConfig";
import { getMushafFontCssStack } from "../../services/mushafFontService";
import { formatQuranDisplay } from "../../utils/quranDisplay";
import { getMeta, setMeta } from "../../services/metaStore";
import { usePreferencesStore } from "../../store/usePreferencesStore";
import {
  GLOBAL_VOCAB_META_KEY,
  normalizeVocabKey,
  seedGlobalVocabKnown,
  type GlobalVocabRecord,
} from "../../learning/globalVocab";
import {
  selectPrescreenWords,
  applyPrescreenOutcomes,
  type PrescreenWord,
  type PrescreenOutcome,
} from "../../learning/vocabPrescreen";

interface Props {
  unitId: string;
  onClose: () => void;
  onStartStage1: (unitId: string) => void;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFarsi = (n: number | string) => String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);

export default function VocabPrescreenModal({ unitId, onClose, onStartStage1 }: Props) {
  const mushafFont = usePreferencesStore((s) => s.mushafFont);
  const fontStack = getMushafFontCssStack(mushafFont);
  const [words, setWords] = useState<PrescreenWord[]>([]);
  const [loading, setLoading] = useState(true);
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<"prompt" | "confirm">("prompt");
  const [outcomes, setOutcomes] = useState<PrescreenOutcome[]>([]);
  const [savedSummary, setSavedSummary] = useState<{ known: number; keep: number } | null>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [lexRows, allCards, globalVocabMap] = await Promise.all([
          ldb.lexicon.where("unitId").equals(unitId).toArray(),
          ldb.cards.toArray(),
          getMeta<Record<string, GlobalVocabRecord>>(GLOBAL_VOCAB_META_KEY, {}),
        ]);

        // استخراج متن عربی هر wordId از جدول baseVerses (سازگار با قالب s36_w36_001_001 و w28_001_001)
        const parsedMeta = lexRows.map((l) => {
          const match = /(?:^|_)w\d+_(\d+)_(\d+)$/.exec(l.wordId);
          return {
            row: l,
            verse: match ? Number(match[1]) : 1,
            wordIdx: match ? Number(match[2]) : 1,
          };
        });
        const verseNums = [...new Set(parsedMeta.map((p) => p.verse))];
        const surah = getActiveSurahNumber();
        const verses = await Promise.all(verseNums.map((n) => ldb.baseVerses.get(verseKey(surah, n))));
        const wordsByVerse = new Map<number, { i: number; ar: string }[]>();
        for (const v of verses) {
          if (v) {
            wordsByVerse.set(v.n, (v.words as { i: number; ar: string }[] | undefined) ?? []);
          }
        }

        const prescreenCandidates: PrescreenWord[] = parsedMeta
          .map(({ row, verse, wordIdx }) => {
            const ar =
              wordsByVerse.get(verse)?.find((w) => w.i === wordIdx)?.ar ||
              String(row.ar ?? row.gloss ?? "");
            const gloss = String(row.gloss ?? "");
            const meaningFa = String(row.meaningFa ?? gloss);
            return {
              wordId: row.wordId,
              ar,
              gloss,
              meaningFa,
              hard: Boolean(row.hard),
              verse,
            };
          })
          .filter((w) => w.ar.trim().length > 0 && w.meaningFa.trim().length > 0);

        const cardsMap = new Map(allCards.map((c) => [c.key, c]));
        const selected = selectPrescreenWords(prescreenCandidates, cardsMap, 200, surah, globalVocabMap);
        if (active) {
          setWords(selected);
        }
      } catch {
        if (active) setWords([]);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [unitId]);

  const finishAndSave = async (finalOutcomes: PrescreenOutcome[]) => {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      const surah = getActiveSurahNumber();
      const keys = finalOutcomes.map((o) => formatSurahCardKey("w", o.wordId, surah));
      const existingRows = await ldb.cards.bulkGet(keys);
      const existingMap = new Map(
        existingRows.filter((c): c is NonNullable<typeof c> => !!c).map((c) => [c.key, c]),
      );
      const toSave = applyPrescreenOutcomes(finalOutcomes, existingMap, new Date(), surah);
      if (toSave.length > 0) {
        await ldb.cards.bulkPut(toSave);
      }
      const knownIds = new Set(finalOutcomes.filter((o) => o.confirmedKnown).map((o) => o.wordId));
      if (knownIds.size > 0) {
        const globalMap = { ...(await getMeta<Record<string, GlobalVocabRecord>>(GLOBAL_VOCAB_META_KEY, {})) };
        const now = new Date();
        for (const w of words) {
          if (!knownIds.has(w.wordId)) continue;
          const arNorm = normalizeVocabKey(w.ar);
          if (!arNorm) continue;
          globalMap[arNorm] = seedGlobalVocabKnown(globalMap[arNorm], { arNorm, surah, now });
        }
        await setMeta(GLOBAL_VOCAB_META_KEY, globalMap);
      }
      const known = finalOutcomes.filter((o) => o.confirmedKnown).length;
      setSavedSummary({ known, keep: finalOutcomes.length - known });
    } finally {
      savingRef.current = false;
    }
  };

  const recordOutcome = (confirmedKnown: boolean) => {
    if (savingRef.current) return;
    const current = words[index];
    if (!current) return;
    const nextOutcomes = [...outcomes, { wordId: current.wordId, confirmedKnown }];
    setOutcomes(nextOutcomes);
    setStep("prompt");
    if (index + 1 >= words.length) {
      void finishAndSave(nextOutcomes);
    } else {
      setIndex(index + 1);
    }
  };

  const current = words[index];

  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-termeh-card dark:bg-lapis-card w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl border-2 border-[#d4af37]/60 dark:border-lapis-border shadow-2xl p-5 sm:p-6 space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#00A896]" />
            <h3 className="font-black text-base text-slate-900 dark:text-white">انتخاب واژه‌های بلدشده</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 flex items-center justify-center"
            title="بستن"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs font-bold text-slate-500">در حال آماده‌سازی واژگان...</div>
        ) : savedSummary ? (
          <div className="space-y-4 text-center py-2">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Sparkles className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h4 className="font-black text-base text-slate-900 dark:text-white">بررسی واژگان کامل شد</h4>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {toFarsi(savedSummary.known)} واژهٔ بلدشده برای مرور ۱۰ روز دیگر کنار گذاشته شدند؛{" "}
                {toFarsi(savedSummary.keep)} واژه برای یادگیری در مرحلهٔ ۱ باقی ماندند.
              </p>
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartStage1(unitId);
                }}
                className="btn-3d-recite flex-1 min-h-[44px] py-2.5 px-4 text-xs font-black transition-all"
              >
                شروع مرحلهٔ ۱ (واژگان)
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] py-2.5 px-4 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs"
              >
                بستن
              </button>
            </div>
          </div>
        ) : !current ? (
          <div className="space-y-4 text-center py-4">
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
              همهٔ واژگان اصلی این نیم‌صفحه قبلاً ثبت شده‌اند!
            </p>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] w-full py-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs"
            >
              بازگشت
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Progress */}
            <div className="flex items-center justify-between text-xs text-slate-500 font-bold">
              <span>
                واژه {toFarsi(index + 1)} از {toFarsi(words.length)}
              </span>
              <span>آیه {toFarsi(current.verse)}</span>
            </div>

            {/* Word card */}
            <div className="p-6 rounded-3xl bg-gradient-to-b from-[#fffdf7] to-[#f8f2e4] dark:from-[#162032] dark:to-[#1a2639] border-2 border-[#d4af37]/65 dark:border-teal-700/70 text-center space-y-3">
              <div
                className="text-3xl sm:text-4xl text-slate-900 dark:text-white leading-relaxed"
                style={{ fontFamily: fontStack }}
              >
                {formatQuranDisplay(current.ar)}
              </div>
              {step === "confirm" && (
                <div className="pt-3 border-t border-amber-200/80 dark:border-slate-700 space-y-1">
                  <div className="text-sm font-black text-emerald-700 dark:text-emerald-400">{current.gloss}</div>
                  {current.meaningFa !== current.gloss && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{current.meaningFa}</p>
                  )}
                </div>
              )}
            </div>

            {step === "prompt" ? (
              <div className="space-y-2">
                <p className="text-xs text-center text-slate-500 dark:text-slate-400">
                  معنی این واژه را در ذهن مرور کن؛ سپس انتخاب کن:
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setStep("confirm")}
                    className="min-h-[44px] py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 border-b-4 border-emerald-800 active:border-b-0 active:translate-y-0.5 text-white font-black text-xs transition-all"
                  >
                    بلدم (نمایش معنی)
                  </button>
                  <button
                    type="button"
                    onClick={() => recordOutcome(false)}
                    className="min-h-[44px] py-3 px-4 rounded-2xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/60 border-2 border-b-4 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 font-black text-xs transition-all"
                  >
                    بلد نیستم
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-center font-bold text-slate-700 dark:text-slate-200">
                  آیا معنی درست را در ذهن گفته بودی؟
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => recordOutcome(true)}
                    className="min-h-[44px] py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 border-b-4 border-emerald-800 active:border-b-0 active:translate-y-0.5 text-white font-black text-xs flex items-center justify-center gap-1.5 transition-all"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>درست گفتم</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => recordOutcome(false)}
                    className="min-h-[44px] py-3 px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 border-b-4 border-rose-800 active:border-b-0 active:translate-y-0.5 text-white font-black text-xs flex items-center justify-center gap-1.5 transition-all"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>اشتباه گفتم</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
