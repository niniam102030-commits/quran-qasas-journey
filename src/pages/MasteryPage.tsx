// src/pages/MasteryPage.tsx
import { useState, useEffect, useMemo } from "react";
import { Star, ChevronRight, AlertTriangle, Sparkles, CheckCircle2, CalendarDays, Wrench, GitCompare, Sprout, Leaf, TreeDeciduous, Apple, Target } from "lucide-react";
import { ldb, type StoredCard, type UnitProgressRow, type AttemptRow, type LexiconRow } from "../db/learningDb";
import { isGoldenVerse, skillLevel } from "../learning/mastery";
import { isDue } from "../learning/cardScheduler";
import { buildReviewForecast, findNearGoldenVerses } from "../learning/forecast";
import { buildReviewHeatmap } from "../learning/heatmap";
import { gardenState } from "../learning/garden";
import { precisionIndex } from "../learning/precision";
import type { ExamLogEntry } from "../learning/examEngine";
import { loadFsrsTuningFromMeta } from "../services/fsrsTuningService";
import { getMeta } from "../services/metaStore";
import type { SurahPackMeta } from "../services/surahPackService";
import { ACTIVE_SURAH, formatSurahCardKey } from "../config/surahConfig";
import { usePreferencesStore } from "../store/usePreferencesStore";

interface Props {
  onBack: () => void;
  onSelectUnit?: (unitId: string) => void;
  onStartRemedial?: (tag?: string | null) => void;
  onOpenMutashabihat?: (verse?: number | null) => void;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
function toFarsiNum(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);
}

const CONFUSION_LABELS: Record<string, string> = {
  false_friend: "کلمات شبیه‌به‌هم با معنای متفاوت",
  neighbor_verse: "اشتباه‌گرفتن با آیات قبل و بعد",
  neighbor_word: "اشتباه‌گرفتن با کلمات کنار هم",
  adjacent_number: "اشتباه در شمارهٔ آیات نزدیک",
  similar_verse: "آیات مشابه در سوره",
  same_root: "کلمات هم‌ریشه",
  exam_conj: "حروف ربط (و، ف، ثم) در آزمون رسمی",
  exam_irab_waqf: "حرکت آخر و وقف در آزمون رسمی",
  exam_lafz_mana: "کلمات و معنا در آزمون رسمی",
  random: "سایر اشتباهات گزینه‌ای",
};

interface UnitDisplayRow extends UnitProgressRow {
  page?: number;
  half?: string;
  verseFrom?: number;
  verseTo?: number;
}

export default function MasteryPage({ onBack, onSelectUnit, onStartRemedial, onOpenMutashabihat }: Props) {
  const activeSurah = usePreferencesStore((s) => s.activeSurah);
  const [surahMeta, setSurahMeta] = useState<{ nameFa: string; verseCount: number }>({
    nameFa: "سوره قصص",
    verseCount: ACTIVE_SURAH.verseCount,
  });
  const [cardsMap, setCardsMap] = useState<Map<string, StoredCard>>(new Map());
  const [allCardsList, setAllCardsList] = useState<StoredCard[]>([]);
  const [allAttempts, setAllAttempts] = useState<AttemptRow[]>([]);
  const [allLexicon, setAllLexicon] = useState<LexiconRow[]>([]);
  const [unitProgress, setUnitProgress] = useState<UnitDisplayRow[]>([]);
  const [confusions, setConfusions] = useState<{ tag: string; count: number }[]>([]);
  const [tasmiLog, setTasmiLog] = useState<{ slipped: number; total: number; at: number }[]>([]);
  const [verifierLog, setVerifierLog] = useState<{ accuracy: number; at: number }[]>([]);
  const [examLog, setExamLog] = useState<ExamLogEntry[]>([]);
  const [fsrsPersonalized, setFsrsPersonalized] = useState<boolean>(false);
  const [selectedVerse, setSelectedVerse] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<"verses" | "stats" | "weaknesses">("verses");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      try {
        const [allCards, prog, allConfusions, attemptsList, lexRows, savedTasmi, savedVerifier, savedExams, fsrsRes] = await Promise.all([
          ldb.cards.toArray(),
          ldb.unitProgress.toArray(),
          ldb.confusions.toArray(),
          ldb.attempts.toArray(),
          ldb.lexicon.toArray(),
          getMeta<{ slipped: number; total: number; at: number }[]>("tasmiiLog", []),
          getMeta<{ accuracy: number; at: number }[]>("precisionLog", []),
          getMeta<ExamLogEntry[]>("examLog", []),
          loadFsrsTuningFromMeta(),
        ]);

        const map = new Map<string, StoredCard>();
        allCards.forEach((c) => map.set(c.key, c));
        setCardsMap(map);
        setAllCardsList(allCards);
        setAllAttempts(attemptsList);
        setAllLexicon(lexRows);
        setTasmiLog(savedTasmi);
        setVerifierLog(savedVerifier);
        setExamLog(savedExams);
        setFsrsPersonalized(fsrsRes.personalized);

        let orderById = new Map<string, number>();
        let infoById = new Map<string, { page: number; half: string; verseFrom: number; verseTo: number }>();
        if (activeSurah === 28) {
          setSurahMeta({ nameFa: "سوره قصص", verseCount: ACTIVE_SURAH.verseCount });
          try {
            const manifestRes = await fetch(`${import.meta.env.BASE_URL || "/"}content/manifest.json`);
            if (manifestRes.ok) {
              const manifest = (await manifestRes.json()) as {
                units: { id: string; order: number; page: number; half: string; verseFrom: number; verseTo: number }[];
              };
              orderById = new Map(manifest.units.map((u) => [u.id, u.order]));
              infoById = new Map(manifest.units.map((u) => [u.id, u]));
            }
          } catch {
            // fallback to unitId ordering
          }
        } else {
          const packMeta = await getMeta<SurahPackMeta | null>(`surahPackMeta:${activeSurah}`, null);
          setSurahMeta({
            nameFa: packMeta?.nameFa || `سوره ${toFarsiNum(activeSurah)}`,
            verseCount: packMeta?.verses ?? 0,
          });
          const packUnits = packMeta?.units ?? [];
          orderById = new Map(packUnits.map((u, idx) => [u.id, u.order ?? idx + 1]));
          infoById = new Map(packUnits.map((u) => [u.id, u]));
        }

        const scopedProg =
          infoById.size > 0
            ? prog.filter((u) => infoById.has(u.unitId))
            : prog.filter((u) => (activeSurah === 28 ? !/^s\d+_/.test(u.unitId) : u.unitId.startsWith(`s${activeSurah}_`)));

        const sortedProg: UnitDisplayRow[] = scopedProg
          .slice()
          .sort(
            (a, b) =>
              (orderById.get(a.unitId) ?? Number.MAX_SAFE_INTEGER) -
                (orderById.get(b.unitId) ?? Number.MAX_SAFE_INTEGER) ||
              a.unitId.localeCompare(b.unitId),
          )
          .map((u) => ({ ...u, ...infoById.get(u.unitId) }));
        setUnitProgress(sortedProg);

        // Aggregate top confusions
        const counts = new Map<string, number>();
        for (const cf of allConfusions) {
          const tag = cf.chosenTag || "random";
          counts.set(tag, (counts.get(tag) || 0) + 1);
        }
        const sortedConfusions = [...counts.entries()]
          .map(([tag, count]) => ({ tag, count }))
          .sort((a, b) => b.count - a.count);
        setConfusions(sortedConfusions);
      } catch (e) {
        console.error("Failed to load mastery data:", e);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [activeSurah]);

  const allVerses = useMemo(
    () => Array.from({ length: surahMeta.verseCount }, (_, i) => i + 1),
    [surahMeta.verseCount],
  );
  const isVerseGoldenForActive = (vNum: number) =>
    activeSurah === 28
      ? isGoldenVerse(vNum, cardsMap)
      : (["vr", "vt", "vn", "sq"] as const).every(
          (k) => skillLevel(cardsMap.get(formatSurahCardKey(k, vNum, activeSurah))) >= 3,
        );
  const totalGoldenVerses = allVerses.filter((v) => isVerseGoldenForActive(v)).length;
  const forecast = useMemo(() => buildReviewForecast(allCardsList), [allCardsList]);
  const maxForecast = Math.max(1, ...forecast.map((d) => d.dueCount));
  const nearGolden = useMemo(() => {
    if (activeSurah === 28) return findNearGoldenVerses(cardsMap, surahMeta.verseCount);
    const skills = ["vr", "vt", "vn", "sq"] as const;
    return allVerses
      .map((v) => {
        const missing = skills.filter((s) => skillLevel(cardsMap.get(formatSurahCardKey(s, v, activeSurah))) < 3);
        const level3Count = 4 - missing.length;
        return { verse: v, level3Count, missingSkills: [...missing] };
      })
      .filter((x) => x.level3Count >= 2 && x.level3Count < 4)
      .sort((a, b) => b.level3Count - a.level3Count || a.verse - b.verse);
  }, [activeSurah, allVerses, cardsMap, surahMeta.verseCount]);
  const heatmap = useMemo(() => buildReviewHeatmap(allAttempts, 84), [allAttempts]);
  const precision = useMemo(() => {
    const testOutAttempts = allAttempts
      .filter((a) => a.sessionType === "TESTOUT")
      .slice(-50);
    const testOutRatios =
      testOutAttempts.length > 0
        ? [testOutAttempts.filter((a) => a.correct).length / testOutAttempts.length]
        : [];
    return precisionIndex({
      tasmi: tasmiLog,
      testOutRatios,
      verifier: verifierLog,
      examScores: examLog.map((e) => ({ score: e.score, at: e.at })),
    });
  }, [allAttempts, tasmiLog, verifierLog, examLog]);

  if (loading) {
    return (
      <div dir="rtl" className="min-h-screen bg-termeh-bg dark:bg-lapis-bg flex flex-col items-center justify-center gap-3 text-brand-amber">
        <Sparkles className="w-8 h-8 animate-pulse" />
        <span className="text-sm font-medium">در حال تحلیل وضعیت تسلط...</span>
      </div>
    );
  }

  const surahMasteryPct = Math.round((totalGoldenVerses / Math.max(1, surahMeta.verseCount)) * 100);

  return (
    <div dir="rtl" className="min-h-screen islamic-bg bg-termeh-bg dark:bg-lapis-bg text-slate-900 dark:text-slate-100 pb-24 select-none">
      {/* هدر یکپارچه */}
      <header className="app-header rose-header-motif">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-transform flex items-center justify-center"
              title="بازگشت"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
            <h1 className="text-sm sm:text-base font-black text-slate-800 dark:text-slate-100 truncate">
              تسلط بر {surahMeta.nameFa}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 bg-amber-100/80 dark:bg-amber-950/60 px-3 py-1 rounded-full border border-amber-300/70 dark:border-amber-800/60 text-amber-900 dark:text-amber-300 font-bold text-xs shrink-0">
            <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
            <span>{toFarsiNum(totalGoldenVerses)} / {toFarsiNum(surahMeta.verseCount)}</span>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto p-4 sm:p-5 space-y-5">
        {/* کارت خلاصه ۳ شاخص کلیدی */}
        <section className="app-card tazhib-frame p-4 sm:p-5 space-y-3">
          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="p-3 rounded-2xl bg-brand-primary/10 border border-brand-primary/20">
              <div className="text-xl sm:text-2xl font-black text-brand-primaryDark dark:text-brand-primary">
                {toFarsiNum(surahMasteryPct)}٪
              </div>
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mt-0.5">
                تسلط کل سوره
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20">
              <div className="text-xl sm:text-2xl font-black text-amber-700 dark:text-amber-300">
                {toFarsiNum(totalGoldenVerses)}
              </div>
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mt-0.5">
                آیهٔ طلایی
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
              <div className="text-xl sm:text-2xl font-black text-emerald-700 dark:text-emerald-300">
                {precision.score !== null ? `${toFarsiNum(precision.score)}٪` : "—"}
              </div>
              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mt-0.5">
                دقت لفظی
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
            آیه‌ای طلایی است که هر ۴ مهارت (بازیابی متن، ترجمه، شماره آیه و تسلسل بعد) در سطح ۳ پایدار باشند.
          </p>
        </section>

        {/* کنترل تب‌بندی ۳گانه */}
        <div className="segmented-track" role="tablist" aria-label="بخش‌های تسلط">
          {(
            [
              { id: "verses" as const, label: "آیات و باغ" },
              { id: "stats" as const, label: "آمار و روند" },
              { id: "weaknesses" as const, label: "نقاط ضعف و واحدها" },
            ]
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] segmented-pill ${
                  active
                    ? "bg-termeh-card dark:bg-lapis-card text-brand-primaryDark dark:text-brand-primary shadow-sm"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* تب ۱: آیات و باغ حفظ */}
        {activeTab === "verses" && (
          <div className="space-y-5">
            {/* Verses Grid */}
            <section className="app-card p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-sm text-slate-700 dark:text-slate-200">
                  جدول پیشرفت آیات
                </h3>
                <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400" /> طلایی
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" /> پایدار
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-200 dark:bg-slate-700" /> در حال یادگیری
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-7 sm:grid-cols-11 gap-1.5 pt-1">
                {allVerses.map((vNum) => {
                  const golden = isVerseGoldenForActive(vNum);
                  const vrLvl = skillLevel(cardsMap.get(formatSurahCardKey("vr", vNum, activeSurah)));
                  const vtLvl = skillLevel(cardsMap.get(formatSurahCardKey("vt", vNum, activeSurah)));
                  const avgLvl = (vrLvl + vtLvl) / 2;

                  return (
                    <button
                      key={vNum}
                      type="button"
                      onClick={() => setSelectedVerse(selectedVerse === vNum ? null : vNum)}
                      className={`min-h-[44px] relative flex flex-col items-center justify-center py-2 px-1 rounded-xl font-bold text-xs transition-all active:scale-95 ${
                        selectedVerse === vNum ? "ring-2 ring-brand-primary" : ""
                      } ${
                        golden
                          ? "bg-amber-400 text-amber-950 shadow-sm"
                          : avgLvl >= 2
                          ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-800"
                          : avgLvl >= 1
                          ? "bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-900"
                          : "bg-termeh-bg dark:bg-lapis-bg text-slate-400 border border-termeh-border/60 dark:border-lapis-border/60"
                      }`}
                    >
                      <span>{toFarsiNum(vNum)}</span>
                      {golden && (
                        <Star className="w-2.5 h-2.5 fill-amber-900 text-amber-900 absolute top-0.5 right-0.5" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Selected Verse Detail Drawer */}
              {selectedVerse && (
                <div className="mt-3 p-4 rounded-2xl bg-amber-50/80 dark:bg-lapis-bg/80 border border-amber-200/80 dark:border-lapis-border text-xs space-y-2.5">
                  <div className="flex items-center justify-between font-bold text-amber-900 dark:text-amber-300">
                    <span>وضعیت مهارت‌های آیه {toFarsiNum(selectedVerse)}:</span>
                    <div className="flex items-center gap-2">
                      {onOpenMutashabihat && (
                        <button
                          type="button"
                          onClick={() => onOpenMutashabihat(selectedVerse)}
                          className="min-h-[44px] px-2.5 py-1 rounded-xl bg-amber-200/70 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 flex items-center gap-1 hover:bg-amber-200 transition-colors"
                        >
                          <GitCompare className="w-3 h-3" />
                          <span>آیات مشابه</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedVerse(null)}
                        className="min-h-[44px] text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 px-1"
                      >
                        بستن
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { key: formatSurahCardKey("vr", selectedVerse, activeSurah), label: "بازیابی متن" },
                      { key: formatSurahCardKey("vt", selectedVerse, activeSurah), label: "ترجمه" },
                      { key: formatSurahCardKey("vn", selectedVerse, activeSurah), label: "شماره آیه" },
                      { key: formatSurahCardKey("sq", selectedVerse, activeSurah), label: "تسلسل بعد" },
                    ].map((item) => {
                      const card = cardsMap.get(item.key);
                      const lvl = skillLevel(card);
                      return (
                        <div
                          key={item.key}
                          className="p-2.5 rounded-xl bg-termeh-card dark:bg-lapis-card border border-termeh-border/60 dark:border-lapis-border/60 text-center space-y-0.5"
                        >
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">{item.label}</div>
                          <div
                            className={`font-bold ${
                              lvl === 3
                                ? "text-amber-600 dark:text-amber-400"
                                : lvl >= 1
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-slate-400"
                            }`}
                          >
                            سطح {toFarsiNum(lvl)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* باغ حفظ من (G4) */}
            {(() => {
              const now = new Date();
              const lexByUnit = new Map<string, string[]>();
              for (const l of allLexicon) {
                const arr = lexByUnit.get(l.unitId) ?? [];
                arr.push(l.wordId);
                lexByUnit.set(l.unitId, arr);
              }

              const plantInputs = unitProgress.map((u) => {
                const passedCount = Object.values(u.stagePassed || {}).filter(Boolean).length;
                const unitKeys: string[] = [formatSurahCardKey("pg", u.unitId, activeSurah)];
                for (const wId of lexByUnit.get(u.unitId) ?? []) {
                  unitKeys.push(formatSurahCardKey("w", wId, activeSurah));
                }
                if (u.verseFrom && u.verseTo) {
                  for (let v = u.verseFrom; v <= u.verseTo; v++) {
                    unitKeys.push(
                      formatSurahCardKey("vr", v, activeSurah),
                      formatSurahCardKey("vt", v, activeSurah),
                      formatSurahCardKey("vn", v, activeSurah),
                      formatSurahCardKey("sq", v, activeSurah),
                    );
                  }
                }
                let totalCards = 0;
                let dueCards = 0;
                for (const k of unitKeys) {
                  const c = cardsMap.get(k);
                  if (c && c.state !== 0) {
                    totalCards++;
                    if (isDue(c, now)) dueCards++;
                  }
                }
                return {
                  unitId: u.unitId,
                  stagePassedCount: passedCount,
                  mastered: Boolean(u.mastered),
                  dueCards,
                  totalCards,
                };
              });

              const plants = gardenState(plantInputs);
              const masteredCount = plants.filter((p) => p.stage === 4).length;
              const wiltedCount = plants.filter((p) => p.wilted).length;

              return (
                <section className="app-card p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold text-sm text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <TreeDeciduous className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>باغ حفظ من</span>
                    </h3>
                    <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-2">
                      <span>{toFarsiNum(masteredCount)} درخت بارور از {toFarsiNum(plants.length || 22)}</span>
                      {wiltedCount > 0 && (
                        <span className="text-amber-700 dark:text-amber-400">
                          • {toFarsiNum(wiltedCount)} تشنهٔ مرور
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-5 sm:grid-cols-6 gap-2 pt-1">
                    {plants.map((plant, idx) => {
                      const u = unitProgress[idx];
                      const IconComp =
                        plant.stage === 4
                          ? Apple
                          : plant.stage === 3
                          ? TreeDeciduous
                          : plant.stage === 2
                          ? Leaf
                          : Sprout;
                      const stageStyle = plant.wilted
                        ? "opacity-60 bg-stone-100 dark:bg-stone-900/60 border-stone-300 dark:border-stone-700 text-amber-800 dark:text-stone-400"
                        : plant.stage === 4
                        ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-400 text-emerald-600 dark:text-emerald-400"
                        : plant.stage === 3
                        ? "bg-teal-50 dark:bg-teal-950/40 border-teal-300 text-teal-600 dark:text-teal-400"
                        : plant.stage >= 1
                        ? "bg-lime-50 dark:bg-lime-950/30 border-lime-300 text-lime-600 dark:text-lime-400"
                        : "bg-termeh-bg dark:bg-lapis-bg border-termeh-border/70 dark:border-lapis-border/60 text-slate-400";

                      return (
                        <button
                          key={plant.unitId}
                          type="button"
                          onClick={() => onSelectUnit?.(plant.unitId)}
                          className={`min-h-[44px] min-w-[44px] p-2 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all hover:scale-105 ${stageStyle} ${
                            !plant.wilted && plant.stage >= 1 ? "garden-plant-active" : ""
                          }`}
                          title={`نیم‌صفحه ${toFarsiNum(idx + 1)} — مرحله رشد ${toFarsiNum(plant.stage)}${plant.wilted ? " (تشنهٔ مرور)" : ""}`}
                        >
                          <IconComp className="w-5 h-5" />
                          <span className="text-[10px] font-bold">
                            {u?.page ? `${toFarsiNum(u.page)}${u.half === "a" ? "الف" : "ب"}` : toFarsiNum(idx + 1)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })()}
          </div>
        )}

        {/* تب ۲: آمار و روند */}
        {activeTab === "stats" && (
          <div className="space-y-5">
            {/* Review Activity Heatmap (84 days / 12 weeks) */}
            <section className="app-card p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-sm text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <CalendarDays className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>نقشه حرارتی مرور (۱۲ هفته اخیر)</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {toFarsiNum(heatmap.activeDays)} روز فعال • {toFarsiNum(heatmap.totalAttempts)} پاسخ • بهترین پیوستگی: {toFarsiNum(heatmap.longestStreak)} روز
                  </p>
                </div>
                <div className="flex items-center gap-1 text-[10px] text-slate-500">
                  <span>کم</span>
                  <span className="w-3 h-3 rounded-sm bg-slate-100 dark:bg-slate-800" />
                  <span className="w-3 h-3 rounded-sm bg-emerald-200 dark:bg-emerald-900/70" />
                  <span className="w-3 h-3 rounded-sm bg-emerald-400 dark:bg-emerald-700" />
                  <span className="w-3 h-3 rounded-sm bg-emerald-500 dark:bg-emerald-500" />
                  <span className="w-3 h-3 rounded-sm bg-emerald-700 dark:bg-emerald-400" />
                  <span>زیاد</span>
                </div>
              </div>

              <div className="grid grid-rows-7 grid-flow-col gap-1.5 pt-1" dir="ltr">
                {heatmap.cells.map((cell) => {
                  const color =
                    cell.level === 0
                      ? "bg-slate-100 dark:bg-slate-800/80"
                      : cell.level === 1
                      ? "bg-emerald-200 dark:bg-emerald-900/70"
                      : cell.level === 2
                      ? "bg-emerald-400 dark:bg-emerald-700"
                      : cell.level === 3
                      ? "bg-emerald-500 dark:bg-emerald-500"
                      : "bg-emerald-700 dark:bg-emerald-400";
                  return (
                    <div
                      key={cell.date}
                      title={`${toFarsiNum(cell.date)}: ${toFarsiNum(cell.count)} تمرین${cell.count > 0 ? ` (دقت ${toFarsiNum(cell.accuracy)}٪)` : ""}`}
                      className={`aspect-square rounded-[4px] ${color} transition-transform hover:scale-110`}
                    />
                  );
                })}
              </div>
            </section>

            {/* شاخص دقت لفظی (L4) */}
            <section className="app-card p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-sm text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Target className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>شاخص دقت لفظی</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    میانگین وزن‌دار ازبرخوانی، آزمون میانبر، بررسی تلاوت و آزمون رسمی
                  </p>
                </div>
                <div className="px-3.5 py-2 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-center">
                  <div className="text-xl font-black text-emerald-700 dark:text-emerald-300">
                    {precision.score !== null ? `${toFarsiNum(precision.score)}٪` : "—"}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                <div className="p-2.5 rounded-2xl bg-termeh-bg dark:bg-lapis-bg border border-termeh-border/70 dark:border-lapis-border/60">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">ازبرخوانی</div>
                  <div className="font-black text-slate-800 dark:text-slate-100 mt-0.5">
                    {precision.tasmiAvg !== null ? `${toFarsiNum(precision.tasmiAvg)}٪` : "ثبت نشده"}
                  </div>
                </div>
                <div className="p-2.5 rounded-2xl bg-termeh-bg dark:bg-lapis-bg border border-termeh-border/70 dark:border-lapis-border/60">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">آزمون میانبر</div>
                  <div className="font-black text-slate-800 dark:text-slate-100 mt-0.5">
                    {precision.testOutAvg !== null ? `${toFarsiNum(precision.testOutAvg)}٪` : "ثبت نشده"}
                  </div>
                </div>
                <div className="p-2.5 rounded-2xl bg-termeh-bg dark:bg-lapis-bg border border-termeh-border/70 dark:border-lapis-border/60">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">بررسی تلاوت</div>
                  <div className="font-black text-slate-800 dark:text-slate-100 mt-0.5">
                    {precision.verifierAvg !== null ? `${toFarsiNum(precision.verifierAvg)}٪` : "ثبت نشده"}
                  </div>
                </div>
                <div className="p-2.5 rounded-2xl bg-termeh-bg dark:bg-lapis-bg border border-termeh-border/70 dark:border-lapis-border/60">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">آزمون رسمی</div>
                  <div className="font-black text-slate-800 dark:text-slate-100 mt-0.5">
                    {precision.examAvg != null ? `${toFarsiNum(precision.examAvg)}٪` : "ثبت نشده"}
                  </div>
                </div>
              </div>

              {precision.trend.length >= 2 && (
                <div className="p-2.5 rounded-2xl bg-termeh-bg dark:bg-lapis-bg border border-termeh-border/60 dark:border-lapis-border/60">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mb-1">روند تغییرات اخیر</div>
                  <svg viewBox="0 0 240 60" className="w-full h-14 overflow-visible" aria-label="نمودار روند دقت لفظی">
                    <polyline
                      fill="none"
                      stroke="#059669"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={precision.trend
                        .map((val, idx) => {
                          const x = (idx / (precision.trend.length - 1)) * 224 + 8;
                          const y = 52 - (val / 100) * 44;
                          return `${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(" ")}
                    />
                    {precision.trend.map((val, idx) => {
                      const x = (idx / (precision.trend.length - 1)) * 224 + 8;
                      const y = 52 - (val / 100) * 44;
                      return (
                        <circle key={idx} cx={x} cy={y} r="3" fill="#10b981" />
                      );
                    })}
                  </svg>
                </div>
              )}

              <div className="pt-2 border-t border-termeh-border/60 dark:border-lapis-border/50 text-xs font-bold text-brand-primaryDark dark:text-brand-primary">
                {fsrsPersonalized ? "زمان‌بندی مرور هوشمند شخصی‌سازی‌شده فعال است" : "زمان‌بندی استاندارد مرور هوشمند"}
              </div>
            </section>

            {/* 7-Day FSRS Forecast & Near-Golden Verses */}
            <section className="app-card p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-bold text-sm text-slate-700 dark:text-slate-200">
                  <CalendarDays className="w-4 h-4 text-amber-600" />
                  <span>پیش‌بینی مرورهای ۷ روز آینده</span>
                </div>
                <span className="text-[11px] text-slate-500">
                  مجموع: {toFarsiNum(forecast.reduce((a, b) => a + b.dueCount, 0))} کارت
                </span>
              </div>

              <div className="grid grid-cols-7 gap-1.5 items-end h-28 pt-2">
                {forecast.map((day) => {
                  const heightPct = day.dueCount === 0 ? 6 : Math.max(18, Math.round((day.dueCount / maxForecast) * 100));
                  return (
                    <div key={day.dayOffset} className="flex flex-col items-center gap-1.5 h-full justify-end">
                      <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">
                        {toFarsiNum(day.dueCount)}
                      </span>
                      <div className="w-full max-w-[2.2rem] bg-black/[0.04] dark:bg-white/[0.06] rounded-t-xl h-16 flex items-end overflow-hidden">
                        <div
                          className={`w-full rounded-t-xl transition-all ${
                            day.dayOffset === 0 ? "bg-amber-500" : "bg-amber-400/75 dark:bg-amber-600/75"
                          }`}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-slate-500 truncate max-w-full">{day.label}</span>
                    </div>
                  );
                })}
              </div>

              {nearGolden.length > 0 && (
                <div className="pt-3 border-t border-termeh-border/60 dark:border-lapis-border/50 space-y-2">
                  <div className="text-xs font-bold text-amber-800 dark:text-amber-300">
                    آیات نزدیک به طلایی‌شدن ({toFarsiNum(nearGolden.length)} آیه):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {nearGolden.slice(0, 12).map((ng) => (
                      <button
                        key={ng.verse}
                        type="button"
                        onClick={() => {
                          setSelectedVerse(ng.verse);
                          setActiveTab("verses");
                        }}
                        className="min-h-[44px] px-2.5 py-1 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[11px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100 transition-colors"
                      >
                        آیه {toFarsiNum(ng.verse)} ({toFarsiNum(ng.level3Count)}/۴)
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        )}

        {/* تب ۳: نقاط ضعف و پیشرفت واحدها */}
        {activeTab === "weaknesses" && (
          <div className="space-y-5">
            {confusions.length > 0 ? (
              <section className="app-card p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" />
                    <span>تله‌ها و خطاهای پرتکرار</span>
                  </div>
                  {onStartRemedial && (
                    <button
                      type="button"
                      onClick={() => onStartRemedial(null)}
                      className="min-h-[44px] py-2 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition-all"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>تمرین ترمیمی هوشمند</span>
                    </button>
                  )}
                </div>
                <div className="space-y-2 pt-1">
                  {confusions.map((c) => (
                    <div
                      key={c.tag}
                      className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-100 dark:border-rose-900/40 text-xs"
                    >
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {CONFUSION_LABELS[c.tag] || c.tag}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-bold text-rose-600 dark:text-rose-400">
                          {toFarsiNum(c.count)} خطا
                        </span>
                        {onStartRemedial && (
                          <button
                            type="button"
                            onClick={() => onStartRemedial(c.tag)}
                            className="min-h-[44px] px-2.5 py-1 rounded-xl bg-termeh-card dark:bg-lapis-card border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-bold hover:bg-rose-100/60 transition-colors"
                          >
                            تمرین
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : (
              <section className="app-card p-5 text-center space-y-1.5">
                <CheckCircle2 className="w-6 h-6 text-emerald-500 mx-auto" />
                <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  هنوز خطای پرتکراری ثبت نشده است
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  با انجام مراحل و آزمون‌ها، تله‌های معنایی و لفظی شما اینجا تحلیل می‌شوند.
                </p>
              </section>
            )}

            {/* Units Progress Breakdown */}
            <section className="app-card p-4 sm:p-5 space-y-3">
              <h3 className="font-bold text-sm text-slate-700 dark:text-slate-200">
                پیشرفت واحدهای یادگیری ({toFarsiNum(unitProgress.length)} واحد)
              </h3>
              <div className="space-y-2">
                {unitProgress.map((u, idx) => {
                  const passedCount = Object.values(u.stagePassed || {}).filter(Boolean).length;
                  return (
                    <div
                      key={u.unitId}
                      onClick={() => {
                        if (u.unlocked) onSelectUnit?.(u.unitId);
                      }}
                      className={`min-h-[44px] flex items-center justify-between p-3 rounded-2xl border transition-all ${
                        u.unlocked
                          ? "bg-termeh-bg/70 dark:bg-lapis-bg/60 hover:border-brand-primary/60 cursor-pointer border-termeh-border/70 dark:border-lapis-border/60"
                          : "opacity-60 bg-slate-100/50 dark:bg-slate-900/50 border-dashed border-slate-200 dark:border-slate-800 cursor-not-allowed"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                            passedCount === 8
                              ? "bg-amber-400 text-amber-950"
                              : u.unlocked
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                              : "bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          {toFarsiNum(idx + 1)}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                            {u.page
                              ? `صفحه ${toFarsiNum(u.page)} (${u.half === "a" ? "نیمه اول" : "نیمه دوم"}) — آیات ${toFarsiNum(u.verseFrom ?? 1)} تا ${toFarsiNum(u.verseTo ?? 1)}`
                              : `واحد ${toFarsiNum(idx + 1)} (${u.unitId})`}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {u.unlocked ? `مرحله جاری: ${toFarsiNum(u.currentStage)} از ۸` : "قفل"}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-bold text-amber-700 dark:text-amber-400">
                          {toFarsiNum(passedCount)} / ۸
                        </span>
                        {passedCount === 8 && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
