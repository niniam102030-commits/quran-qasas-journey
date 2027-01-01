// src/pages/UnitsPage.tsx
// فهرست ۲۲ واحد (نیم‌صفحه) در قالب ۱۰ فصل داستانی سوره قصص با داشبورد برنامه امروز و بازشدن تدریجی.
import { useEffect, useState } from "react";
import { AnimatedProgressBar, AnimatedProgressRing, StaggerItem, StaggerList } from "../components/common/MotionPrimitives";
import confetti from "canvas-confetti";
import {
  Lock,
  Check,
  ChevronRight,
  ChevronDown,
  Play,
  Eye,
  GitCompare,
  Flame,
  Crown,
  Zap,
  Layers,
  Mic,
  CheckCircle2,
  BookOpen,
  X,
  ShieldCheck,
  Wrench,
  Circle,
} from "lucide-react";
import { ldb, DEFAULT_USER_PROFILE, type UnitProgressRow, type UserProfileRow } from "../db/learningDb";
import { LESSONS_PER_STAGE } from "../learning/mastery";
import { TESTOUT_MIN_QUESTIONS } from "../learning/testOut";
import { dailyReviewCapFor } from "../learning/pace";
import { buildTodayPlan, type TodayTask } from "../learning/todayPlan";
import { visibleStagesForGoals } from "../learning/tracks";
import { type MissionFacts } from "../learning/missions";
import { planMuraja } from "../learning/muraja";
import { buildBlindSpotPack, getLocalSaturdayWeekIso, MIN_BLINDSPOT_QUESTIONS, type BlindSpotPack } from "../learning/blindSpots";
import { STORY_CHAPTERS, chapterOfUnit, chapterProgress, type StoryChapter } from "../learning/chapters";
import type { ExamScope } from "../learning/examEngine";
import { getMeta, setMeta } from "../services/metaStore";
import { getActiveProfile, profileAvatarLetter } from "../services/profileManager";
import type { SurahPackMeta } from "../services/surahPackService";
import { getLocalDateIso } from "../services/profileService";
import { updateHomeWidget } from "../services/widgetBridge";
import { countServableDailyReview, type CycleKind } from "../store/useLearningStore";
import { usePreferencesStore } from "../store/usePreferencesStore";
import MushafHalfPage from "../components/mushaf/MushafHalfPage";
import TasmiModal from "../components/mushaf/TasmiModal";
import VocabPrescreenModal from "../components/learning/VocabPrescreenModal";
import StoryOrderGame from "../components/learning/StoryOrderGame";
import AqeeqIcon from "../components/common/AqeeqIcon";

interface UnitInfo extends UnitProgressRow {
  verseFrom?: number;
  verseTo?: number;
  page?: number;
  half?: string;
}

const STAGE_SHORT_LABELS: Record<number, string> = {
  1: "واژگان",
  2: "ترجمه",
  3: "ساخت آیه",
  4: "جای‌خالی",
  5: "قبل و بعد",
  6: "شماره",
  7: "یادآوری",
  8: "آزمون",
};

interface Props {
  onStartStage: (unitId: string, stage: number) => void;
  onStartTestOut?: (unitId: string) => void;
  onStartBlindSpots?: () => void;
  onStartCycleReview?: (kind: CycleKind) => void;
  onStartDrill?: (unitId?: string | null) => void;
  onStartExam?: (scope?: ExamScope | null) => void;
  onOpenTajweedLessons?: () => void;
  onOpenProfiles?: () => void;
  onOpenSurahs?: () => void;
  onOpenDevTools?: () => void;
  requestedMushafUnitId?: string | null;
  onConsumeRequestedMushaf?: () => void;
  onNavigateTab?: (tab: "mastery" | "settings") => void;
  onStartAudioQuiz?: () => void;
  onOpenMutashabihat?: () => void;
  onOpenPracticeHub?: () => void;
  onBack?: () => void;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
  syncVersion?: number;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
function toFarsiNum(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);
}

export default function UnitsPage({
  onStartStage,
  onStartTestOut,
  onStartBlindSpots,
  onStartCycleReview,
  onStartDrill,
  onStartExam,
  onOpenTajweedLessons,
  onOpenProfiles,
  onOpenSurahs,
  onOpenDevTools,
  requestedMushafUnitId,
  onConsumeRequestedMushaf,
  onNavigateTab: _onNavigateTab,
  onStartAudioQuiz: _onStartAudioQuiz,
  onOpenMutashabihat: _onOpenMutashabihat,
  onOpenPracticeHub: _onOpenPracticeHub,
  onBack,
  onRegisterBackHandler,
  syncVersion,
}: Props) {
  const [units, setUnits] = useState<UnitInfo[]>([]);
  const [unitQuestionCounts, setUnitQuestionCounts] = useState<Record<string, number>>({});
  const [unitSemanticReady, setUnitSemanticReady] = useState<Record<string, boolean>>({});
  const [testOutModalUnitId, setTestOutModalUnitId] = useState<string | null>(null);
  const [prescreenUnitId, setPrescreenUnitId] = useState<string | null>(null);
  const [tasmiUnit, setTasmiUnit] = useState<UnitInfo | null>(null);
  const [storyGameChapter, setStoryGameChapter] = useState<StoryChapter | null>(null);
  const [celebratedChapter, setCelebratedChapter] = useState<StoryChapter | null>(null);
  const [chapterMedals, setChapterMedals] = useState<string[]>([]);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [openChapters, setOpenChapters] = useState<Record<string, boolean>>({});
  const [showTodayList, setShowTodayList] = useState<boolean>(false);
  const [showUnitTools, setShowUnitTools] = useState<boolean>(false);
  const [debt, setDebt] = useState(0);
  const [todayTasks, setTodayTasks] = useState<TodayTask[]>([]);
  const [todayFacts, setTodayFacts] = useState<MissionFacts>({
    reviewAnswers: 0,
    lessonsCompleted: 0,
    tasmiCount: 0,
    precisionCorrect: 0,
    testOutAttempts: 0,
    cycleSessions: 0,
  });
  const paceMode = usePreferencesStore((s) => s.paceMode);
  const activeSurah = usePreferencesStore((s) => s.activeSurah);
  const devMode = usePreferencesStore((s) => s.devMode);
  const goals = usePreferencesStore((s) => s.goals);
  const visibleStages = visibleStagesForGoals(goals);
  const [activeSurahName, setActiveSurahName] = useState<string>("سوره قصص");
  const [profile, setProfile] = useState<UserProfileRow>(DEFAULT_USER_PROFILE);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Sub-view: Mushaf
  const [mushafUnitId, setMushafUnitId] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const now = new Date();
      const todayIso = getLocalDateIso(now);
      const weekIso = getLocalSaturdayWeekIso(now);

      const [
        prog,
        prof,
        allQs,
        allLex,
        allChunks,
        allAttempts,
        allConfusions,
        tasmiLog,
        savedClaimed,
        savedPack,
        savedCelebrated,
        savedMedals,
      ] = await Promise.all([
        ldb.unitProgress.toArray(),
        ldb.profile.get("main"),
        ldb.questions.toArray(),
        ldb.lexicon.toArray(),
        ldb.chunks.toArray(),
        ldb.attempts.toArray(),
        ldb.confusions.toArray(),
        getMeta<{ dateIso: string; at: number; unitId: string }[]>("tasmiiLog", []),
        getMeta<string[]>(`missionClaimed:${todayIso}`, []),
        getMeta<BlindSpotPack | null>("blindSpotPack", null),
        getMeta<string[]>("chapterCelebrated", []),
        getMeta<string[]>("chapterMedals", []),
      ]);
      setChapterMedals(savedMedals);

      const qCounts: Record<string, number> = {};
      for (const q of allQs) {
        qCounts[q.unitId] = (qCounts[q.unitId] ?? 0) + 1;
      }
      setUnitQuestionCounts(qCounts);
      const semReady: Record<string, boolean> = {};
      for (const l of allLex) semReady[l.unitId] = true;
      for (const c of allChunks) semReady[c.unitId] = true;
      setUnitSemanticReady(semReady);
      if (prof) setProfile(prof);

      let info = new Map<string, { verseFrom: number; verseTo: number; page: number; half: string }>();
      let orderById = new Map<string, number>();
      if (activeSurah === 28) {
        setActiveSurahName("سوره قصص");
        const manifestRes = await fetch(`${import.meta.env.BASE_URL || "/"}content/manifest.json`);
        if (!manifestRes.ok) throw new Error(`فهرست محتوا: ${manifestRes.status}`);
        const manifest = await manifestRes.json();
        info = new Map<string, { verseFrom: number; verseTo: number; page: number; half: string }>(
          manifest.units.map((u: { id: string; verseFrom: number; verseTo: number; page: number; half: string }) => [u.id, u])
        );
        orderById = new Map<string, number>(
          manifest.units.map((u: { id: string; order: number }) => [u.id, u.order] as [string, number])
        );
      } else {
        const packMeta = await getMeta<SurahPackMeta | null>(`surahPackMeta:${activeSurah}`, null);
        setActiveSurahName(packMeta?.nameFa || `سوره ${toFarsiNum(activeSurah)}`);
        const packUnits = packMeta?.units ?? [];
        info = new Map(packUnits.map((u) => [u.id, u]));
        orderById = new Map(packUnits.map((u, idx) => [u.id, u.order ?? idx + 1]));
      }

      const sorted = prog
        .filter((p) => info.has(p.unitId))
        .slice()
        .sort((a, b) => (orderById.get(a.unitId) ?? Number.MAX_SAFE_INTEGER) - (orderById.get(b.unitId) ?? Number.MAX_SAFE_INTEGER))
        .map((p) => ({ ...p, unlocked: true, ...info.get(p.unitId) }));
      setUnits(sorted);
      const activeStages = visibleStagesForGoals(usePreferencesStore.getState().goals);
      const firstIncompleteUnit =
        sorted.find((u) => activeStages.filter((s) => !!u.stagePassed[s]).length < activeStages.length) ?? sorted[0];
      setSelectedUnitId((prev) => {
        if (prev && sorted.some((u) => u.unitId === prev)) return prev;
        return firstIncompleteUnit?.unitId ?? null;
      });
      if (activeSurah === 28 && firstIncompleteUnit) {
        const activeCh = chapterOfUnit(firstIncompleteUnit.verseFrom ?? 1);
        if (activeCh) {
          setOpenChapters((prev) => (Object.keys(prev).length > 0 ? prev : { [activeCh.id]: true }));
        }
      }

      const currentDebt = await countServableDailyReview(now);
      setDebt(currentDebt);

      // L2: چرخه مراجعه
      const muraja = planMuraja(
        sorted.map((u, idx) => ({
          unitId: u.unitId,
          order: idx + 1,
          stage8PassedAt: u.stagePassed[8] ? u.updatedAt : null,
        })),
        now,
      );

      // L3: بسته هفتگی نقاط کور
      let pack = savedPack;
      if (!pack || pack.weekIso !== weekIso) {
        pack = buildBlindSpotPack({ confusions: allConfusions, attempts: allAttempts, now });
        await setMeta("blindSpotPack", pack);
      }

      // G3: آمار روزانه برای برنامه امروز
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
      setTodayFacts(facts);

      const passedUnits = sorted.filter((u) => !!u.stagePassed[8]);
      const firstIncomplete = sorted.find(
        (u) => activeStages.filter((s) => !!u.stagePassed[s]).length < activeStages.length,
      );
      const nextStage = firstIncomplete
        ? activeStages.find((s) => !firstIncomplete.stagePassed[s]) ?? activeStages[0] ?? 1
        : activeStages[0] ?? 1;

      void savedClaimed;

      // U1: برنامه امروز
      const tasks = buildTodayPlan({
        dueCount: currentDebt,
        reviewCap: dailyReviewCapFor(usePreferencesStore.getState().paceMode),
        currentUnitId: firstIncomplete?.unitId ?? null,
        currentStage: nextStage,
        allUnitsPassed: sorted.length > 0 && !firstIncomplete,
        tasmiDoneToday: facts.tasmiCount > 0,
        manzilUnitIds: muraja.manzil,
        blindSpotAvailable: pack.questionIds.length >= MIN_BLINDSPOT_QUESTIONS,
        lastPassedUnitId: passedUnits[passedUnits.length - 1]?.unitId ?? null,
        hasPassedUnit: passedUnits.length > 0,
      });
      setTodayTasks(tasks);

      // G1: جشن یک‌بارهٔ تکمیل فصل (فقط برای سوره قصص)
      if (activeSurah === 28) {
        const chapterInputs = sorted.map((u) => ({
          verseFrom: u.verseFrom ?? 1,
          stage8Passed: !!u.stagePassed[8],
        }));
        const newlyCompleted = STORY_CHAPTERS.find(
          (ch) => chapterProgress(ch, chapterInputs).complete && !savedCelebrated.includes(ch.id),
        );
        if (newlyCompleted) {
          setCelebratedChapter(newlyCompleted);
          await setMeta("chapterCelebrated", [...savedCelebrated, newlyCompleted.id]);
          try {
            confetti({ particleCount: 70, spread: 60, origin: { y: 0.65 } });
          } catch {
            // محیط تست بدون canvas
          }
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [syncVersion, paceMode, activeSurah, goals]);

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (testOutModalUnitId) {
        setTestOutModalUnitId(null);
        return true;
      }
      if (storyGameChapter) {
        setStoryGameChapter(null);
        return true;
      }
      if (prescreenUnitId) {
        setPrescreenUnitId(null);
        return true;
      }
      if (tasmiUnit) {
        setTasmiUnit(null);
        return true;
      }
      if (mushafUnitId) {
        setMushafUnitId(null);
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [onRegisterBackHandler, testOutModalUnitId, storyGameChapter, prescreenUnitId, tasmiUnit, mushafUnitId]);

  useEffect(() => {
    if (!requestedMushafUnitId || units.length === 0) return;
    const target = requestedMushafUnitId === "__FIRST__" ? units[0]?.unitId : requestedMushafUnitId;
    if (target) setMushafUnitId(target);
    onConsumeRequestedMushaf?.();
  }, [requestedMushafUnitId, units, onConsumeRequestedMushaf]);

  useEffect(() => {
    const first = todayTasks[0];
    void updateHomeWidget({
      todayTitle: first ? first.titleFa : "برنامهٔ امروز کامل شد",
      todayDetail: first ? first.detailFa : "آفرین! وظیفهٔ تازه‌ای برای امروز نیست",
      chillehDays: profile.chillehCurrentDays,
      dueCount: debt,
    });
  }, [todayTasks, profile.chillehCurrentDays, debt]);

  const isTaskDone = (task: TodayTask): boolean => {
    switch (task.kind) {
      case "REVIEW":
        return debt === 0;
      case "LESSON":
        return todayFacts.lessonsCompleted > 0;
      case "MANZIL":
        return todayFacts.cycleSessions > 0;
      case "BLINDSPOTS":
        return false;
      case "TASMI":
        return todayFacts.tasmiCount > 0;
      default:
        return false;
    }
  };

  const launchTodayTask = (task: TodayTask) => {
    switch (task.kind) {
      case "REVIEW":
        onStartStage("", 0);
        break;
      case "LESSON":
        if (task.unitId) onStartStage(task.unitId, task.stage ?? 1);
        break;
      case "MANZIL":
        onStartCycleReview?.("MANZIL");
        break;
      case "BLINDSPOTS":
        onStartBlindSpots?.();
        break;
      case "TASMI": {
        const target =
          units.find((u) => u.unitId === task.unitId) ??
          units.filter((u) => !!u.stagePassed[8]).slice(-1)[0];
        if (target) setTasmiUnit(target);
        break;
      }
      case "TESTOUT_SUGGEST":
        if (task.unitId) setTestOutModalUnitId(task.unitId);
        break;
    }
  };

  if (mushafUnitId) {
    return (
      <MushafHalfPage
        unitId={mushafUnitId}
        onClose={() => setMushafUnitId(null)}
        onOpenTajweedLessons={() => {
          setMushafUnitId(null);
          onOpenTajweedLessons?.();
        }}
        onStartPractice={() => {
          const u = units.find((x) => x.unitId === mushafUnitId);
          const nextStageForUnit = u
            ? visibleStages.find((s) => !u.stagePassed[s]) ?? visibleStages[0] ?? 1
            : visibleStages[0] ?? 1;
          onStartStage(mushafUnitId, nextStageForUnit);
        }}
      />
    );
  }

  const chapterProgressInput = units.map((u) => ({
    verseFrom: u.verseFrom ?? 1,
    stage8Passed: !!u.stagePassed[8],
  }));

  const completedUnitsCount = units.filter(
    (u) => visibleStages.length > 0 && visibleStages.every((s) => !!u.stagePassed[s]),
  ).length;
  const surahProgressPct = units.length > 0 ? Math.round((completedUnitsCount / units.length) * 100) : 0;
  const nextTask = todayTasks.find((t) => !isTaskDone(t)) ?? todayTasks[0] ?? null;
  const doneTasksCount = todayTasks.filter((t) => isTaskDone(t)).length;

  // گروه‌بندی واحدها بر اساس فصل برای باز و بسته‌شدن تمیز
  const unitGroups: { chapter: StoryChapter | null; items: { unit: UnitInfo; globalIdx: number }[] }[] = [];
  if (activeSurah === 28) {
    const byChapter = new Map<string, { chapter: StoryChapter; items: { unit: UnitInfo; globalIdx: number }[] }>();
    units.forEach((unit, globalIdx) => {
      const ch = chapterOfUnit(unit.verseFrom ?? 1);
      if (ch) {
        let entry = byChapter.get(ch.id);
        if (!entry) {
          entry = { chapter: ch, items: [] };
          byChapter.set(ch.id, entry);
          unitGroups.push(entry);
        }
        entry.items.push({ unit, globalIdx });
      }
    });
  } else {
    unitGroups.push({
      chapter: null,
      items: units.map((unit, globalIdx) => ({ unit, globalIdx })),
    });
  }

  return (
    <div dir="rtl" className="min-h-screen islamic-bg bg-termeh-bg dark:bg-lapis-bg text-slate-900 dark:text-slate-100 pb-24 select-none overflow-x-clip max-w-[100vw]">
      {/* هدر مینیمال و آرام */}
      <header className="app-header rose-header-motif">
        <div className="max-w-2xl mx-auto px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-transform flex items-center justify-center"
                title="بازگشت"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
            {onOpenSurahs ? (
              <button
                type="button"
                onClick={onOpenSurahs}
                title="تغییر سوره یا مدیریت بسته‌های سوره"
                className="min-h-[44px] py-2 px-3.5 rounded-full bg-brand-primary/10 hover:bg-brand-primary/15 text-brand-primaryDark dark:text-brand-primary font-extrabold text-xs flex items-center gap-1.5 transition-colors"
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span className="max-w-[8rem] truncate">{activeSurahName}</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
              </button>
            ) : (
              <span className="font-black text-sm text-slate-800 dark:text-slate-100 truncate">
                {activeSurahName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* نوار فشردهٔ چله و عقیق */}
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-termeh-card dark:bg-lapis-card border border-termeh-border/80 dark:border-lapis-border/70 text-xs font-black shadow-sm">
              <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400" title="روزهای چله انس">
                <Flame className="w-3.5 h-3.5 fill-amber-400" />
                <span>{toFarsiNum(profile.chillehCurrentDays)}</span>
              </span>
              <span className="w-px h-3.5 bg-termeh-border dark:bg-lapis-border" />
              <span className="flex items-center gap-1 text-rose-700 dark:text-rose-300" title="عقیق">
                <AqeeqIcon className="w-3.5 h-3.5" />
                <span>{toFarsiNum(profile.aqeeqGems)}</span>
              </span>
            </div>

            {devMode && onOpenDevTools && (
              <button
                type="button"
                onClick={onOpenDevTools}
                title="ابزار توسعه‌دهنده"
                className="w-11 h-11 rounded-full bg-violet-600 text-white flex items-center justify-center shadow-sm hover:brightness-105 transition-all"
              >
                <Wrench className="w-4 h-4" />
              </button>
            )}

            {onOpenProfiles && (() => {
              const activeProf = getActiveProfile();
              return (
                <button
                  type="button"
                  onClick={onOpenProfiles}
                  title={`پروفایل فعال: ${activeProf.name}`}
                  className="w-11 h-11 rounded-full bg-brand-primary text-white font-black text-sm flex items-center justify-center shadow-sm hover:brightness-105 transition-all"
                >
                  {profileAvatarLetter(activeProf.name)}
                </button>
              );
            })()}
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto p-4 sm:p-5 space-y-5">
        {error && (
          <div role="alert" className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-sm">
            <p className="font-bold">خطا در بارگذاری داده‌ها: {error}</p>
            <button type="button" onClick={() => void loadData()} className="min-h-[44px] mt-2 rounded-xl bg-rose-600 px-4 py-2 text-xs text-white font-bold">تلاش دوباره</button>
          </div>
        )}

        {/* کارت اصلی «ادامهٔ یادگیری» — آرام، شفاف، یک نقطهٔ شروع واضح */}
        <section className="app-card p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-4">
            <AnimatedProgressRing
              percent={surahProgressPct}
              size={78}
              strokeWidth={7}
              color="rgb(var(--brand-primary))"
              trackColor="rgb(var(--brand-primary) / 0.14)"
            >
              <div className="text-center leading-none">
                <span className="block text-lg font-black text-brand-primary dark:text-brand-primary">
                  {toFarsiNum(surahProgressPct)}٪
                </span>
              </div>
            </AnimatedProgressRing>

            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-brand-primary/12 text-brand-primary dark:text-brand-primary">
                  {activeSurahName}
                </span>
                {debt > 0 && (
                  <button
                    type="button"
                    onClick={() => onStartStage("", 0)}
                    className="min-h-[44px] text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-brand-amber/15 text-amber-800 dark:text-brand-amber hover:brightness-95 active:scale-95 transition-all cursor-pointer"
                  >
                    {toFarsiNum(debt)} مرور آماده
                  </button>
                )}
              </div>
              <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-slate-100 leading-snug">
                {nextTask ? nextTask.titleFa : "برنامهٔ امروز کامل شد!"}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {nextTask
                  ? `${nextTask.detailFa} • ${toFarsiNum(completedUnitsCount)} از ${toFarsiNum(units.length)} نیم‌صفحه`
                  : "آفرین به استمرار شما؛ می‌توانید آزادانه هر نیم‌صفحه‌ای را تمرین کنید."}
              </p>
            </div>
          </div>

          {nextTask && (
            <button
              type="button"
              onClick={() => launchTodayTask(nextTask)}
              className="w-full btn-3d-primary py-3.5 text-sm flex items-center justify-center gap-2"
            >
              <Play className="w-4 h-4 fill-white" />
              <span>{isTaskDone(nextTask) ? "تمرین مجدد" : "ادامهٔ یادگیری"}</span>
            </button>
          )}

          {todayTasks.length > 0 && (
            <div className="pt-2 border-t border-termeh-border/60 dark:border-lapis-border/50">
              <button
                type="button"
                onClick={() => setShowTodayList((v) => !v)}
                className="min-h-[44px] w-full flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-brand-primaryDark dark:hover:text-brand-primary py-1 transition-colors"
              >
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-brand-success" />
                  <span>برنامهٔ امروز ({toFarsiNum(doneTasksCount)} از {toFarsiNum(todayTasks.length)})</span>
                </span>
                <ChevronDown className={`w-4 h-4 transition-transform ${showTodayList ? "rotate-180" : ""}`} />
              </button>

              {showTodayList && (
                <div className="mt-2.5 space-y-1.5">
                  {todayTasks.map((task, idx) => {
                    const done = isTaskDone(task);
                    return (
                      <button
                        key={`${task.kind}-${idx}`}
                        type="button"
                        onClick={() => launchTodayTask(task)}
                        className={`min-h-[44px] min-w-[44px] w-full text-right p-2.5 rounded-2xl border flex items-center justify-between gap-2 transition-colors ${
                          done
                            ? "bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200/80 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300"
                            : "bg-termeh-bg/60 dark:bg-lapis-bg/60 border-termeh-border/70 dark:border-lapis-border/60 hover:border-brand-primary/60"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                              done
                                ? "bg-emerald-600 text-white"
                                : "border-2 border-slate-300 dark:border-slate-600"
                            }`}
                          >
                            {done && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <div className="min-w-0">
                            <div className={`text-xs font-bold truncate ${done ? "line-through opacity-75" : ""}`}>
                              {task.titleFa}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {task.detailFa}
                            </div>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-slate-400 rotate-180 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>

        {debt >= 40 && (
          <div className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-900 dark:text-rose-200 flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold">هشدار سقف بدهی مرور: </span>
              <span>
                بدهی مرور شما {toFarsiNum(debt)} کارت است (سقف مجاز: ۴۰). واحدهای بعد تا انجام مرورها بسته می‌مانند، اما می‌توانید مرور روزانه و مراحل قبلی را آزادانه تمرین کنید.
              </span>
            </div>
          </div>
        )}

        {celebratedChapter && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 flex items-center justify-between gap-3">
            <div className="text-xs sm:text-sm font-black text-emerald-900 dark:text-emerald-200">
              فصل «{celebratedChapter.titleFa}» کامل شد 📖
            </div>
            <button
              type="button"
              onClick={() => setCelebratedChapter(null)}
              className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 flex items-center justify-center"
              aria-label="بستن اعلان"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* فهرست فصل‌ها و نیم‌صفحه‌ها */}
        <section className="space-y-3">
          {units.length === 0 && !error && loading && (
            <div className="app-card p-8 text-center space-y-3">
              <div className="w-8 h-8 mx-auto border-4 border-brand-primary border-t-transparent rounded-full animate-spin" />
              <p className="text-sm font-bold text-slate-700 dark:text-slate-300">در حال آماده‌سازی نقشه سفر {activeSurahName}...</p>
            </div>
          )}
          {!loading && !error && units.length === 0 && (
            <div role="status" className="app-card p-6 text-center text-sm text-slate-600 dark:text-slate-400">
              هیچ واحدی در محتوای محلی پیدا نشد. همگام‌سازی محتوا را دوباره اجرا کنید.
            </div>
          )}

          {unitGroups.map((group) => {
            const chapter = group.chapter;
            const chProg = chapter ? chapterProgress(chapter, chapterProgressInput) : null;
            const isChapterOpen = chapter ? Boolean(openChapters[chapter.id]) : true;

            return (
              <div key={chapter ? chapter.id : "single-group"} className="space-y-2.5">
                {chapter && chProg && (
                  <div className="rounded-2xl bg-termeh-card dark:bg-lapis-card border border-termeh-border/80 dark:border-lapis-border/70 overflow-hidden shadow-sm">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenChapters((prev) => ({ ...prev, [chapter.id]: !isChapterOpen }))
                      }
                      className="min-h-[44px] w-full p-3.5 sm:p-4 flex items-center justify-between gap-3 text-right hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="px-2.5 py-1 rounded-xl bg-brand-primary/12 text-brand-primaryDark dark:text-brand-primary text-[11px] font-black shrink-0">
                          فصل {toFarsiNum(chapter.order)}
                        </span>
                        <div className="min-w-0">
                          <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                            <span>{chapter.titleFa}</span>
                            {chapterMedals.includes(chapter.id) && (
                              <span title="مدال قبولی آزمون پایان فصل" aria-label="مدال فصل">🏅</span>
                            )}
                          </h2>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            آیات {toFarsiNum(chapter.verseFrom)} تا {toFarsiNum(chapter.verseTo)} • {toFarsiNum(chProg.done)} از {toFarsiNum(chProg.total)} نیم‌صفحه
                          </p>
                        </div>
                      </div>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${
                          isChapterOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {isChapterOpen && (
                      <div className="px-4 pb-3.5 pt-1 border-t border-termeh-border/50 dark:border-lapis-border/50 flex flex-wrap items-center justify-between gap-2 bg-termeh-bg/40 dark:bg-lapis-bg/30">
                        <p className="text-xs text-slate-600 dark:text-slate-300">{chapter.teaserFa}</p>
                        <div className="flex items-center gap-2 shrink-0">
                          {onStartExam && (
                            <button
                              type="button"
                              onClick={() =>
                                onStartExam({
                                  type: "chapter",
                                  id: chapter.id,
                                  labelFa: `فصل ${toFarsiNum(chapter.order)}: ${chapter.titleFa}`,
                                })
                              }
                              className="min-h-[44px] py-1.5 px-3 rounded-xl bg-brand-primary/12 hover:bg-brand-primary/20 text-brand-primaryDark dark:text-brand-primary font-bold text-xs flex items-center gap-1 transition-colors"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>آزمون فصل</span>
                            </button>
                          )}
                          {(chProg.complete || devMode) && (
                            <button
                              type="button"
                              onClick={() => setStoryGameChapter(chapter)}
                              className="min-h-[44px] py-2 px-3.5 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 font-bold text-xs flex items-center gap-1 transition-colors"
                            >
                              <BookOpen className="w-3.5 h-3.5" />
                              <span>ترتیب وقایع</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {isChapterOpen && (
                  <StaggerList className="space-y-2.5 pr-0 sm:pr-2">
                    {group.items.map(({ unit: u, globalIdx }) => {
                      const hasUnitQuestions = (unitQuestionCounts[u.unitId] ?? 0) > 0;
                      const hasSemanticContent = hasUnitQuestions || !!unitSemanticReady[u.unitId];
                      const playableStages = hasSemanticContent
                        ? visibleStages
                        : u.verseFrom && u.verseTo
                        ? visibleStages.filter((s) => s >= 3)
                        : [];
                      const passedCount = playableStages.filter((s) => !!u.stagePassed[s]).length;
                      const unitPct = playableStages.length > 0 ? Math.round((passedCount / playableStages.length) * 100) : 0;
                      const isComplete = playableStages.length > 0 && passedCount === playableStages.length;
                      const isExpanded = selectedUnitId === u.unitId;
                      const activeStage = playableStages.find((s) => !u.stagePassed[s]) ?? playableStages[0] ?? 3;

                      return (
                        <StaggerItem key={u.unitId}>
                        <div
                          className={`rounded-2xl border transition-all duration-150 ${
                            isExpanded
                              ? "bg-termeh-card dark:bg-lapis-card border-brand-primary/60 shadow-sm p-4 space-y-4"
                              : "bg-termeh-card/95 dark:bg-lapis-card/90 border-termeh-border/80 dark:border-lapis-border/70 hover:border-brand-primary/45 active:scale-[0.99]"
                          }`}
                        >
                          {/* سرصفحهٔ فشردهٔ واحد */}
                          <div
                            className={`min-h-[44px] flex items-center justify-between gap-3 ${isExpanded ? "" : "p-3.5 cursor-pointer"}`}
                            onClick={() => {
                              if (!isExpanded) {
                                setSelectedUnitId(u.unitId);
                                setShowUnitTools(false);
                              }
                            }}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedUnitId(isExpanded ? null : u.unitId);
                                setShowUnitTools(false);
                              }}
                              className="min-h-[44px] flex items-center gap-3 text-right min-w-0 flex-1"
                            >
                              <div
                                className={`w-10 h-10 rounded-xl flex items-center justify-center font-black text-xs shrink-0 transition-colors ${
                                  isComplete
                                    ? "bg-brand-success text-white shadow-sm"
                                    : isExpanded
                                    ? "bg-brand-primary text-white shadow-sm"
                                    : "bg-termeh-bg dark:bg-lapis-bg text-slate-700 dark:text-slate-200 border border-termeh-border dark:border-lapis-border"
                                }`}
                              >
                                {isComplete ? <Crown className="w-4 h-4" /> : toFarsiNum(globalIdx + 1)}
                              </div>
                              <div className="min-w-0 flex-1 space-y-1">
                                <h3 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100 truncate">
                                  صفحه {toFarsiNum(u.page || "")} • {u.half === "a" ? "نیمه اول" : "نیمه دوم"}
                                </h3>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  آیات {toFarsiNum(u.verseFrom || 1)} تا {toFarsiNum(u.verseTo || 1)}
                                  {playableStages.length > 0
                                    ? ` • ${toFarsiNum(passedCount)} از ${toFarsiNum(playableStages.length)} مرحله`
                                    : " • متن قرآن و آزمون"}
                                </p>
                                {playableStages.length > 0 && passedCount > 0 && (
                                  <AnimatedProgressBar
                                    percent={unitPct}
                                    heightClass="h-1.5"
                                    barClassName={isComplete ? "bg-brand-success" : "bg-brand-primary"}
                                  />
                                )}
                              </div>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setMushafUnitId(u.unitId);
                                }}
                                title="نمایش متن قرآن و تلاوت این نیم‌صفحه"
                                className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl bg-brand-recite/10 text-brand-recite hover:bg-brand-recite/20 active:scale-95 transition-all cursor-pointer flex items-center justify-center"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedUnitId(isExpanded ? null : u.unitId);
                                  setShowUnitTools(false);
                                }}
                                aria-label={isExpanded ? "بستن واحد" : "باز کردن واحد"}
                                className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors flex items-center justify-center"
                              >
                                <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />
                              </button>
                            </div>
                          </div>

                          {/* جزئیات واحد بازشده */}
                          {isExpanded && (
                            <div className="space-y-3.5 pt-1">
                              {!hasSemanticContent && (
                                <div className="p-3 rounded-2xl bg-brand-amber/10 dark:bg-slate-800/70 border border-brand-amber/30 dark:border-slate-700 text-[11px] font-bold text-amber-900 dark:text-brand-amber text-center">
                                  مراحل حفظ و ساختار (۳ تا ۸) به‌صورت هوشمند از متن قرآن فعال هستند؛ مراحل واژگان و ترجمه پس از انتشار بستهٔ کامل این سوره اضافه می‌شوند.
                                </div>
                              )}
                              {playableStages.length > 0 && (
                                <>
                                  {/* دکمهٔ اصلی شروع مرحله جاری + مصحف و تلاوت */}
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => onStartStage(u.unitId, activeStage)}
                                      className="flex-1 btn-3d-primary py-2.5 px-4 text-xs sm:text-sm flex items-center justify-center gap-2 min-h-[44px]"
                                    >
                                      <Play className="w-4 h-4 fill-white" />
                                      <span>
                                        {isComplete
                                          ? `مرور مرحله ${toFarsiNum(playableStages[0] ?? 1)}: ${STAGE_SHORT_LABELS[playableStages[0] ?? 1]}`
                                          : `شروع مرحله ${toFarsiNum(activeStage)}: ${STAGE_SHORT_LABELS[activeStage]}`}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setMushafUnitId(u.unitId)}
                                      className="btn-3d-recite py-2.5 px-3.5 text-xs flex items-center gap-1.5 min-h-[44px]"
                                    >
                                      <Eye className="w-4 h-4" />
                                      <span>متن قرآن</span>
                                    </button>
                                  </div>

                                  {/* شبکهٔ تمیز مراحل فعال */}
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                    {playableStages.map((s) => {
                                      const passed = !!u.stagePassed[s];
                                      const lessonsDone = passed ? LESSONS_PER_STAGE : (u.stageLessons?.[s] ?? 0);
                                      const inProgress = !passed && lessonsDone > 0;
                                      const isActive = activeStage === s && !isComplete;

                                      return (
                                        <button
                                          key={s}
                                          type="button"
                                          onClick={() => onStartStage(u.unitId, s)}
                                          className={`min-h-[44px] min-w-[44px] p-2.5 rounded-2xl border text-right flex items-center gap-2 transition-all active:scale-[0.98] ${
                                            passed
                                              ? "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300"
                                              : isActive
                                              ? "bg-brand-primary/10 border-brand-primary text-brand-primaryDark dark:text-brand-primary font-extrabold"
                                              : "bg-termeh-bg/60 dark:bg-lapis-bg/60 border-termeh-border/70 dark:border-lapis-border/60 text-slate-700 dark:text-slate-200 hover:border-brand-primary/50"
                                          }`}
                                        >
                                          <span
                                            className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 text-[11px] font-black ${
                                              passed
                                                ? "bg-emerald-500 text-white"
                                                : isActive
                                                ? "bg-brand-primary text-white"
                                                : "bg-black/5 dark:bg-white/10 text-slate-500 dark:text-slate-400"
                                            }`}
                                          >
                                            {passed ? (
                                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                                            ) : isActive ? (
                                              <Play className="w-3 h-3 fill-white" />
                                            ) : (
                                              <Circle className="w-3 h-3 opacity-60" />
                                            )}
                                          </span>
                                          <div className="min-w-0">
                                            <div className="text-xs font-bold truncate">
                                              {toFarsiNum(s)}. {STAGE_SHORT_LABELS[s]}
                                            </div>
                                            {inProgress && (
                                              <div className="text-[10px] opacity-80">
                                                درس {toFarsiNum(lessonsDone)}/{toFarsiNum(LESSONS_PER_STAGE)}
                                              </div>
                                            )}
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </>
                              )}

                              {/* ابزارهای بیشتر این واحد (کشویی) */}
                              <div className="pt-2 border-t border-termeh-border/50 dark:border-lapis-border/50">
                                <button
                                  type="button"
                                  onClick={() => setShowUnitTools((v) => !v)}
                                  className="min-h-[44px] w-full flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 py-1 transition-colors"
                                >
                                  <span>ابزارهای بیشتر این واحد</span>
                                  <ChevronDown className={`w-4 h-4 transition-transform ${showUnitTools ? "rotate-180" : ""}`} />
                                </button>

                                {showUnitTools && (
                                  <div className="grid grid-cols-2 gap-2 pt-2">
                                    <button
                                      type="button"
                                      onClick={() => setTasmiUnit(u)}
                                      className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl bg-sky-50/80 hover:bg-sky-100 dark:bg-sky-950/40 border border-sky-200/80 dark:border-sky-800/60 text-sky-800 dark:text-sky-300 text-xs font-bold flex items-center gap-2 transition-colors"
                                    >
                                      <Mic className="w-3.5 h-3.5 shrink-0" />
                                      <span>ازبرخوانی از حفظ</span>
                                    </button>
                                    {onStartDrill && (
                                      <button
                                        type="button"
                                        onClick={() => onStartDrill(u.unitId)}
                                        className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl bg-indigo-50/80 hover:bg-indigo-100 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/60 text-indigo-800 dark:text-indigo-300 text-xs font-bold flex items-center gap-2 transition-colors"
                                      >
                                        <GitCompare className="w-3.5 h-3.5 shrink-0" />
                                        <span>اتصال آیات</span>
                                      </button>
                                    )}
                                    {goals.vocab && hasSemanticContent && (!u.stagePassed[1] || devMode) && (
                                      <button
                                        type="button"
                                        onClick={() => setPrescreenUnitId(u.unitId)}
                                        className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl bg-emerald-50/80 hover:bg-emerald-100 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold flex items-center gap-2 transition-colors"
                                      >
                                        <Layers className="w-3.5 h-3.5 shrink-0" />
                                        <span>واژه‌های بلدشده</span>
                                      </button>
                                    )}
                                    {playableStages.length >= 2 && (!isComplete || devMode) && onStartTestOut && (
                                      <button
                                        type="button"
                                        disabled={hasUnitQuestions && (unitQuestionCounts[u.unitId] ?? 0) < TESTOUT_MIN_QUESTIONS}
                                        onClick={() => setTestOutModalUnitId(u.unitId)}
                                        className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl bg-violet-50/80 hover:bg-violet-100 dark:bg-violet-950/40 border border-violet-200/80 dark:border-violet-800/60 text-violet-800 dark:text-violet-300 text-xs font-bold flex items-center gap-2 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                                      >
                                        <Zap className="w-3.5 h-3.5 shrink-0" />
                                        <span>آزمون میانبر</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                        </StaggerItem>
                      );
                    })}
                  </StaggerList>
                )}
              </div>
            );
          })}
        </section>
      </main>

      {/* Half-Page Tasmi Modal (F2) */}
      {tasmiUnit && (
        <TasmiModal
          unitId={tasmiUnit.unitId}
          page={tasmiUnit.page}
          half={tasmiUnit.half}
          verseFrom={tasmiUnit.verseFrom}
          verseTo={tasmiUnit.verseTo}
          onClose={() => {
            setTasmiUnit(null);
            void loadData();
          }}
          onStartReview={() => onStartStage("", 0)}
        />
      )}

      {/* Vocab Pre-Screen Modal (F4) */}
      {prescreenUnitId && (
        <VocabPrescreenModal
          unitId={prescreenUnitId}
          onClose={() => {
            setPrescreenUnitId(null);
            void loadData();
          }}
          onStartStage1={(uid) => onStartStage(uid, 1)}
        />
      )}

      {/* Story Order Game Modal (L5) */}
      {storyGameChapter && (
        <StoryOrderGame
          chapter={storyGameChapter}
          onClose={() => {
            setStoryGameChapter(null);
            void loadData();
          }}
        />
      )}

      {/* Test-Out Confirmation Modal */}
      {testOutModalUnitId && onStartTestOut && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1a2332] p-5 sm:p-6 rounded-3xl max-w-sm w-full shadow-2xl border-2 border-violet-200 dark:border-violet-900 space-y-4 text-right">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 flex items-center justify-center shrink-0">
                <Zap className="w-5 h-5" />
              </div>
              <h3 className="font-black text-base text-slate-900 dark:text-white">آزمون میانبر واحد</h3>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              اگر این نیم‌صفحه را از قبل بلدی، با یک آزمون ۲۸ سؤالی می‌توانی همهٔ مراحلش را یکجا بگذرانی. شرط قبولی: حداقل ۹۰٪ بدون راهنما. اگر قبول نشوی، هیچ مرحله‌ای ثبت نمی‌شود ولی پاسخ‌هایت برای مرور هوشمند ذخیره می‌شوند.
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const uid = testOutModalUnitId;
                  setTestOutModalUnitId(null);
                  onStartTestOut(uid);
                }}
                className="min-h-[44px] flex-1 py-2.5 px-3 rounded-2xl bg-violet-600 hover:bg-violet-700 border-b-4 border-violet-800 active:border-b-0 active:translate-y-0.5 text-white font-black text-xs transition-all"
              >
                شروع آزمون میانبر
              </button>
              <button
                type="button"
                onClick={() => setTestOutModalUnitId(null)}
                className="min-h-[44px] flex-1 py-2.5 px-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs"
              >
                انصراف
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
