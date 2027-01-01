// src/components/mushaf/MutashabihatModal.tsx
// مقایسه‌گر تخصصی متشابهات سوره قصص با رنگ‌آمیزی تفاوت‌ها و پخش صوتی منشاوی
import { useEffect, useMemo, useState } from "react";
import { X, GitCompare, Sparkles, Search } from "lucide-react";
import { ldb } from "../../db/learningDb";
import { getActiveSurahNumber } from "../../config/surahConfig";
import { diffVersePair, findMutashabihatPairs, type SimpleVerse } from "../../learning/mutashabihat";
import { getMeta } from "../../services/metaStore";
import { getMushafFontCssStack } from "../../services/mushafFontService";
import { formatQuranDisplay } from "../../utils/quranDisplay";
import { usePreferencesStore } from "../../store/usePreferencesStore";
import VerseAudioPlayer from "../audio/VerseAudioPlayer";

interface Props {
  onClose: () => void;
  initialVerse?: number | null;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFarsi = (n: number | string) => String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);
const toLatinDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String(farsiDigits.indexOf(d))).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

export default function MutashabihatModal({ onClose, initialVerse = null }: Props) {
  const [verses, setVerses] = useState<SimpleVerse[]>([]);
  const [surahNameFa, setSurahNameFa] = useState<string>("سوره قصص");
  const [filterVerse, setFilterVerse] = useState<string>(initialVerse ? String(initialVerse) : "");
  const [loading, setLoading] = useState(true);
  const arabicFontSize = usePreferencesStore((s) => s.arabicFontSize);
  const mushafFont = usePreferencesStore((s) => s.mushafFont);
  const fontStack = getMushafFontCssStack(mushafFont);

  useEffect(() => {
    let active = true;
    const surah = getActiveSurahNumber();
    Promise.all([
      ldb.baseVerses.where("surah").equals(surah).sortBy("n"),
      surah === 28
        ? Promise.resolve("سوره قصص")
        : getMeta<{ nameFa?: string } | null>(`surahPackMeta:${surah}`, null).then(
            (m) => m?.nameFa || `سوره ${toFarsi(surah)}`,
          ),
    ])
      .then(([rows, name]) => {
        if (!active) return;
        setVerses(rows as unknown as SimpleVerse[]);
        setSurahNameFa(name);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const maxVerse = verses.length > 0 ? verses[verses.length - 1].n : 286;
  const byNum = useMemo(() => new Map(verses.map((v) => [v.n, v])), [verses]);
  const allPairs = useMemo(() => findMutashabihatPairs(verses, 0.22, 35), [verses]);

  const filteredPairs = useMemo(() => {
    const q = Number(toLatinDigits(filterVerse.trim()));
    if (!q || !Number.isFinite(q)) return allPairs;
    return allPairs.filter((p) => p.verseA === q || p.verseB === q);
  }, [allPairs, filterVerse]);

  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-termeh-bg dark:bg-lapis-bg flex flex-col overflow-hidden">
      {/* Header */}
      <header className="app-header flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center">
            <GitCompare className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-extrabold text-[#8a5b29] dark:text-amber-400">
              مقایسهٔ آیات مشابه {surahNameFa}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              کلمات مشترک (طلایی) در برابر تفاوت‌های کلیدی (قرمز/آبی)
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center"
          title="بستن"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      {/* Filter Bar */}
      <div className="px-4 py-3 bg-termeh-card dark:bg-lapis-card border-b border-termeh-border dark:border-lapis-border">
        <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[12rem]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              inputMode="numeric"
              value={filterVerse}
              onChange={(e) => setFilterVerse(e.target.value)}
              placeholder={`فیلتر بر اساس شماره آیه (۱ تا ${toFarsi(maxVerse)})...`}
              className="min-h-[44px] w-full pr-9 pl-3 py-2 rounded-2xl bg-termeh-bg dark:bg-lapis-bg text-slate-900 dark:text-slate-100 border border-termeh-border dark:border-lapis-border text-xs"
            />
          </div>
          <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
            {toFarsi(filteredPairs.length)} جفت آیهٔ مشابه یافت شد
          </div>
        </div>
      </div>

      {/* Pairs List */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-3xl mx-auto space-y-4 pb-12">
          {loading ? (
            <div className="py-16 text-center text-slate-500 text-sm flex flex-col items-center gap-2">
              <Sparkles className="w-6 h-6 animate-pulse text-amber-500" />
              <span>در حال بررسی آیات مشابه {surahNameFa}...</span>
            </div>
          ) : filteredPairs.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-sm">
              برای این شماره آیه، آیهٔ مشابه برجسته‌ای یافت نشد. فیلتر را پاک کنید تا همهٔ جفت‌ها نمایش داده شوند.
            </div>
          ) : (
            filteredPairs.map((pair) => {
              const vA = byNum.get(pair.verseA);
              const vB = byNum.get(pair.verseB);
              if (!vA || !vB) return null;
              const diff = diffVersePair(vA, vB);

              return (
                <div
                  key={`${pair.verseA}-${pair.verseB}`}
                  className="app-card p-4 sm:p-5 space-y-4"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-extrabold text-amber-800 dark:text-amber-300">
                      مقایسه آیه {toFarsi(pair.verseA)} و آیه {toFarsi(pair.verseB)}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 font-bold">
                      شباهت: {toFarsi(Math.round(pair.score * 100))}٪
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* Verse A */}
                    <div className="p-3.5 rounded-2xl bg-[#fcf9f2] dark:bg-slate-900 border border-[#e8dfcd] dark:border-slate-800 space-y-2.5">
                      <div className="text-xs font-bold text-rose-700 dark:text-rose-400">
                        آیه {toFarsi(pair.verseA)}
                      </div>
                      <p
                        style={{
                          fontFamily: fontStack,
                          fontSize: `${Math.min(30, arabicFontSize)}px`,
                          lineHeight: 2.3,
                        }}
                        className="text-right"
                      >
                        {diff.wordsA.map((w, idx) => (
                          <span
                            key={idx}
                            className={`inline-block mx-0.5 px-1 rounded-lg ${
                              w.shared
                                ? "bg-amber-200/50 dark:bg-amber-900/40 text-slate-900 dark:text-slate-100"
                                : "bg-rose-100 dark:bg-rose-950/60 text-rose-900 dark:text-rose-200 font-bold"
                            }`}
                          >
                            {formatQuranDisplay(w.ar)}
                          </span>
                        ))}
                      </p>
                      {vA.fa && <p className="text-[11px] text-slate-500 leading-relaxed">{vA.fa}</p>}
                      <VerseAudioPlayer verses={[pair.verseA]} compact />
                    </div>

                    {/* Verse B */}
                    <div className="p-3.5 rounded-2xl bg-[#fcf9f2] dark:bg-slate-900 border border-[#e8dfcd] dark:border-slate-800 space-y-2.5">
                      <div className="text-xs font-bold text-sky-700 dark:text-sky-400">
                        آیه {toFarsi(pair.verseB)}
                      </div>
                      <p
                        style={{
                          fontFamily: fontStack,
                          fontSize: `${Math.min(30, arabicFontSize)}px`,
                          lineHeight: 2.3,
                        }}
                        className="text-right"
                      >
                        {diff.wordsB.map((w, idx) => (
                          <span
                            key={idx}
                            className={`inline-block mx-0.5 px-1 rounded-lg ${
                              w.shared
                                ? "bg-amber-200/50 dark:bg-amber-900/40 text-slate-900 dark:text-slate-100"
                                : "bg-sky-100 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 font-bold"
                            }`}
                          >
                            {formatQuranDisplay(w.ar)}
                          </span>
                        ))}
                      </p>
                      {vB.fa && <p className="text-[11px] text-slate-500 leading-relaxed">{vB.fa}</p>}
                      <VerseAudioPlayer verses={[pair.verseB]} compact />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </main>
    </div>
  );
}
