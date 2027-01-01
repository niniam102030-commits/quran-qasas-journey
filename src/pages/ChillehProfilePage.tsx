// src/pages/ChillehProfilePage.tsx
import React, { useEffect, useState, useCallback, useRef } from "react";
import { AnimatedProgressRing } from "../components/common/MotionPrimitives";
import { Download, Trash2, Volume2, XCircle, CheckCircle2, ShoppingBag, CalendarClock, Snowflake, Flame } from "lucide-react";
import { ldb, type UserProfileRow } from "../db/learningDb";
import {
  getLocalDateIso,
  getUserProfile,
  recordLearningReward,
} from "../services/profileService";
import { getMeta } from "../services/metaStore";
import { countEligibleDebtFreezeCards, purchaseShopItem } from "../services/debtFreeze";
import { SHOP_ITEMS, type ShopItem } from "../learning/shop";
import { estimateCompletion, PACE_MODES, type PaceMode } from "../learning/pace";
import { trackWorkRatio } from "../learning/tracks";
import {
  clearAudioCache,
  getAudioCacheStats,
  prefetchVersesAudio,
} from "../services/menshawiAudio";
import { usePreferencesStore } from "../store/usePreferencesStore";
import { ACTIVE_SURAH, formatSurahCardKey } from "../config/surahConfig";
import type { SurahPackMeta } from "../services/surahPackService";
import AqeeqIcon from "../components/common/AqeeqIcon";

interface VocabularyMasteryStats {
  totalWordsCount: number;
  learnedWordsCount: number;
  hardTotal: number;
  hardLearned: number;
  hardPercentage: number;
  overallPercentage: number;
  practicedWordsCount: number;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFarsi = (n: number | string) => String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);

export const ChillehProfilePage: React.FC = () => {
  const activeSurah = usePreferencesStore((s) => s.activeSurah);
  const paceMode = usePreferencesStore((s) => s.paceMode);
  const learningTrack = usePreferencesStore((s) => s.learningTrack);
  const mushafTheme = usePreferencesStore((s) => s.mushafTheme);
  const soundPack = usePreferencesStore((s) => s.soundPack);
  const setMushafTheme = usePreferencesStore((s) => s.setMushafTheme);
  const setSoundPack = usePreferencesStore((s) => s.setSoundPack);

  const [activeTab, setActiveTab] = useState<"chilleh" | "shop" | "audio">("chilleh");
  const [profile, setProfile] = useState<UserProfileRow | null>(null);
  const [ownedItems, setOwnedItems] = useState<string[]>([]);
  const [freezeEligibleCount, setFreezeEligibleCount] = useState<number>(0);
  const [confirmFreeze, setConfirmFreeze] = useState<boolean>(false);
  const [unitCompletionStats, setUnitCompletionStats] = useState<{
    completedUnits: number;
    totalUnits: number;
    unitsCompletedLast14Days: number;
  }>({ completedUnits: 0, totalUnits: 22, unitsCompletedLast14Days: 0 });
  const [masteryStats, setMasteryStats] = useState<VocabularyMasteryStats>({
    totalWordsCount: 0,
    learnedWordsCount: 0,
    hardTotal: 0,
    hardLearned: 0,
    hardPercentage: 0,
    overallPercentage: 0,
    practicedWordsCount: 0,
  });
  const [audioStats, setAudioStats] = useState<{ count: number; totalMb: number }>({
    count: 0,
    totalMb: 0,
  });
  const [downloadProgress, setDownloadProgress] = useState<{ done: number; total: number; verse: number } | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [surahMeta, setSurahMeta] = useState<{ nameFa: string; verseCount: number }>({
    nameFa: "سوره قصص",
    verseCount: ACTIVE_SURAH.verseCount,
  });
  const abortRef = useRef<AbortController | null>(null);

  const loadProfileData = useCallback(async () => {
    const [prof, lexicon, cards, attempts, cacheStats, owned, eligibleCount, unitProg, packMeta] = await Promise.all([
      getUserProfile(),
      ldb.lexicon.toArray(),
      ldb.cards.toArray(),
      ldb.attempts.toArray(),
      getAudioCacheStats(activeSurah),
      getMeta<string[]>("ownedItems", []),
      countEligibleDebtFreezeCards(),
      ldb.unitProgress.toArray(),
      activeSurah !== 28
        ? getMeta<SurahPackMeta | null>(`surahPackMeta:${activeSurah}`, null)
        : Promise.resolve(null),
    ]);

    const verseCount = activeSurah === 28 ? ACTIVE_SURAH.verseCount : (packMeta?.verses ?? 0);
    const nameFa = activeSurah === 28 ? "سوره قصص" : (packMeta?.nameFa || `سوره ${toFarsi(activeSurah)}`);
    setSurahMeta({ nameFa, verseCount });

    const scopedUnits = activeSurah === 28
      ? unitProg.filter((u) => !/^s\d+_/.test(u.unitId))
      : (() => {
          const ids = new Set((packMeta?.units ?? []).map((u) => u.id));
          return ids.size > 0 ? unitProg.filter((u) => ids.has(u.unitId)) : unitProg.filter((u) => u.unitId.startsWith(`s${activeSurah}_`));
        })();

    setProfile(prof);
    setOwnedItems(owned);
    setFreezeEligibleCount(eligibleCount);
    // تقریب واحدهای پاس‌شده در ۱۴ روز اخیر از روی unitProgress.updatedAt واحدهایی که stagePassed[8] دارند
    const cutoff14d = Date.now() - 14 * 86400_000;
    const completed = scopedUnits.filter((u) => Boolean(u.stagePassed?.[8]));
    const recent14 = completed.filter((u) => (u.updatedAt ?? 0) >= cutoff14d);
    setUnitCompletionStats({
      completedUnits: completed.length,
      totalUnits: scopedUnits.length || (activeSurah === 28 ? 22 : 1),
      unitsCompletedLast14Days: recent14.length,
    });
    const isWordInActiveSurah = (unitId: string) =>
      activeSurah === 28 ? !/^s\d+_/.test(unitId) : unitId.startsWith(`s${activeSurah}_`);
    const scopedLexicon = lexicon.filter((l) => isWordInActiveSurah(l.unitId));
    const cardByKey = new Map(cards.map((card) => [card.key, card]));
    const practicedKeys = new Set(
      attempts.flatMap((attempt) => Object.keys(attempt.perTarget || {}).filter((key) => key.startsWith("w:"))),
    );
    const totalWordsCount = scopedLexicon.length;
    const learnedWordsCount = scopedLexicon.filter(
      (word) => (cardByKey.get(formatSurahCardKey("w", word.wordId, activeSurah))?.state ?? 0) > 0,
    ).length;
    const hardWords = scopedLexicon.filter((word) => word.hard);
    const hardLearned = hardWords.filter(
      (word) => (cardByKey.get(formatSurahCardKey("w", word.wordId, activeSurah))?.state ?? 0) > 0,
    ).length;

    setMasteryStats({
      totalWordsCount,
      learnedWordsCount,
      hardTotal: hardWords.length,
      hardLearned,
      hardPercentage: hardWords.length ? Math.round((hardLearned / hardWords.length) * 100) : 0,
      overallPercentage: totalWordsCount ? Math.round((learnedWordsCount / totalWordsCount) * 100) : 0,
      practicedWordsCount: scopedLexicon.filter((word) =>
        practicedKeys.has(formatSurahCardKey("w", word.wordId, activeSurah)),
      ).length,
    });
    setAudioStats({
      count: cacheStats.cachedVerses.length,
      totalMb: cacheStats.totalMb,
    });
  }, [activeSurah]);

  useEffect(() => {
    void loadProfileData();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadProfileData]);

  const handleManualDailyCheckIn = async () => {
    const todayIso = getLocalDateIso(new Date());
    if (profile?.lastActivityDate === todayIso) {
      setStatusBanner("انس امروز شما قبلاً در تقویم چله ثبت شده است.");
      return;
    }
    const updated = await recordLearningReward({ markDailyActivity: true, xpDelta: 5 });
    setProfile(updated);
    setStatusBanner("✨ انس امروز شما در تقویم چله ثبت شد (+۵ نور).");
  };

  const handleDownloadAllMenshawi = async () => {
    if (downloadProgress || surahMeta.verseCount <= 0) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setStatusBanner(null);
    const versesList = Array.from({ length: surahMeta.verseCount }, (_, i) => i + 1);
    setDownloadProgress({ done: 0, total: surahMeta.verseCount, verse: 1 });

    try {
      const res = await prefetchVersesAudio(
        versesList,
        (done, total, currentVerse) => setDownloadProgress({ done, total, verse: currentVerse }),
        controller.signal,
        surahMeta.verseCount,
        activeSurah,
      );
      await loadProfileData();
      if (controller.signal.aborted) {
        setStatusBanner("دانلود آفلاین متوقف شد؛ آیات دریافت‌شده ذخیره ماندند.");
      } else if (res.failed === 0) {
        setStatusBanner(`✅ تمام ${toFarsi(surahMeta.verseCount)} آیه ${surahMeta.nameFa} با تلاوت استاد منشاوی برای پخش کاملاً آفلاین ذخیره شد.`);
      } else {
        setStatusBanner(
          `${toFarsi(res.downloaded)} آیه ذخیره شد و ${toFarsi(res.failed)} آیه ناموفق بود. با اتصال اینترنت دوباره تلاش کنید.`,
        );
      }
    } finally {
      abortRef.current = null;
      setDownloadProgress(null);
    }
  };

  const handleCancelDownload = () => {
    abortRef.current?.abort();
  };

  const handleClearAudioCache = async () => {
    await clearAudioCache(undefined, activeSurah);
    await loadProfileData();
    setStatusBanner("حافظه آفلاین صوت تلاوت استاد منشاوی پاکسازی شد.");
  };

  if (!profile) {
    return (
      <div dir="rtl" className="min-h-screen bg-termeh-bg dark:bg-lapis-bg p-8 flex items-center justify-center text-center text-slate-500 dark:text-slate-400">
        در حال بارگذاری اطلاعات چله انس...
      </div>
    );
  }

  const todayIsoNow = getLocalDateIso(new Date());
  const alreadyCheckedInToday = profile.lastActivityDate === todayIsoNow;

  const currentStreak = profile.chillehCurrentDays;
  const bestStreak = profile.chillehBestDays;
  const currentStage = profile.chillehStage;

  return (
    <div dir="rtl" className="min-h-screen islamic-bg bg-termeh-bg dark:bg-lapis-bg text-slate-900 dark:text-slate-100 pb-24 select-none">
      {/* هدر یکپارچه */}
      <header className="app-header rose-header-motif">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-black text-base text-slate-800 dark:text-slate-100">
            <Flame className="w-4 h-4 text-amber-500 fill-amber-400" />
            <span>چله و انس</span>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50 dark:bg-rose-950/60 border border-rose-200/80 dark:border-rose-800/70 text-xs font-black text-rose-800 dark:text-rose-300">
            <span>{toFarsi(profile.aqeeqGems)}</span>
            <AqeeqIcon className="w-3.5 h-3.5" />
          </span>
        </div>
      </header>

      <main className="max-w-2xl mx-auto p-4 sm:p-5 space-y-5">
        {statusBanner && (
          <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300/80 dark:border-amber-800 text-amber-950 dark:text-amber-200 text-xs font-bold flex items-center justify-between gap-2">
            <span>{statusBanner}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="min-h-[44px] text-slate-500 hover:text-slate-800 dark:hover:text-white px-2"
            >
              ✕
            </button>
          </div>
        )}

        {/* کارت اصلی چله انس */}
        <section className="app-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <AnimatedProgressRing
                percent={Math.min(100, Math.round((currentStreak / Math.max(1, currentStage)) * 100))}
                size={68}
                strokeWidth={6}
                color="rgb(var(--brand-amber))"
                trackColor="rgb(var(--brand-amber) / 0.18)"
              >
                <div className="text-center leading-none">
                  <span className="block text-lg font-black text-amber-700 dark:text-brand-amber">
                    {toFarsi(currentStreak)}
                  </span>
                  <span className="block text-[9px] font-bold text-slate-500 dark:text-slate-400 mt-0.5">
                    روز
                  </span>
                </div>
              </AnimatedProgressRing>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                    {toFarsi(currentStreak)} روز پیوستگی
                  </h2>
                  {profile.chillehShieldActive && (
                    <span className="px-2 py-0.5 rounded-full bg-brand-recite/12 text-brand-recite text-[10px] font-bold">
                      سپر عقیق فعال
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
                  هدف: {toFarsi(currentStage)} روزه • بهترین رکورد: {toFarsi(bestStreak)} روز
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={alreadyCheckedInToday}
              onClick={() => void handleManualDailyCheckIn()}
              className={`min-h-[44px] py-2.5 px-4 text-xs font-black transition-all ${
                alreadyCheckedInToday
                  ? "rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-brand-success border border-brand-success/40 cursor-default"
                  : "btn-3d-primary"
              }`}
            >
              {alreadyCheckedInToday ? "انس امروز ثبت شد" : "ثبت انس امروز"}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {[
              { days: 7, title: "میثاق هفته", icon: "🌱" },
              { days: 14, title: "دو هفته نور", icon: "🌿" },
              { days: 40, title: "چله کامل", icon: "👑" },
            ].map((milestone) => {
              const isAchieved = currentStreak >= milestone.days || bestStreak >= milestone.days;
              const isCurrentTarget = currentStage === milestone.days;
              return (
                <div
                  key={milestone.days}
                  className={`p-2.5 rounded-2xl border text-center transition-all ${
                    isAchieved
                      ? "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-400/80 text-emerald-900 dark:text-emerald-200"
                      : isCurrentTarget
                      ? "bg-amber-50/70 dark:bg-amber-950/30 border-amber-400/80 text-amber-900 dark:text-amber-200"
                      : "bg-termeh-bg/60 dark:bg-lapis-bg/60 border-termeh-border/70 dark:border-lapis-border/60 text-slate-500 dark:text-slate-400"
                  }`}
                >
                  <div className="text-base">{milestone.icon}</div>
                  <div className="font-black text-xs mt-0.5">{toFarsi(milestone.days)} روز</div>
                  <div className="text-[10px] opacity-80">{milestone.title}</div>
                </div>
              );
            })}
          </div>
        </section>

        {/* کنترل تب‌بندی ۳گانه */}
        <div className="segmented-track" role="tablist" aria-label="بخش‌های چله و انس">
          {(
            [
              { id: "chilleh" as const, label: "تقویم و پیشرفت" },
              { id: "shop" as const, label: "فروشگاه عقیق" },
              { id: "audio" as const, label: "صوت آفلاین" },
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

        {/* تب ۱: تقویم و پیشرفت */}
        {activeTab === "chilleh" && (
          <div className="space-y-5">
            {/* تقویم ۴۰ روزه */}
            <section className="app-card p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
                <span>تقویم ۴۰ روزه سفر انس</span>
                <span>
                  {currentStreak > currentStage
                    ? `${toFarsi(currentStreak)} روز پیوسته (فراتر از چله!)`
                    : `${toFarsi(currentStreak)} از ${toFarsi(currentStage)} روز`}
                </span>
              </div>

              <div className="grid grid-cols-8 sm:grid-cols-10 gap-1.5 p-3 rounded-2xl bg-termeh-bg/70 dark:bg-lapis-bg/70 border border-termeh-border/70 dark:border-lapis-border/60">
                {Array.from({ length: 40 }, (_, i) => i + 1).map((dayNum) => {
                  const isCompleted = dayNum <= currentStreak;
                  const isNextDay = dayNum === currentStreak + 1;
                  const isMilestone = dayNum === 7 || dayNum === 14 || dayNum === 40;

                  return (
                    <div
                      key={dayNum}
                      className={`h-8 rounded-xl flex items-center justify-center text-xs font-extrabold relative transition-all ${
                        isCompleted
                          ? "bg-emerald-500 text-white shadow-sm"
                          : isNextDay
                          ? "bg-amber-100 border-2 border-amber-500 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                          : isMilestone
                          ? "bg-amber-50 dark:bg-amber-900/30 border border-amber-300 text-amber-800 dark:text-amber-300"
                          : "bg-termeh-card dark:bg-lapis-card text-slate-400 border border-termeh-border/60 dark:border-lapis-border/60"
                      }`}
                      title={`روز ${toFarsi(dayNum)} چله`}
                    >
                      <span>{toFarsi(dayNum)}</span>
                      {isMilestone && !isCompleted && (
                        <span className="absolute -top-1 -left-1 text-[9px]">⭐</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* پیش‌بینی پایان سوره */}
            {(() => {
              const est = estimateCompletion({
                completedUnits: unitCompletionStats.completedUnits,
                totalUnits: unitCompletionStats.totalUnits,
                unitsCompletedLast14Days: unitCompletionStats.unitsCompletedLast14Days,
                paceMode,
                todayIso: getLocalDateIso(),
                workRatio: trackWorkRatio(learningTrack),
              });
              const formatShamsi = (iso: string | null) => {
                if (!iso) return "—";
                const [y, m, d] = iso.split("-").map(Number);
                const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
                return new Intl.DateTimeFormat("fa-IR", {
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                }).format(dt);
              };

              return (
                <section className="app-card p-4 sm:p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <h2 className="text-sm font-black text-slate-800 dark:text-white">
                      پیش‌بینی پایان {surahMeta.nameFa}
                    </h2>
                  </div>

                  {unitCompletionStats.completedUnits >= unitCompletionStats.totalUnits ? (
                    <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                      تبریک! همهٔ {toFarsi(unitCompletionStats.totalUnits)} واحد {surahMeta.nameFa} تکمیل شده است.
                    </p>
                  ) : !est.etaIso ? (
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      با چند روز پیشروی منظم، پیش‌بینی فعال می‌شود.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                          تاریخ تخمینی پایان (با سرعت فعلی):
                        </span>
                        <span className="text-sm font-black text-emerald-800 dark:text-emerald-300">
                          {formatShamsi(est.etaIso)}
                        </span>
                      </div>

                      <div className="space-y-1.5 text-xs">
                        {(["calm", "standard", "intensive"] as PaceMode[]).map((m) => (
                          <div
                            key={m}
                            className={`flex items-center justify-between px-3 py-2 rounded-xl border ${
                              m === paceMode
                                ? "bg-teal-50/80 dark:bg-teal-950/40 border-teal-300 dark:border-teal-700 font-bold"
                                : "bg-termeh-bg/60 dark:bg-lapis-bg/60 border-termeh-border/70 dark:border-lapis-border/60"
                            }`}
                          >
                            <span>حالت {PACE_MODES[m].labelFa}</span>
                            <span className="text-slate-700 dark:text-slate-200">{formatShamsi(est.scenarios[m])}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              );
            })()}

            {/* خلاصه تسلط واژگان */}
            <section className="app-card p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black text-slate-800 dark:text-white">
                  تسلط واژگان {surahMeta.nameFa}
                </h2>
                <span className="text-sm font-black text-brand-primaryDark dark:text-brand-primary">
                  {toFarsi(masteryStats.overallPercentage)}٪
                </span>
              </div>
              <div className="w-full h-2 bg-black/[0.06] dark:bg-white/[0.08] rounded-full overflow-hidden">
                <div
                  className="h-full bg-brand-primary rounded-full transition-all duration-500"
                  style={{ width: `${masteryStats.overallPercentage}%` }}
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-2xl bg-termeh-bg/70 dark:bg-lapis-bg/60 border border-termeh-border/70 dark:border-lapis-border/60 p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">واژگان فعال</div>
                  <div className="font-black text-slate-800 dark:text-slate-100 mt-0.5">
                    {toFarsi(masteryStats.learnedWordsCount)} از {toFarsi(masteryStats.totalWordsCount)}
                  </div>
                </div>
                <div className="rounded-2xl bg-termeh-bg/70 dark:bg-lapis-bg/60 border border-termeh-border/70 dark:border-lapis-border/60 p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">واژگان دشوار تثبیت‌شده</div>
                  <div className="font-black text-slate-800 dark:text-slate-100 mt-0.5">
                    {toFarsi(masteryStats.hardLearned)} از {toFarsi(masteryStats.hardTotal)}
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* تب ۲: فروشگاه عقیق */}
        {activeTab === "shop" && (
          <section className="app-card p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                <h2 className="text-sm font-black text-slate-800 dark:text-white">فروشگاه عقیق</h2>
              </div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs font-black text-rose-800 dark:text-rose-300">
                <span>موجودی: {toFarsi(profile.aqeeqGems)}</span>
                <AqeeqIcon className="w-3.5 h-3.5" />
              </span>
            </div>

            <div className="space-y-2.5">
              {SHOP_ITEMS.map((item: ShopItem) => {
                const isOwned =
                  item.kind === "shield"
                    ? profile.chillehShieldActive
                    : item.kind === "debtFreeze"
                    ? false
                    : ownedItems.includes(item.id);
                const isActive =
                  item.id === "shield"
                    ? profile.chillehShieldActive
                    : item.id === "theme_gold"
                    ? mushafTheme === "gold"
                    : item.id === "theme_night"
                    ? mushafTheme === "night"
                    : item.id === "sound_soft"
                    ? soundPack === "soft"
                    : false;

                const handleItemAction = async () => {
                  if (item.kind === "debtFreeze") {
                    setConfirmFreeze(true);
                    return;
                  }
                  if (isOwned) {
                    if (item.id === "theme_gold") {
                      setMushafTheme(mushafTheme === "gold" ? "default" : "gold");
                    } else if (item.id === "theme_night") {
                      setMushafTheme(mushafTheme === "night" ? "default" : "night");
                    } else if (item.id === "sound_soft") {
                      setSoundPack(soundPack === "soft" ? "default" : "soft");
                    }
                    return;
                  }
                  const res = await purchaseShopItem(item.id);
                  setStatusBanner(res.message);
                  if (res.ok) {
                    if (item.id === "theme_gold") setMushafTheme("gold");
                    if (item.id === "theme_night") setMushafTheme("night");
                    if (item.id === "sound_soft") setSoundPack("soft");
                    await loadProfileData();
                  }
                };

                return (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-2xl bg-termeh-bg/60 dark:bg-lapis-bg/60 border border-termeh-border/70 dark:border-lapis-border/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="font-extrabold text-xs sm:text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                        <span>{item.titleFa}</span>
                        {!isOwned && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-rose-700 dark:text-rose-300 font-bold">
                            ({toFarsi(item.price)} <AqeeqIcon className="w-3 h-3" />)
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        {item.descFa}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleItemAction()}
                      disabled={item.id === "shield" && profile.chillehShieldActive}
                      className={`min-h-[44px] shrink-0 py-2 px-3.5 rounded-xl text-xs font-extrabold transition-all ${
                        isActive
                          ? "bg-emerald-600 text-white"
                          : isOwned
                          ? "bg-teal-100 dark:bg-teal-950/70 text-teal-800 dark:text-teal-200 border border-teal-300 dark:border-teal-800"
                          : "bg-brand-primary hover:brightness-105 text-white active:scale-95"
                      }`}
                    >
                      {item.id === "shield" && profile.chillehShieldActive
                        ? "فعال‌شده"
                        : isActive
                        ? "فعال (بازگشت به پیش‌فرض)"
                        : isOwned
                        ? "فعال‌سازی"
                        : `خرید (${toFarsi(item.price)} عقیق)`}
                    </button>
                  </div>
                );
              })}
            </div>

            {confirmFreeze && (
              <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-xs space-y-3">
                <div className="flex items-center gap-2 font-bold text-sky-900 dark:text-sky-200">
                  <Snowflake className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>
                    هم‌اکنون {toFarsi(freezeEligibleCount)} کارت مرور برای تعویق ۱ روزه آماده هستند. آیا ۴۰ عقیق پرداخت و استراحت یک‌روزه فعال شود؟
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmFreeze(false);
                      const res = await purchaseShopItem("debt_freeze");
                      setStatusBanner(res.message);
                      await loadProfileData();
                    }}
                    className="min-h-[44px] flex-1 py-2 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold"
                  >
                    تأیید و فعال‌سازی استراحت یک‌روزه
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmFreeze(false)}
                    className="min-h-[44px] flex-1 py-2 px-3 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold"
                  >
                    انصراف
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* تب ۳: صوت آفلاین استاد منشاوی */}
        {activeTab === "audio" && (
          <section className="app-card p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-amber-600" />
              <h2 className="text-sm font-black text-slate-800 dark:text-white">
                تلاوت آفلاین استاد منشاوی ({surahMeta.nameFa})
              </h2>
            </div>

            <div className="p-4 rounded-2xl bg-termeh-bg/70 dark:bg-lapis-bg/70 border border-termeh-border/70 dark:border-lapis-border/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  {audioStats.count === surahMeta.verseCount && surahMeta.verseCount > 0 && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                  <span>
                    کش آفلاین: {toFarsi(audioStats.count)} از {toFarsi(surahMeta.verseCount)} آیه ({toFarsi(audioStats.totalMb)} مگابایت)
                  </span>
                </span>
              </div>

              {downloadProgress && (
                <div className="space-y-1.5">
                  <div className="h-2 w-full rounded-full bg-amber-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-amber-600 transition-all duration-150"
                      style={{ width: `${Math.round((downloadProgress.done / downloadProgress.total) * 100)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>در حال دریافت آیه {toFarsi(downloadProgress.verse)}...</span>
                    <span>
                      {toFarsi(Math.round((downloadProgress.done / Math.max(1, downloadProgress.total)) * 100))}٪ — {toFarsi(downloadProgress.done)} / {toFarsi(downloadProgress.total)}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {!downloadProgress ? (
                  <button
                    type="button"
                    onClick={() => void handleDownloadAllMenshawi()}
                    className="min-h-[44px] flex-1 py-2.5 px-4 rounded-2xl bg-brand-primary hover:brightness-105 active:scale-[0.98] text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all"
                  >
                    <Download className="w-4 h-4" />
                    <span>{audioStats.count === surahMeta.verseCount && surahMeta.verseCount > 0 ? `بررسی مجدد ${toFarsi(surahMeta.verseCount)} آیه` : `دانلود آفلاین کل ${toFarsi(surahMeta.verseCount)} آیه`}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleCancelDownload}
                    className="min-h-[44px] flex-1 py-2.5 px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>توقف دانلود</span>
                  </button>
                )}

                {audioStats.count > 0 && !downloadProgress && (
                  <button
                    type="button"
                    onClick={() => void handleClearAudioCache()}
                    className="min-h-[44px] py-2.5 px-3.5 rounded-2xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900 font-bold text-xs flex items-center gap-1.5"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>حذف کش</span>
                  </button>
                )}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
};

export default ChillehProfilePage;
