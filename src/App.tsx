// src/App.tsx
import { useState, useEffect, useRef, useCallback } from "react";
import { AnimatePresence, MotionConfig } from "framer-motion";
import { PageTransition } from "./components/common/MotionPrimitives";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { usePreferencesStore } from "./store/usePreferencesStore";
import { BottomNav, type NavTab } from "./components/layout/BottomNav";
import { syncContent } from "./services/contentLoader";
import { getMeta, setMeta } from "./services/metaStore";
import { ldb } from "./db/learningDb";
import { syncDailyReminder } from "./services/reminderService";
import { loadFsrsTuningFromMeta, runDailyFsrsTuningIfNeeded } from "./services/fsrsTuningService";
import { initProfileRegistry } from "./services/profileManager";
import { restoreAutoBackupIfNeeded, saveAutoBackupNow } from "./services/autoBackupService";
import { useLearningStore, type CycleKind } from "./store/useLearningStore";
import type { ExamScope } from "./learning/examEngine";
import UnitsPage from "./pages/UnitsPage";
import LearningSessionPage from "./pages/LearningSessionPage";
import AudioQuizPage from "./pages/AudioQuizPage";
import ExamPage from "./pages/ExamPage";
import TajweedLessonsPage from "./pages/TajweedLessonsPage";
import ProfilesPage from "./pages/ProfilesPage";
import SurahsPage from "./pages/SurahsPage";
import MasteryPage from "./pages/MasteryPage";
import SettingsPage from "./pages/SettingsPage";
import { ChillehProfilePage } from "./pages/ChillehProfilePage";
import PracticeHubPage from "./pages/PracticeHubPage";
import VocabBookPage from "./pages/VocabBookPage";
import AudioLessonPage from "./pages/AudioLessonPage";
import MutashabihatModal from "./components/mushaf/MutashabihatModal";
import OnboardingFlow, { ONBOARDING_STORAGE_KEY } from "./components/onboarding/OnboardingFlow";
import DevModeModal from "./components/dev/DevModeModal";

export type AppView =
  | "units"
  | "mastery"
  | "practice"
  | "profile"
  | "settings"
  | "session"
  | "audioQuiz"
  | "exam"
  | "tajweed"
  | "profiles"
  | "surahs"
  | "vocabBook"
  | "audioLesson";

export default function App() {
  const [currentView, setCurrentView] = useState<AppView>("units");
  const returnViewRef = useRef<NavTab>("units");
  const navigateToSubView = (view: AppView, fallbackReturn: NavTab = "units") => {
    const cur = currentView;
    returnViewRef.current =
      cur === "units" || cur === "mastery" || cur === "practice" || cur === "profile" || cur === "settings"
        ? cur
        : fallbackReturn;
    setCurrentView(view);
  };
  const goBackFromSubView = (defaultTarget: NavTab = "units") => {
    const target = returnViewRef.current || defaultTarget;
    returnViewRef.current = "units";
    setCurrentView(target);
  };
  const [examInitialScope, setExamInitialScope] = useState<ExamScope | null>(null);
  const [session, setSession] = useState<{
    unitId: string;
    stage: number;
    remedialTag?: string | null;
    cycleKind?: CycleKind | null;
    reciteKind?: "hunt" | "exam" | "witness" | null;
  } | null>(null);
  const [mutashabihatVerse, setMutashabihatVerse] = useState<number | null | false>(false);
  const [showDevModal, setShowDevModal] = useState(false);
  const [requestedMushafUnitId, setRequestedMushafUnitId] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncProgress, setSyncProgress] = useState<{ done: number; total: number } | null>(null);
  const [syncVersion, setSyncVersion] = useState<number>(0);
  const [syncing, setSyncing] = useState(true);
  const [needsOnboarding, setNeedsOnboarding] = useState<boolean | null>(null);

  const runContentSync = async () => {
    initProfileRegistry();
    try {
      void navigator.storage?.persist?.();
    } catch {
      // ignore unsupported persistent storage API
    }
    setSyncing(true);
    setSyncError(null);
    setSyncProgress(null);
    await restoreAutoBackupIfNeeded().catch(() => {});
    return syncContent((done, total) => setSyncProgress({ done, total }))
      .then(async () => {
        await loadFsrsTuningFromMeta();
        void runDailyFsrsTuningIfNeeded();
        const metaDone = await getMeta<boolean>("onboardingDone", false);
        let lsDone = false;
        try {
          lsDone = typeof localStorage !== "undefined" && localStorage.getItem(ONBOARDING_STORAGE_KEY) === "true";
        } catch {
          // ignore storage access errors
        }
        let hasExistingData = false;
        if (!metaDone && !lsDone) {
          const [attemptsCount, cardsCount, audioCount, progressRows] = await Promise.all([
            ldb.attempts.count(),
            ldb.cards.count(),
            ldb.surahAudioCache.count(),
            ldb.unitProgress.toArray(),
          ]);
          const hasStageProgress = progressRows.some(
            (p) =>
              Object.values(p.stagePassed ?? {}).some(Boolean) ||
              Object.values(p.stageLessons ?? {}).some((n) => n > 0),
          );
          hasExistingData = attemptsCount > 0 || cardsCount > 0 || audioCount > 0 || hasStageProgress;
        }
        const onboardingComplete = metaDone || lsDone || hasExistingData;
        if (onboardingComplete) {
          if (!metaDone) await setMeta("onboardingDone", true);
          try {
            if (!lsDone && typeof localStorage !== "undefined") {
              localStorage.setItem(ONBOARDING_STORAGE_KEY, "true");
            }
          } catch {
            // ignore storage access errors
          }
        }
        setNeedsOnboarding(!onboardingComplete);
        setSyncVersion((v) => v + 1);
        setSyncError(null);
        void syncDailyReminder({ requestPermission: false });
        void saveAutoBackupNow();
      })
      .catch((e) => setSyncError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        setSyncing(false);
        setSyncProgress(null);
      });
  };

  useEffect(() => {
    void runContentSync();
  }, []);

  const initPreferences = usePreferencesStore((s) => s.initPreferences);

  useEffect(() => {
    initPreferences();
  }, [initPreferences]);

  useEffect(() => {
    const onVisChange = () => {
      if (document.visibilityState === "hidden") {
        void saveAutoBackupNow();
      }
    };
    const onPageHide = () => {
      void saveAutoBackupNow();
    };
    document.addEventListener("visibilitychange", onVisChange);
    window.addEventListener("pagehide", onPageHide);

    let appStateHandlePromise: Promise<{ remove: () => Promise<void> }> | null = null;
    if (Capacitor.isNativePlatform()) {
      appStateHandlePromise = CapApp.addListener("appStateChange", ({ isActive }) => {
        if (!isActive) void saveAutoBackupNow();
      });
    }

    return () => {
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("pagehide", onPageHide);
      if (appStateHandlePromise) {
        void appStateHandlePromise.then((h) => h.remove());
      }
    };
  }, []);

  // مدیریت دکمهٔ سخت‌افزاری Back گوشی (اندروید / Capacitor) هماهنگ با ناوبری داخلی
  const unitsBackHandlerRef = useRef<(() => boolean) | null>(null);
  const registerUnitsBackHandler = useCallback((fn: (() => boolean) | null) => {
    unitsBackHandlerRef.current = fn;
  }, []);

  const backStateRef = useRef({ currentView, showDevModal, mutashabihatVerse });
  useEffect(() => {
    backStateRef.current = { currentView, showDevModal, mutashabihatVerse };
  }, [currentView, showDevModal, mutashabihatVerse]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    const listenerPromise = CapApp.addListener("backButton", () => {
      if (!active) return;
      const st = backStateRef.current;
      if (st.showDevModal) {
        setShowDevModal(false);
        return;
      }
      if (st.mutashabihatVerse !== false) {
        setMutashabihatVerse(false);
        return;
      }
      if (st.currentView === "session") {
        setSession(null);
        setCurrentView("units");
        return;
      }
      if (st.currentView === "exam") {
        setExamInitialScope(null);
        useLearningStore.setState({ status: "idle", examState: null, lastResult: null });
        goBackFromSubView("units");
        return;
      }
      if (st.currentView === "audioQuiz" || st.currentView === "tajweed" || st.currentView === "profiles" || st.currentView === "surahs") {
        goBackFromSubView("units");
        return;
      }
      if (st.currentView === "vocabBook" || st.currentView === "audioLesson") {
        setCurrentView("practice");
        return;
      }
      if (st.currentView !== "units") {
        setCurrentView("units");
        return;
      }
      if (unitsBackHandlerRef.current?.()) {
        return;
      }
      void CapApp.exitApp();
    });
    return () => {
      active = false;
      void listenerPromise.then((h) => h.remove());
    };
  }, []);

  const handleStartStage = (unitId: string, stage: number) => {
    setSession({ unitId, stage, remedialTag: null });
    setCurrentView("session");
  };

  const handleStartTestOut = (unitId: string) => {
    setSession({ unitId, stage: -2, remedialTag: null });
    setCurrentView("session");
  };

  const handleStartDailyReview = () => {
    setSession({ unitId: "", stage: 0, remedialTag: null, cycleKind: null });
    setCurrentView("session");
  };

  const handleStartRemedial = (tag: string | null = null) => {
    setSession({ unitId: "", stage: -1, remedialTag: tag, cycleKind: null });
    setCurrentView("session");
  };

  const handleStartBlindSpots = () => {
    setSession({ unitId: "", stage: -3, remedialTag: "blindspots", cycleKind: null });
    setCurrentView("session");
  };

  const handleStartCycleReview = (kind: CycleKind) => {
    setSession({ unitId: "", stage: -4, remedialTag: null, cycleKind: kind });
    setCurrentView("session");
  };

  const handleStartDrill = (unitId: string | null = null) => {
    setSession({ unitId: unitId ?? "", stage: -5, remedialTag: null, cycleKind: null });
    setCurrentView("session");
  };

  const handleStartReciteDrill = (kind: "hunt" | "exam" | "witness") => {
    setSession({ unitId: "", stage: -6, remedialTag: null, cycleKind: null, reciteKind: kind });
    setCurrentView("session");
  };

  const handleStartExam = (scope: ExamScope | null = null) => {
    setExamInitialScope(scope);
    setCurrentView("exam");
  };

  const handleExitSession = () => {
    setSession(null);
    setCurrentView("units");
  };

  const handleSelectNavTab = (tab: NavTab) => {
    setCurrentView(tab);
  };

  // جلسه‌ی یادگیری فعال (تمام‌صفحه برای تمرکز حداکثری کاربر)
  if (currentView === "session" && session) {
    return (
      <MotionConfig reducedMotion="user">
        <LearningSessionPage
          unitId={session.unitId}
          stage={session.stage}
          remedialTag={session.remedialTag ?? null}
          cycleKind={session.cycleKind ?? null}
          reciteKind={session.reciteKind ?? null}
          onStartNext={handleStartStage}
          onExit={handleExitSession}
        />
      </MotionConfig>
    );
  }

  if (currentView === "audioQuiz") {
    return (
      <MotionConfig reducedMotion="user">
        <AudioQuizPage onExit={() => goBackFromSubView("units")} />
      </MotionConfig>
    );
  }

  if (currentView === "tajweed") {
    return (
      <MotionConfig reducedMotion="user">
        <TajweedLessonsPage onBack={() => goBackFromSubView("units")} />
      </MotionConfig>
    );
  }

  if (currentView === "profiles") {
    return (
      <MotionConfig reducedMotion="user">
        <ProfilesPage onBack={() => goBackFromSubView("units")} />
      </MotionConfig>
    );
  }

  if (currentView === "surahs") {
    return (
      <MotionConfig reducedMotion="user">
        <SurahsPage onBack={() => goBackFromSubView("units")} />
      </MotionConfig>
    );
  }

  if (currentView === "exam") {
    return (
      <MotionConfig reducedMotion="user">
        <ExamPage
          initialScope={examInitialScope}
          onExit={() => {
            setExamInitialScope(null);
            setCurrentView("units");
          }}
          onStartRemedial={(tag) => {
            setExamInitialScope(null);
            handleStartRemedial(tag);
          }}
        />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen bg-termeh-bg dark:bg-lapis-bg text-slate-900 dark:text-slate-100 transition-colors">
      {syncError && (
        <div role="alert" dir="rtl" className="bg-rose-50 text-rose-900 border-b border-rose-200 p-3 text-center text-sm">
          <p className="font-bold">بارگذاری محتوای آموزشی انجام نشد: {syncError}</p>
          <button type="button" onClick={() => void runContentSync()} disabled={syncing} className="min-h-[44px] mt-2 rounded-md bg-rose-700 px-4 py-2 font-bold text-white disabled:opacity-60">
            تلاش دوباره
          </button>
        </div>
      )}
      {syncing && !syncError && (
        <div role="status" aria-live="polite" dir="rtl" className="min-h-[60vh] flex flex-col items-center justify-center gap-4 p-6 text-center">
          <span className="h-9 w-9 animate-spin rounded-full border-[3.5px] border-brand-primary border-t-transparent" />
          <p className="font-bold text-slate-800 dark:text-slate-100">در حال همگام‌سازی محتوای آموزشی…</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 -mt-2">پیشرفت و فایل‌های شما محفوظ است</p>
          {syncProgress && syncProgress.total > 0 && (
            <div className="w-full max-w-xs space-y-1.5">
              <div className="h-2 w-full rounded-full bg-brand-primary/15 overflow-hidden">
                <div
                  className="h-full bg-brand-primary transition-all duration-200 rounded-full"
                  style={{ width: `${Math.round((syncProgress.done / syncProgress.total) * 100)}%` }}
                />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {syncProgress.done} از {syncProgress.total} فایل ({Math.round((syncProgress.done / syncProgress.total) * 100)}٪)
              </p>
            </div>
          )}
        </div>
      )}

      {!syncing && !syncError && needsOnboarding && (
        <OnboardingFlow
          onFinished={() => {
            setNeedsOnboarding(false);
            setCurrentView("units");
            setSyncVersion((v) => v + 1);
          }}
        />
      )}

      <AnimatePresence mode="wait">
        {!syncing && !syncError && !needsOnboarding && currentView === "units" && (
          <PageTransition key={`units-${syncVersion}`}>
            <UnitsPage
              syncVersion={syncVersion}
              onNavigateTab={(tab) => setCurrentView(tab)}
              onStartAudioQuiz={() => navigateToSubView("audioQuiz", "units")}
              onOpenMutashabihat={() => setMutashabihatVerse(null)}
              onOpenPracticeHub={() => setCurrentView("practice")}
              onStartStage={handleStartStage}
              onStartTestOut={handleStartTestOut}
              onStartBlindSpots={handleStartBlindSpots}
              onStartCycleReview={handleStartCycleReview}
              onStartDrill={handleStartDrill}
              onStartExam={handleStartExam}
              onOpenTajweedLessons={() => navigateToSubView("tajweed", "units")}
              onOpenProfiles={() => navigateToSubView("profiles", "units")}
              onOpenSurahs={() => navigateToSubView("surahs", "units")}
              onOpenDevTools={() => setShowDevModal(true)}
              requestedMushafUnitId={requestedMushafUnitId}
              onConsumeRequestedMushaf={() => setRequestedMushafUnitId(null)}
              onRegisterBackHandler={registerUnitsBackHandler}
            />
          </PageTransition>
        )}

        {!syncing && !syncError && currentView === "mastery" && (
          <PageTransition key="mastery">
            <MasteryPage
              onBack={() => setCurrentView("units")}
              onSelectUnit={(uid) => handleStartStage(uid, 1)}
              onStartRemedial={handleStartRemedial}
              onOpenMutashabihat={(v) => setMutashabihatVerse(v ?? null)}
            />
          </PageTransition>
        )}

        {!syncing && !syncError && currentView === "practice" && (
          <PageTransition key="practice">
            <PracticeHubPage
              onBack={() => setCurrentView("units")}
              onStartBlindSpots={handleStartBlindSpots}
              onStartCycleReview={handleStartCycleReview}
              onStartDrill={handleStartDrill}
              onStartReciteDrill={handleStartReciteDrill}
              onStartExam={handleStartExam}
              onStartAudioQuiz={() => navigateToSubView("audioQuiz", "practice")}
              onOpenTajweedLessons={() => navigateToSubView("tajweed", "practice")}
              onOpenMutashabihat={() => setMutashabihatVerse(null)}
              onOpenVocabBook={() => setCurrentView("vocabBook")}
              onOpenAudioLesson={() => setCurrentView("audioLesson")}
              onOpenRecitation={() => {
                setRequestedMushafUnitId("__FIRST__");
                setCurrentView("units");
              }}
            />
          </PageTransition>
        )}

        {!syncing && !syncError && currentView === "vocabBook" && (
          <PageTransition key="vocabBook">
            <VocabBookPage onBack={() => setCurrentView("practice")} />
          </PageTransition>
        )}

        {!syncing && !syncError && currentView === "audioLesson" && (
          <PageTransition key="audioLesson">
            <AudioLessonPage onExit={() => setCurrentView("practice")} />
          </PageTransition>
        )}

        {!syncing && !syncError && currentView === "profile" && (
          <PageTransition key="profile">
            <ChillehProfilePage />
          </PageTransition>
        )}

        {!syncing && !syncError && currentView === "settings" && (
          <PageTransition key="settings">
            <SettingsPage
              onBack={() => setCurrentView("units")}
              onOpenProfiles={() => navigateToSubView("profiles", "settings")}
              onOpenSurahs={() => navigateToSubView("surahs", "settings")}
              onOpenDevTools={() => setShowDevModal(true)}
            />
          </PageTransition>
        )}
      </AnimatePresence>

      {mutashabihatVerse !== false && (
        <MutashabihatModal
          initialVerse={mutashabihatVerse}
          onClose={() => setMutashabihatVerse(false)}
        />
      )}

      {showDevModal && (
        <DevModeModal
          onClose={() => setShowDevModal(false)}
          onRefresh={() => setSyncVersion((v) => v + 1)}
          onReopenOnboarding={() => {
            setNeedsOnboarding(true);
            setCurrentView("units");
          }}
          onNavigateView={(view) => setCurrentView(view)}
          onStartDailyReview={handleStartDailyReview}
          onStartRemedial={() => handleStartRemedial(null)}
          onStartBlindSpots={handleStartBlindSpots}
          onStartDrill={() => handleStartDrill(null)}
          onStartExam={() => handleStartExam(null)}
          onOpenMutashabihat={() => setMutashabihatVerse(null)}
          onOpenMushafUnit1={() => {
            setCurrentView("units");
            setRequestedMushafUnitId("__FIRST__");
          }}
        />
      )}

      {/* منوی دسترسی سریع پایین */}
      {!syncing && !syncError && !needsOnboarding && <BottomNav
        activeTab={
          currentView === "session"
            ? "units"
            : currentView === "vocabBook" || currentView === "audioLesson"
            ? "practice"
            : currentView
        }
        onSelectTab={handleSelectNavTab}
      />}
    </div>
    </MotionConfig>
  );
}
