// src/pages/PracticeHubPage.tsx
// هاب یکپارچهٔ «تمرین من» (مورد ۹ و ۱۲): همهٔ تمرین‌های شخصی در یک درِ ورودی
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpenText,
  ChevronDown,
  Gauge,
  Gift,
  GitCompare,
  Headphones,
  Mic,
  Palette,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  Zap,
} from "lucide-react";
import { ldb } from "../db/learningDb";
import { buildReviewForecast, type ForecastDay } from "../learning/forecast";
import { PACE_MODE_LIST, summarizeForecastLoad } from "../learning/pace";
import { missionsForDate, missionProgress, type DailyMission, type MissionFacts } from "../learning/missions";
import { planMuraja, type MurajaPlan } from "../learning/muraja";
import { buildBlindSpotPack, getLocalSaturdayWeekIso, MIN_BLINDSPOT_QUESTIONS, type BlindSpotPack } from "../learning/blindSpots";
import type { ExamScope } from "../learning/examEngine";
import type { CycleKind } from "../store/useLearningStore";
import { usePreferencesStore } from "../store/usePreferencesStore";
import { getMeta, setMeta } from "../services/metaStore";
import { getLocalDateIso, recordLearningReward } from "../services/profileService";
import { getDeferredAudio, clearDeferredAudio, isNoAudioToday, type DeferredAudioEntry } from "../services/noAudioService";
import type { SurahPackMeta } from "../services/surahPackService";

interface Props {
  onBack: () => void;
  onStartBlindSpots?: () => void;
  onStartCycleReview?: (kind: CycleKind) => void;
  onStartDrill?: (unitId?: string | null) => void;
  onStartReciteDrill?: (kind: "hunt" | "exam" | "witness") => void;
  onStartExam?: (scope?: ExamScope | null) => void;
  onStartAudioQuiz?: () => void;
  onOpenTajweedLessons?: () => void;
  onOpenMutashabihat?: () => void;
  onOpenVocabBook: () => void;
  onOpenAudioLesson: () => void;
  onOpenRecitation?: () => void;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
function toFarsiNum(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);
}

function formatTargetLabel(target: string): string {
  const parts = target.split(":");
  const kind = parts[0];
  const rawId = parts.length >= 3 ? parts.slice(2).join(":") : parts[1];
  if (!rawId) return target;
  if (kind === "vr" || kind === "vt" || kind === "vn" || kind === "sq") {
    return `آیهٔ ${toFarsiNum(rawId)}`;
  }
  if (kind === "w") {
    const wm = /(?:^|_)w\d+_(\d+)_\d+$/.exec(rawId);
    if (wm) return `واژهٔ آیهٔ ${toFarsiNum(Number(wm[1]))}`;
    return "واژه";
  }
  if (kind === "c") return `عبارت آیهٔ ${toFarsiNum(rawId)}`;
  return target;
}

export default function PracticeHubPage({
  onBack,
  onStartBlindSpots,
  onStartCycleReview,
  onStartDrill,
  onStartReciteDrill,
  onStartExam,
  onStartAudioQuiz,
  onOpenTajweedLessons,
  onOpenMutashabihat,
  onOpenVocabBook,
  onOpenAudioLesson,
  onOpenRecitation,
}: Props) {
  const paceMode = usePreferencesStore((s) => s.paceMode);
  const setPaceMode = usePreferencesStore((s) => s.setPaceMode);
  const activeSurah = usePreferencesStore((s) => s.activeSurah);
  const devMode = usePreferencesStore((s) => s.devMode);
  const goals = usePreferencesStore((s) => s.goals);

  const [deferredList, setDeferredList] = useState<DeferredAudioEntry[]>([]);
  const [forecastDays, setForecastDays] = useState<ForecastDay[]>([]);
  const [murajaPlan, setMurajaPlan] = useState<MurajaPlan>({
    sabq: [],
    sabqi: [],
    manzil: [],
    manzilBucket: 0,
    bucketCount: 0,
  });
  const [blindSpotPack, setBlindSpotPack] = useState<BlindSpotPack | null>(null);
  const [dailyMissions, setDailyMissions] = useState<{ mission: DailyMission; done: number; complete: boolean }[]>([]);
  const [claimedMissions, setClaimedMissions] = useState<string[]>([]);
  const claimingRef = useRef<Set<string>>(new Set());
  const [showMissions, setShowMissions] = useState<boolean>(false);
  const [showForecast, setShowForecast] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const now = new Date();
        const todayIso = getLocalDateIso(now);
        const weekIso = getLocalSaturdayWeekIso(now);

        const [
          deferred,
          prog,
          cards,
          allAttempts,
          allConfusions,
          tasmiLog,
          savedClaimed,
          savedPack,
        ] = await Promise.all([
          getDeferredAudio(),
          ldb.unitProgress.toArray(),
          ldb.cards.toArray(),
          ldb.attempts.toArray(),
          ldb.confusions.toArray(),
          getMeta<{ dateIso: string; at: number; unitId: string }[]>("tasmiiLog", []),
          getMeta<string[]>(`missionClaimed:${todayIso}`, []),
          getMeta<BlindSpotPack | null>("blindSpotPack", null),
        ]);
        if (!active) return;

        setDeferredList(deferred);
        setForecastDays(buildReviewForecast(cards));

        let orderById = new Map<string, number>();
        if (activeSurah === 28) {
          const manifestRes = await fetch(`${import.meta.env.BASE_URL || "/"}content/manifest.json`);
          if (manifestRes.ok) {
            const manifest = await manifestRes.json();
            orderById = new Map<string, number>(
              manifest.units.map((u: { id: string; order: number }) => [u.id, u.order] as [string, number]),
            );
          }
        } else {
          const packMeta = await getMeta<SurahPackMeta | null>(`surahPackMeta:${activeSurah}`, null);
          const packUnits = packMeta?.units ?? [];
          orderById = new Map(packUnits.map((u, idx) => [u.id, u.order ?? idx + 1]));
        }
        if (!active) return;

        const sorted = prog
          .filter((p) => orderById.has(p.unitId))
          .slice()
          .sort((a, b) => (orderById.get(a.unitId) ?? Number.MAX_SAFE_INTEGER) - (orderById.get(b.unitId) ?? Number.MAX_SAFE_INTEGER));

        const muraja = planMuraja(
          sorted.map((u, idx) => ({
            unitId: u.unitId,
            order: idx + 1,
            stage8PassedAt: u.stagePassed[8] ? u.updatedAt : null,
          })),
          now,
        );
        setMurajaPlan(muraja);

        let pack = savedPack;
        if (!pack || pack.weekIso !== weekIso || pack.questionIds.length === 0) {
          pack = buildBlindSpotPack({ confusions: allConfusions, attempts: allAttempts, now });
          if (pack.questionIds.length > 0) {
            await setMeta("blindSpotPack", pack);
          }
        }
        if (!active) return;
        setBlindSpotPack(pack);

        const todayAttempts = allAttempts.filter((a) => getLocalDateIso(new Date(a.at)) === todayIso);
        const facts: MissionFacts = {
          reviewAnswers: todayAttempts.filter(
            (a) => a.sessionType === "REVIEW" || a.sessionType.startsWith("CYCLE:"),
          ).length,
          lessonsCompleted: Math.floor(
            todayAttempts.filter((a) => a.sessionType === "STAGE").length / 10,
          ),
          tasmiCount: tasmiLog.filter((t) => t.dateIso === todayIso).length,
          precisionCorrect: todayAttempts.filter(
            (a) => a.correct && a.stage >= 4 && a.stage <= 8,
          ).length,
          testOutAttempts: todayAttempts.some((a) => a.sessionType === "TESTOUT") ? 1 : 0,
          cycleSessions: todayAttempts.some(
            (a) => a.sessionType === "CYCLE:MANZIL" || a.sessionType === "CYCLE:SABQI",
          )
            ? 1
            : 0,
        };
        const passedUnits = sorted.filter((u) => !!u.stagePassed[8]);
        const missions = missionsForDate(todayIso, passedUnits.length > 0);
        const progressList = missionProgress(missions, facts);
        setDailyMissions(progressList);
        setClaimedMissions(savedClaimed);
        if (progressList.some((m) => m.complete && !savedClaimed.includes(m.mission.kind))) {
          setShowMissions(true);
        }
      } catch {
        // ignore
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [activeSurah]);

  const handleClaimMission = async (mission: DailyMission) => {
    const todayIso = getLocalDateIso(new Date());
    if (claimedMissions.includes(mission.kind) || claimingRef.current.has(mission.kind)) return;
    claimingRef.current.add(mission.kind);
    try {
      await recordLearningReward({ gemsDelta: mission.rewardGems, markDailyActivity: true });
      const nextClaimed = [...claimedMissions, mission.kind];
      await setMeta(`missionClaimed:${todayIso}`, nextClaimed);
      setClaimedMissions(nextClaimed);
    } finally {
      claimingRef.current.delete(mission.kind);
    }
  };

  const noAudioToday = isNoAudioToday();
  const completedMissionsCount = dailyMissions.filter((m) => m.complete).length;

  return (
    <div dir="rtl" className="min-h-screen islamic-bg bg-termeh-bg dark:bg-lapis-bg text-slate-900 dark:text-slate-100 pb-24 select-none">
      {/* هدر یکپارچه و آرام */}
      <header className="app-header rose-header-motif">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-transform flex items-center justify-center"
              title="بازگشت"
            >
              <ArrowRight className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-1.5 font-black text-base text-slate-800 dark:text-slate-100">
              <Sparkles className="w-4 h-4 text-brand-primary" />
              <span>تمرین و مرور</span>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto p-4 sm:p-5 space-y-5">
        {/* کارت فعالیت‌های صوتی معوق */}
        {deferredList.length > 0 && onStartAudioQuiz && (
          <section className="p-4 rounded-2xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-800/70 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs sm:text-sm font-black text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                <Headphones className="w-4 h-4 text-amber-600" />
                <span>تمرین‌های صوتی باقی‌مانده</span>
              </div>
              <p className="text-[11px] text-amber-900/80 dark:text-amber-300/80">
                یک آزمون صوتی از وقتی که نمی‌توانستید گوش بدهید باقی مانده است
              </p>
              {noAudioToday && (
                <p className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                  حالت بدون صوت امروز فعال است
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={noAudioToday}
              onClick={async () => {
                await clearDeferredAudio("audioQuiz");
                setDeferredList((prev) => prev.filter((e) => e.kind !== "audioQuiz"));
                onStartAudioQuiz();
              }}
              className="min-h-[44px] py-2 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-45 text-white font-bold text-xs shrink-0 transition-colors"
            >
              انجام آزمون صوتی
            </button>
          </section>
        )}

        {/* چرخهٔ مراجعهٔ امروز + نقاط کور */}
        <section className="space-y-3">
          <div className="app-card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-brand-primary" />
              <h2 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100">
                برنامهٔ مرور حفظ امروز
              </h2>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { kind: "SABQ" as const, label: "مرور تازه", sub: "۷ روز اخیر", items: murajaPlan.sabq },
                  { kind: "SABQI" as const, label: "مرور ماهانه", sub: "۸ تا ۳۰ روز", items: murajaPlan.sabqi },
                  {
                    kind: "MANZIL" as const,
                    label: "مرور دوره‌ای",
                    sub:
                      murajaPlan.bucketCount > 0
                        ? `بخش ${toFarsiNum(murajaPlan.manzilBucket + 1)} از ${toFarsiNum(murajaPlan.bucketCount)}`
                        : "چرخشی",
                    items: murajaPlan.manzil,
                  },
                ]
              ).map((row) => {
                const empty = row.items.length === 0;
                return (
                  <div
                    key={row.kind}
                    className={`p-3 rounded-2xl border flex flex-col justify-between gap-2 ${
                      empty
                        ? "bg-termeh-bg/60 dark:bg-lapis-bg/40 border-termeh-border/60 dark:border-lapis-border/50 text-slate-400"
                        : "bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70"
                    }`}
                  >
                    <div>
                      <div className={`text-xs font-black ${empty ? "text-slate-500 dark:text-slate-400" : "text-slate-800 dark:text-slate-100"}`}>
                        {row.label}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">{row.sub}</div>
                      <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mt-1">
                        {empty ? "آزاد" : `${toFarsiNum(row.items.length)} نیم‌صفحه`}
                      </div>
                    </div>
                    {(!empty || devMode) && onStartCycleReview && (
                      <button
                        type="button"
                        onClick={() => onStartCycleReview(row.kind)}
                        className="w-full min-h-[44px] py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-colors"
                      >
                        مرور
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {blindSpotPack && blindSpotPack.questionIds.length >= MIN_BLINDSPOT_QUESTIONS && onStartBlindSpots && (
            <div className="app-card p-3.5 sm:p-4 flex items-center justify-between gap-3 border-amber-200/90 dark:border-amber-800/60">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5 text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100">
                  <Target className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>اشتباهات پرتکرار این هفته ({toFarsiNum(blindSpotPack.questionIds.length)} سؤال)</span>
                </div>
                {blindSpotPack.topTargets.length > 0 && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {blindSpotPack.topTargets.map(formatTargetLabel).join("، ")}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onStartBlindSpots}
                className="min-h-[44px] py-2 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold text-xs shrink-0 transition-colors"
              >
                شروع
              </button>
            </div>
          )}
        </section>

        {/* شبکهٔ دو ستونهٔ ابزارهای تمرین */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-black text-slate-500 dark:text-slate-400 px-1">
            ابزارهای تمرین
          </h2>
          {onStartReciteDrill && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => onStartReciteDrill("hunt")}
                className="min-h-[44px] recite-surface p-3 hover:brightness-[1.03] active:scale-[0.98] text-right transition-all cursor-pointer"
              >
                <div className="text-[11px] font-black text-brand-recite">رفع اشتباهات تلاوت</div>
                <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-1">آیاتی که لغزیدی، دوباره بخوان</div>
              </button>
              <button
                type="button"
                onClick={() => onStartReciteDrill("exam")}
                className="min-h-[44px] recite-surface p-3 hover:brightness-[1.03] active:scale-[0.98] text-right transition-all cursor-pointer"
              >
                <div className="text-[11px] font-black text-brand-recite">آزمون تلاوت</div>
                <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-1">با متن، پیوستگی و از حفظ</div>
              </button>
              <button
                type="button"
                onClick={() => onStartReciteDrill("witness")}
                className="min-h-[44px] recite-surface p-3 hover:brightness-[1.03] active:scale-[0.98] text-right transition-all cursor-pointer"
              >
                <div className="text-[11px] font-black text-brand-recite">تمرین آزاد تلاوت</div>
                <div className="text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-1">فقط بخوان؛ بدون ثبت خطا</div>
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            {onOpenRecitation && (
              <button
                type="button"
                onClick={onOpenRecitation}
                className="min-h-[44px] recite-surface p-3.5 hover:brightness-[1.03] active:scale-[0.98] text-right flex flex-col gap-2.5 transition-all relative cursor-pointer"
              >
                <span className="absolute top-3 left-3 px-2 py-0.5 rounded-full bg-brand-recite/15 text-brand-recite text-[10px] font-black">
                  تلاوت
                </span>
                <div className="w-10 h-10 rounded-xl bg-brand-recite text-white flex items-center justify-center shrink-0 shadow-sm">
                  <Mic className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-900 dark:text-slate-100">تلاوت و تصحیح</div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-1 mt-0.5">
                    داوری زنده و رنگی‌شدن خودکار
                  </div>
                </div>
              </button>
            )}

            {goals.vocab && (
              <button
                type="button"
                onClick={onOpenVocabBook}
                className="min-h-[44px] app-card p-3.5 hover:border-brand-primary/60 active:scale-[0.98] text-right flex flex-col gap-2.5 transition-all"
              >
                <div className="w-10 h-10 rounded-xl bg-teal-500/12 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                  <BookOpenText className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-800 dark:text-slate-100">دفترچه واژگان</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                    جستجو و مرور فلش‌کارت
                  </div>
                </div>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenAudioLesson}
              className="min-h-[44px] app-card p-3.5 hover:border-brand-primary/60 active:scale-[0.98] text-right flex flex-col gap-2.5 transition-all"
            >
              <div className="w-10 h-10 rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Headphones className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-black text-slate-800 dark:text-slate-100">گوش‌دادن و تکرار</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                  پخش پیوسته با مکث برای تکرار
                </div>
              </div>
            </button>

            {onStartAudioQuiz && (
              <button
                type="button"
                onClick={onStartAudioQuiz}
                className="min-h-[44px] app-card p-3.5 hover:border-brand-primary/60 active:scale-[0.98] text-right flex flex-col gap-2.5 transition-all"
              >
                <div className="w-10 h-10 rounded-xl bg-orange-500/12 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
                  <Headphones className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-800 dark:text-slate-100">آزمون صوتی</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                    تشخیص آیهٔ بعدی و شماره
                  </div>
                </div>
              </button>
            )}

            {onStartDrill && (
              <button
                type="button"
                onClick={() => onStartDrill(null)}
                className="min-h-[44px] app-card p-3.5 hover:border-brand-primary/60 active:scale-[0.98] text-right flex flex-col gap-2.5 transition-all"
              >
                <div className="w-10 h-10 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Zap className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-800 dark:text-slate-100">اتصال آیات</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                    پیوند آیات و شروع از وسط
                  </div>
                </div>
              </button>
            )}

            {onStartExam && (
              <button
                type="button"
                onClick={() => onStartExam(null)}
                className="min-h-[44px] app-card p-3.5 hover:border-brand-primary/60 active:scale-[0.98] text-right flex flex-col gap-2.5 transition-all"
              >
                <div className="w-10 h-10 rounded-xl bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-800 dark:text-slate-100">آزمون تخصصی</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                    ارزیابی جامع و کارنامه
                  </div>
                </div>
              </button>
            )}

            {onOpenTajweedLessons && (
              <button
                type="button"
                onClick={onOpenTajweedLessons}
                className="min-h-[44px] app-card p-3.5 hover:border-brand-primary/60 active:scale-[0.98] text-right flex flex-col gap-2.5 transition-all"
              >
                <div className="w-10 h-10 rounded-xl bg-amber-600/12 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Palette className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-800 dark:text-slate-100">درس‌های تجوید</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                    احکام رنگی با صوت منشاوی
                  </div>
                </div>
              </button>
            )}

            {onOpenMutashabihat && (
              <button
                type="button"
                onClick={onOpenMutashabihat}
                className="min-h-[44px] app-card p-3.5 hover:border-brand-primary/60 active:scale-[0.98] text-right flex flex-col gap-2.5 transition-all"
              >
                <div className="w-10 h-10 rounded-xl bg-cyan-500/12 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
                  <GitCompare className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-800 dark:text-slate-100">آیات مشابه</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                    مقایسهٔ تفاوت آیات شبیه‌به‌هم
                  </div>
                </div>
              </button>
            )}
          </div>
        </section>

        {/* آکاردئون ۱: مأموریت‌های امروز */}
        {dailyMissions.length > 0 && (
          <section className="app-card overflow-hidden">
            <button
              type="button"
              onClick={() => setShowMissions((v) => !v)}
              className="min-h-[44px] w-full p-4 flex items-center justify-between gap-2 text-right hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
            >
              <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100">
                <Gift className="w-4 h-4 text-rose-500" />
                <span>مأموریت‌های امروز</span>
                <span className="px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] font-bold">
                  {toFarsiNum(completedMissionsCount)} از {toFarsiNum(dailyMissions.length)}
                </span>
              </div>
              <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${showMissions ? "rotate-180" : ""}`} />
            </button>

            {showMissions && (
              <div className="px-4 pb-4 space-y-2 border-t border-termeh-border/50 dark:border-lapis-border/50 pt-3">
                {dailyMissions.map(({ mission, done, complete }) => {
                  const claimed = claimedMissions.includes(mission.kind);
                  return (
                    <div
                      key={mission.kind}
                      className="p-2.5 rounded-2xl bg-termeh-bg/60 dark:bg-lapis-bg/60 border border-termeh-border/70 dark:border-lapis-border/60 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                          {mission.titleFa}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {toFarsiNum(done)} از {toFarsiNum(mission.target)} • پاداش {toFarsiNum(mission.rewardGems)} عقیق
                        </div>
                      </div>
                      {claimed ? (
                        <span className="px-2.5 py-1 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold text-[11px] shrink-0">
                          دریافت شد
                        </span>
                      ) : complete ? (
                        <button
                          type="button"
                          onClick={() => void handleClaimMission(mission)}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shrink-0 transition-colors"
                        >
                          دریافت (+{toFarsiNum(mission.rewardGems)})
                        </button>
                      ) : (
                        <span className="px-2.5 py-1 rounded-xl bg-black/5 dark:bg-white/10 text-slate-500 dark:text-slate-300 font-bold text-[11px] shrink-0">
                          {toFarsiNum(done)}/{toFarsiNum(mission.target)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* آکاردئون ۲: پیش‌بینی مرور ۷ روزه و سرعت */}
        {(() => {
          const load = summarizeForecastLoad(forecastDays, paceMode);
          const maxBar = Math.max(load.cap, load.peakDay?.dueCount ?? 0, 1);
          return (
            <section className="app-card overflow-hidden">
              <button
                type="button"
                onClick={() => setShowForecast((v) => !v)}
                className="min-h-[44px] w-full p-4 flex items-center justify-between gap-2 text-right hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
              >
                <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100">
                  <Gauge className="w-4 h-4 text-brand-primary" />
                  <span>پیش‌بینی مرور ۷ روزه و سرعت</span>
                  <span className="px-2 py-0.5 rounded-full bg-brand-primary/10 text-brand-primaryDark dark:text-brand-primary text-[11px] font-bold">
                    {toFarsiNum(load.total7Days)} کارت
                  </span>
                </div>
                <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${showForecast ? "rotate-180" : ""}`} />
              </button>

              {showForecast && (
                <div className="px-4 pb-4 space-y-3 border-t border-termeh-border/50 dark:border-lapis-border/50 pt-3">
                  <div className="segmented-track">
                    {PACE_MODE_LIST.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPaceMode(m.id)}
                        className={`min-h-[44px] segmented-pill ${
                          paceMode === m.id
                            ? "bg-termeh-card dark:bg-lapis-card text-brand-primaryDark dark:text-brand-primary shadow-sm"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {m.labelFa} ({toFarsiNum(m.dailyReviewCap)})
                      </button>
                    ))}
                  </div>

                  {forecastDays.length > 0 && (
                    <div className="grid grid-cols-7 gap-1.5 items-end pt-1">
                      {forecastDays.map((d) => {
                        const over = d.dueCount > load.cap;
                        const heightPct = Math.max(10, Math.round((d.dueCount / maxBar) * 100));
                        return (
                          <div key={d.dayOffset} className="flex flex-col items-center gap-1">
                            <span
                              className={`text-[10px] font-black ${
                                over
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-slate-600 dark:text-slate-300"
                              }`}
                            >
                              {toFarsiNum(d.dueCount)}
                            </span>
                            <div className="w-full h-12 rounded-lg bg-black/[0.04] dark:bg-white/[0.06] flex items-end overflow-hidden p-0.5">
                              <div
                                className={`w-full rounded-md transition-all ${
                                  over ? "bg-rose-500" : d.dueCount > 0 ? "bg-brand-primary" : "bg-slate-300 dark:bg-slate-700"
                                }`}
                                style={{ height: `${heightPct}%` }}
                              />
                            </div>
                            <span className="text-[9px] font-bold text-slate-500 dark:text-slate-400 truncate max-w-full">
                              {d.dayOffset === 0 ? "امروز" : d.dayOffset === 1 ? "فردا" : `+${toFarsiNum(d.dayOffset)}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {load.overCapDays > 0 && (
                    <p className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                      در {toFarsiNum(load.overCapDays)} روز آینده بار مرور از سقف روزانهٔ {toFarsiNum(load.cap)} سؤال بیشتر است؛ پیشنهاد می‌شود پیشروی جدید را کمی آهسته‌تر کنید.
                    </p>
                  )}
                </div>
              )}
            </section>
          );
        })()}
      </main>
    </div>
  );
}
