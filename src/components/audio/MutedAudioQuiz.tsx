// src/components/audio/MutedAudioQuiz.tsx
// کامپوننت تمرین «صوت ناقص» (تلاوت منشاوی با سکوت روی کلمهٔ هدف — L1)
import { useEffect, useRef, useState } from "react";
import { VolumeX, Play, RotateCcw, CheckCircle2, XCircle, X, Award } from "lucide-react";
import { planMutedSession, recordMutedTargetOutcome, type MutedTarget } from "../../learning/mutedAudio";
import { fetchAndCacheVerseAudio, getMenshawiUrls } from "../../services/menshawiAudio";
import { getMushafFontCssStack } from "../../services/mushafFontService";
import { formatQuranDisplay } from "../../utils/quranDisplay";
import { recordLearningReward } from "../../services/profileService";
import type { WordAudioSegment } from "../../services/qulReferenceService";
import { usePreferencesStore } from "../../store/usePreferencesStore";

interface Props {
  unitId: string;
  verses: { n: number; words: string[] }[];
  timings: Record<string, WordAudioSegment[]>;
  onClose: () => void;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFarsi = (n: number | string) =>
  String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);

export default function MutedAudioQuiz({ unitId, verses, timings, onClose }: Props) {
  const fontSize = usePreferencesStore((s) => s.arabicFontSize);
  const mushafFont = usePreferencesStore((s) => s.mushafFont);
  const fontStack = getMushafFontCssStack(mushafFont);
  const [hardMode, setHardMode] = useState(false);
  const [targets, setTargets] = useState<MutedTarget[]>(() =>
    planMutedSession(verses, timings, { count: 8, seed: Date.now() & 0xffff, hard: false }),
  );
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<"ready" | "playing" | "answering" | "revealHard" | "feedback" | "done">("ready");
  const [selectedOpt, setSelectedOpt] = useState<string | null>(null);
  const [lastCorrect, setLastCorrect] = useState<boolean | null>(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [xpAwarded, setXpAwarded] = useState(0);
  const [playError, setPlayError] = useState<string | null>(null);
  const [busySubmit, setBusySubmit] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const muteIntervalRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const submittingRef = useRef<boolean>(false);
  const answerStartRef = useRef<number>(Date.now());

  const stopAudio = () => {
    runIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (muteIntervalRef.current !== null) {
      window.clearInterval(muteIntervalRef.current);
      muteIntervalRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.ontimeupdate = null;
      audioRef.current.onerror = null;
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopAudio();
    };
  }, []);

  const current = targets[idx];

  const handleToggleHardMode = (nextHard: boolean) => {
    stopAudio();
    setHardMode(nextHard);
    setTargets(planMutedSession(verses, timings, { count: 8, seed: Date.now() & 0xffff, hard: nextHard }));
    setIdx(0);
    setCorrectCount(0);
    setSelectedOpt(null);
    setLastCorrect(null);
    setPhase("ready");
  };

  const playMutedVerse = async () => {
    if (!current) return;
    stopAudio();
    const myRunId = ++runIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setPlayError(null);
    setPhase("playing");

    let playUrl: string;
    try {
      const blob = await fetchAndCacheVerseAudio(current.verse, controller.signal);
      if (!mountedRef.current || runIdRef.current !== myRunId || controller.signal.aborted) return;
      playUrl = URL.createObjectURL(blob);
      objectUrlRef.current = playUrl;
    } catch {
      if (!mountedRef.current || runIdRef.current !== myRunId || controller.signal.aborted) return;
      playUrl = getMenshawiUrls(current.verse)[0];
    }

    const audio = new Audio(playUrl);
    audioRef.current = audio;

    const updateMute = () => {
      if (runIdRef.current !== myRunId) return;
      const ms = audio.currentTime * 1000;
      const shouldMute = ms >= current.startMs - 50 && ms <= current.endMs + 100;
      audio.muted = shouldMute;
      audio.volume = shouldMute ? 0 : 1;
    };

    audio.ontimeupdate = updateMute;
    muteIntervalRef.current = window.setInterval(updateMute, 30);

    audio.onended = () => {
      if (runIdRef.current !== myRunId) return;
      stopAudio();
      answerStartRef.current = Date.now();
      if (mountedRef.current) setPhase("answering");
    };

    audio.onerror = () => {
      if (runIdRef.current !== myRunId) return;
      stopAudio();
      if (mountedRef.current) {
        setPlayError("پخش صوت آیه ناموفق بود. اتصال شبکه یا کش صوتی را بررسی کنید.");
        setPhase("ready");
      }
    };

    try {
      await audio.play();
      if (!mountedRef.current || runIdRef.current !== myRunId) {
        audio.pause();
      }
    } catch {
      if (runIdRef.current !== myRunId) return;
      stopAudio();
      if (mountedRef.current) {
        setPlayError("پخش خودکار صوت انجام نشد؛ دوباره روی دکمه پخش بزنید.");
        setPhase("ready");
      }
    }
  };

  const submitAnswer = async (correct: boolean, chosenOpt: string | null = null) => {
    if (!current || submittingRef.current) return;
    submittingRef.current = true;
    setBusySubmit(true);
    setSelectedOpt(chosenOpt);
    try {
      const responseMs = Math.max(300, Date.now() - answerStartRef.current);
      await recordMutedTargetOutcome({
        unitId,
        verse: current.verse,
        wordIndex: current.wordIndex,
        correct,
        responseMs,
      });
      if (!mountedRef.current) return;
      setLastCorrect(correct);
      if (correct) setCorrectCount((c) => c + 1);
      setPhase("feedback");
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusySubmit(false);
    }
  };

  const handleNext = async () => {
    if (submittingRef.current) return;
    if (idx + 1 < targets.length) {
      setIdx(idx + 1);
      setSelectedOpt(null);
      setLastCorrect(null);
      setPhase("ready");
      return;
    }
    submittingRef.current = true;
    setBusySubmit(true);
    try {
      const finalCorrect = correctCount;
      const xp = finalCorrect * 10;
      setXpAwarded(xp);
      if (xp > 0) {
        try {
          await recordLearningReward({ xpDelta: xp, markDailyActivity: true });
        } catch {
          // ignore
        }
      }
      if (mountedRef.current) setPhase("done");
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setBusySubmit(false);
    }
  };

  return (
    <div dir="rtl" className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4 select-none">
      <div className="bg-termeh-card dark:bg-lapis-card w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl border-2 border-[#d4af37]/60 dark:border-lapis-border shadow-2xl p-5 sm:p-6 space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <VolumeX className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <h3 className="font-black text-base text-slate-900 dark:text-white">تمرین جای‌خالی صوتی</h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopAudio();
              onClose();
            }}
            className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 flex items-center justify-center"
            title="بستن"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {phase === "done" ? (
          <div className="text-center space-y-4 py-3">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Award className="w-8 h-8" />
            </div>
            <h4 className="text-lg font-black text-slate-900 dark:text-white">
              {toFarsi(correctCount)} از {toFarsi(targets.length)} پاسخ درست
            </h4>
            {xpAwarded > 0 && (
              <p className="text-xs font-bold text-amber-600 dark:text-amber-400">
                +{toFarsi(xpAwarded)} امتیاز نور ثبت شد
              </p>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs"
            >
              بازگشت به متن قرآن
            </button>
          </div>
        ) : !current ? (
          <div className="py-8 text-center text-xs font-bold text-slate-500">
            دادهٔ زمان‌بندی کافی برای آیات این نیم‌صفحه موجود نیست.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-500">
                سؤال {toFarsi(idx + 1)} از {toFarsi(targets.length)} • آیه {toFarsi(current.verse)}
              </span>
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl">
                <button
                  type="button"
                  onClick={() => handleToggleHardMode(false)}
                  className={`min-h-[44px] px-2 py-1 rounded-lg text-[11px] font-bold ${
                    !hardMode ? "bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-sm" : "text-slate-500"
                  }`}
                >
                  گزینه‌ای
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleHardMode(true)}
                  className={`min-h-[44px] px-2 py-1 rounded-lg text-[11px] font-bold ${
                    hardMode ? "bg-white dark:bg-slate-700 text-amber-700 dark:text-amber-300 shadow-sm" : "text-slate-500"
                  }`}
                >
                  حالت سخت
                </button>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-center space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                به صدای آیهٔ {toFarsi(current.verse)} گوش بده؛ صدای یک کلمه در میانه قطع می‌شود. کدام کلمه بود؟
              </p>

              <button
                type="button"
                onClick={() => void playMutedVerse()}
                disabled={phase === "playing"}
                className="min-h-[44px] mx-auto py-2.5 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs flex items-center gap-2 transition-all"
              >
                {phase === "ready" ? <Play className="w-4 h-4 fill-white" /> : <RotateCcw className="w-4 h-4" />}
                <span>{phase === "playing" ? "در حال پخش آیه..." : phase === "ready" ? "پخش آیه" : "پخش دوباره"}</span>
              </button>

              {playError && <p className="text-[11px] text-rose-600 font-bold">{playError}</p>}
            </div>

            {/* پاسخ‌دهی در حالت عادی */}
            {(phase === "answering" || phase === "feedback") && !hardMode && (
              <div className="grid grid-cols-2 gap-2">
                {current.options.map((opt) => {
                  const isCorrectOpt = opt === current.wordAr;
                  const isWrongSelected = phase === "feedback" && selectedOpt === opt && !isCorrectOpt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={phase === "feedback" || busySubmit}
                      onClick={() => void submitAnswer(isCorrectOpt, opt)}
                      style={{ fontFamily: fontStack, fontSize: `${Math.min(28, fontSize)}px` }}
                      className={`min-h-[44px] p-3 rounded-2xl border-2 text-center transition-all ${
                        phase === "feedback" && isCorrectOpt
                          ? "bg-emerald-100 dark:bg-emerald-950/60 border-emerald-500 text-emerald-900 dark:text-emerald-200"
                          : isWrongSelected
                          ? "bg-rose-100 dark:bg-rose-950/60 border-rose-500 text-rose-900 dark:text-rose-200"
                          : "bg-termeh-card dark:bg-lapis-bg text-slate-900 dark:text-slate-100 border-termeh-border dark:border-lapis-border hover:border-emerald-500"
                      }`}
                    >
                      {formatQuranDisplay(opt)}
                    </button>
                  );
                })}
              </div>
            )}

            {/* پاسخ‌دهی در حالت سخت */}
            {phase === "answering" && hardMode && (
              <div className="space-y-2 text-center">
                <p className="text-xs text-slate-500">کلمهٔ بی‌صداشده را از حفظ بگو، سپس پاسخ را ببین:</p>
                <button
                  type="button"
                  onClick={() => setPhase("revealHard")}
                  className="min-h-[44px] w-full py-3 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs"
                >
                  نمایش کلمهٔ درست
                </button>
              </div>
            )}

            {phase === "revealHard" && hardMode && (
              <div className="space-y-3 text-center">
                <div
                  className="p-4 rounded-2xl bg-amber-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-amber-300 dark:border-slate-700"
                  style={{ fontFamily: fontStack, fontSize: `${fontSize}px` }}
                >
                  {formatQuranDisplay(current.wordAr)}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busySubmit}
                    onClick={() => void submitAnswer(true)}
                    className="min-h-[44px] py-2.5 rounded-2xl bg-emerald-600 text-white font-black text-xs flex items-center justify-center gap-1 disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>درست گفتم</span>
                  </button>
                  <button
                    type="button"
                    disabled={busySubmit}
                    onClick={() => void submitAnswer(false)}
                    className="min-h-[44px] py-2.5 rounded-2xl bg-rose-600 text-white font-black text-xs flex items-center justify-center gap-1 disabled:opacity-60"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>اشتباه گفتم</span>
                  </button>
                </div>
              </div>
            )}

            {phase === "feedback" && (
              <div className="space-y-2.5 pt-1">
                <div
                  className={`p-3 rounded-2xl text-xs font-bold flex items-center justify-between ${
                    lastCorrect
                      ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800"
                      : "bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-800"
                  }`}
                >
                  <span>{lastCorrect ? "آفرین! تشخیص درست بود." : `کلمهٔ درست: ${formatQuranDisplay(current.wordAr)}`}</span>
                </div>
                <button
                  type="button"
                  disabled={busySubmit}
                  onClick={() => void handleNext()}
                  className="min-h-[44px] w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs"
                >
                  ادامه
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
