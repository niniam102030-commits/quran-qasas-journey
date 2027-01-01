// src/components/learning/ReciteItemView.tsx
// نمای یک «آیتم تلاوت» داخل فرایند یادگیری: تلاوت تکه‌به‌تکهٔ یک آیه با داوری زندهٔ sherpa،
// در قالب‌های همراهی/محو/نابینا/اتصال/شکار خطا/مرور صوتی/همراهی بدون قضاوت.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Mic, Eye, RotateCcw, ArrowLeft, CheckCircle2, XCircle, SkipForward, Loader2 } from "lucide-react";
import { formatQuranDisplay } from "../../utils/quranDisplay";
import {
  judgeRecitationAttempt,
  segmentVerse,
  type WordAlignState,
  type WordAlignment,
} from "../../learning/recitationAlign";
import {
  appendAttemptLog,
  appendEventLog,
  effectiveJudgeParams,
  loadJudgeSettings,
  type RecitationJudgeSettings,
} from "../../services/recitationJudgeService";
import {
  loadRecitationCalibration,
  recordUserConfirmedRecitationWord,
} from "../../services/recitationCalibrationService";
import {
  startSherpaMicrophoneSession,
  type SherpaMicSessionHandle,
} from "../../services/sherpaAsr";
import {
  MAX_RECITE_ATTEMPTS,
  evaluateReciteItem,
  fadeDisplayFor,
  type ReciteItemResult,
  type ReciteAttemptSummary,
} from "../../learning/recitationItems";
import type { ReciteSessionItem } from "../../services/recitationSessionService";
import { useLearningStore } from "../../store/useLearningStore";
import { usePreferencesStore } from "../../store/usePreferencesStore";

export interface WordUiState extends WordAlignment {
  wordId: string;
  evaluated: boolean;
}

/**
 * در آیات چندبخشی (طولانی)، آخرین کلمهٔ بخش فعال باید حتی در حالت‌های پنهان هم
 * نمایش داده شود تا کاربر دقیقاً بداند تا کجا بخواند و رها کند.
 */
export function shouldRevealSegmentEndWord(
  idx: number,
  segments: readonly { start: number; end: number }[],
  activeSegIdx: number,
  attemptDone: boolean,
): boolean {
  if (attemptDone || segments.length <= 1) return false;
  return segments[activeSegIdx]?.end === idx;
}

export function getReciteWordChipClass(opts: {
  word: Pick<WordUiState, "state" | "evaluated" | "userConfirmed">;
  mode: ReciteSessionItem["spec"]["mode"];
  inActiveSeg: boolean;
  isFutureSeg: boolean;
  isHolding: boolean;
  isStopWord: boolean;
}): string {
  const { word: w, mode, inActiveSeg, isFutureSeg, isHolding, isStopWord } = opts;
  if (w.userConfirmed || (w.evaluated && w.state === "matched")) {
    return "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-100";
  }
  if (w.evaluated && mode !== "witness" && (w.state === "substituted" || w.state === "missed")) {
    return "border-rose-500 bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-100";
  }
  if (w.evaluated) {
    return "border-amber-300 bg-amber-50/70 dark:border-amber-700 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200";
  }
  if (inActiveSeg) {
    const base = isHolding
      ? "border-teal-500 bg-teal-50/90 dark:border-teal-400 dark:bg-teal-950/45 text-slate-900 dark:text-teal-100 ring-2 ring-teal-400/60"
      : "border-amber-400 bg-amber-50/85 dark:border-amber-600 dark:bg-amber-950/30 text-slate-800 dark:text-amber-100";
    return isStopWord ? `${base} border-2 border-dashed font-bold` : base;
  }
  return `border-slate-300 bg-slate-100/75 dark:border-slate-600 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300${
    isFutureSeg ? " opacity-60" : ""
  }`;
}

const faDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFa = (n: number | string) => String(n).replace(/[0-9]/g, (d) => faDigits[Number(d)]);

const MODE_TITLES: Record<ReciteSessionItem["spec"]["mode"], string> = {
  follow: "خواندن همراه با متن",
  fade: "خواندن با متن کم‌رنگ‌شده",
  blind: "خواندن از حفظ (بدون متن)",
  link: "ادامهٔ آیه از حفظ",
  hunt: "رفع اشتباهات تلاوت — دوباره تمیز بخوان",
  voice: "مرور صوتی — آیه را از حفظ بخوان",
  witness: "تمرین آزاد — بدون ثبت خطا",
};

interface Props {
  item: ReciteSessionItem;
  /** حالت قفل (گیت مرحله و آزمون): کالیبراسیون شخصی کنار می‌رود و «درست خواندم» غیرفعال است */
  locked?: boolean;
  onDone: (result: ReciteItemResult) => void;
}

export default function ReciteItemView({ item, locked = false, onDone }: Props) {
  const { spec, words, linkWords } = item;
  const verseNumberEnabled = usePreferencesStore((s) => s.goals.verseNumber);
  const segments = useMemo(() => segmentVerse(words.map((w) => ({ text: w.ar }))), [words]);
  const weakIdxs = useMemo(() => {
    // کلمات بلندتر (یک‌سوم بلندتر آیه) در قالب محو زودتر پنهان می‌شوند
    const order = words.map((w, i) => ({ i, len: w.ar.length })).sort((a, b) => b.len - a.len);
    return new Set(order.slice(0, Math.max(1, Math.floor(words.length / 3))).map((o) => o.i));
  }, [words]);
  const fadeDisplay = useMemo(
    () => (spec.mode === "fade" ? fadeDisplayFor(words.length, spec.fadeLevel ?? 0, weakIdxs) : null),
    [spec.mode, spec.fadeLevel, words.length, weakIdxs],
  );

  const [wordStates, setWordStates] = useState<WordUiState[]>(() =>
    words.map((w) => ({ wordId: w.id, ref: w.ar, state: "uncertain" as WordAlignState, userConfirmed: false, evaluated: false })),
  );
  const [phase, setPhase] = useState<"ready" | "holding" | "decoding" | "attemptDone">("ready");
  const [activeSegIdx, setActiveSegIdx] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [asrError, setAsrError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [peeks, setPeeks] = useState(0);
  const [peekVisible, setPeekVisible] = useState(false);
  const [attemptsUsed, setAttemptsUsed] = useState(0);
  const [lastEval, setLastEval] = useState<{ passed: boolean; summary: ReciteAttemptSummary } | null>(null);

  const wordStatesRef = useRef(wordStates);
  const segIdxRef = useRef(0);
  const segJudgedRef = useRef<boolean[]>(segments.map(() => false));
  const recognitionRef = useRef<SherpaMicSessionHandle | null>(null);
  const judgeSettingsRef = useRef<RecitationJudgeSettings | null>(null);
  const calibrationRef = useRef<Map<string, number>>(new Map());
  const bestRef = useRef<{ passed: boolean; summary: ReciteAttemptSummary } | null>(null);
  const attemptsRef = useRef(0);
  const peeksRef = useRef(0);
  const holdingRef = useRef(false);
  const sessionSeqRef = useRef(0);

  useEffect(() => {
    let active = true;
    void loadJudgeSettings().then((s) => {
      if (active) judgeSettingsRef.current = s;
    });
    void loadRecitationCalibration().then(({ map }) => {
      if (active) calibrationRef.current = map;
    });
    return () => {
      active = false;
      holdingRef.current = false;
      sessionSeqRef.current += 1;
      void recognitionRef.current?.stop();
    };
  }, []);

  const computeSummary = (states: WordUiState[]): ReciteAttemptSummary => {
    const matched = states.filter((w) => w.state === "matched" || w.userConfirmed).length;
    const uncertain = states.filter((w) => w.evaluated && w.state === "uncertain" && !w.userConfirmed).length;
    const confirmedErrors = states.filter(
      (w) => w.evaluated && (w.state === "missed" || w.state === "substituted") && !w.userConfirmed,
    ).length;
    const judgedSegments = segJudgedRef.current.filter(Boolean).length;
    return {
      totalWords: words.length,
      matched,
      uncertain,
      confirmedErrors,
      judgedSegments,
      totalSegments: segments.length,
      coverageComplete: segments.length > 0 && judgedSegments >= segments.length,
    };
  };

  const finishAttempt = () => {
    const summary = computeSummary(wordStatesRef.current);
    const ev = evaluateReciteItem(spec.mode, summary, peeksRef.current);
    attemptsRef.current += 1;
    setAttemptsUsed(attemptsRef.current);
    if (!bestRef.current || (ev.passed && !bestRef.current.passed) || summary.matched > bestRef.current.summary.matched) {
      bestRef.current = { passed: ev.passed, summary };
    }
    setLastEval({ passed: ev.passed, summary });
    setPhase("attemptDone");
  };

  const applySegmentTranscript = (
    segIdx: number,
    transcript: string,
    decodeMs?: number,
  ): "judged" | "no_speech" | "not_this_text" => {
    const seg = segments[segIdx];
    if (!seg) return "no_speech";
    const segSlice = words.slice(seg.start, seg.end + 1);
    const refTexts = segSlice.map((w) => w.ar);
    const transTokens = transcript.split(/\s+/).filter(Boolean);
    const settings = judgeSettingsRef.current;
    const effectiveLocked = locked || spec.mode === "blind";
    const judged = judgeRecitationAttempt(refTexts, transTokens, {
      calibration: effectiveLocked ? new Map() : calibrationRef.current,
      bypassCalibration: effectiveLocked ? true : settings?.bypassCalibration ?? false,
      judge: settings ? effectiveJudgeParams(settings) : undefined,
    });

    void appendAttemptLog({
      at: Date.now(),
      verse: spec.verse,
      segmentIndex: segIdx,
      outcome: judged.outcome,
      coverage: judged.coverage,
      heardRatio: judged.heardRatio,
      matched: judged.words.filter((w) => w.state === "matched").length,
      substituted: judged.words.filter((w) => w.state === "substituted").length,
      missed: judged.missedCount,
      uncertain: judged.words.filter((w) => w.state === "uncertain").length,
      extraWords: judged.extraWords,
      transcript,
      profile: settings?.useCustom ? "custom" : settings?.profile ?? "balanced",
      bypassCalibration: locked ? true : settings?.bypassCalibration ?? false,
      engine: "sherpa",
      chunked: false,
      ...(decodeMs !== undefined ? { decodeMs } : {}),
      words: judged.words.map((w) => ({
        ref: w.ref,
        state: w.state,
        heard: w.heard,
        sim: w.sim,
        reason: w.reason,
        userConfirmed: w.userConfirmed,
      })),
    }).catch(() => {});

    if (judged.outcome === "no_speech") {
      return "no_speech";
    }
    segJudgedRef.current[segIdx] = judged.outcome === "judged";
    if (judged.outcome === "not_this_text") {
      setNotice("این تلاوت با متن این بخش همخوانی نداشت.");
    } else {
      setNotice(null);
    }
    const nextStates = wordStatesRef.current.map((prev, idx) => {
      if (idx < seg.start || idx > seg.end) return prev;
      const local = judged.words[idx - seg.start];
      if (!local) return prev;
      if (prev.userConfirmed) return { ...prev, state: "matched" as WordAlignState, userConfirmed: true, evaluated: true };
      return {
        wordId: prev.wordId,
        ref: prev.ref,
        state: local.state,
        heard: local.heard,
        userConfirmed: false,
        evaluated: true,
      };
    });
    wordStatesRef.current = nextStates;
    setWordStates(nextStates);
    return judged.outcome;
  };

  const resetAttempt = () => {
    holdingRef.current = false;
    sessionSeqRef.current += 1;
    if (recognitionRef.current) {
      const h = recognitionRef.current;
      recognitionRef.current = null;
      void h.stop();
    }
    setAsrError(null);
    setNotice(null);
    setLastEval(null);
    setAudioLevel(0);
    const init = words.map((w) => ({
      wordId: w.id,
      ref: w.ar,
      state: "uncertain" as WordAlignState,
      userConfirmed: false,
      evaluated: false,
    }));
    wordStatesRef.current = init;
    setWordStates(init);
    segJudgedRef.current = segments.map(() => false);
    segIdxRef.current = 0;
    setActiveSegIdx(0);
    setPhase("ready");
  };

  const beginHold = async () => {
    if (phase !== "ready" || holdingRef.current) return;
    holdingRef.current = true;
    const seq = ++sessionSeqRef.current;
    const segIdx = segIdxRef.current;
    const seg = segments[segIdx];
    const segWords = seg ? words.slice(seg.start, seg.end + 1) : words;
    const hotwords = [...new Set([...segWords.map((w) => w.ar), ...words.map((w) => w.ar)])];

    setAsrError(null);
    setNotice(null);
    setAudioLevel(0);
    setPhase("holding");

    const handle = await startSherpaMicrophoneSession({
      hotwords,
      onTranscript: () => {},
      onLevel: (rms) => {
        if (sessionSeqRef.current === seq) setAudioLevel(rms);
      },
      onError: (msg) => {
        if (sessionSeqRef.current !== seq) return;
        holdingRef.current = false;
        recognitionRef.current = null;
        void appendEventLog("asr_error", msg);
        setAsrError(msg);
        setAudioLevel(0);
        setPhase("ready");
      },
      onFinalResult: (text, decodeMs) => {
        if (sessionSeqRef.current !== seq) return;
        setAudioLevel(0);
        const outcome = applySegmentTranscript(segIdx, text, decodeMs);
        if (outcome === "no_speech") {
          setNotice("صدایی شنیده نشد؛ دکمهٔ میکروفون را نگه دارید و همین بخش را دوباره بخوانید.");
          setPhase("ready");
          return;
        }
        if (segIdx + 1 < segments.length) {
          segIdxRef.current = segIdx + 1;
          setActiveSegIdx(segIdx + 1);
          setPhase("ready");
          setNotice(
            `بخش ${toFa(segIdx + 1)} بررسی شد. هر وقت آماده بودید برای بخش ${toFa(segIdx + 2)} دکمهٔ میکروفون را نگه دارید.`,
          );
        } else {
          finishAttempt();
        }
      },
      onEnd: () => {
        setAudioLevel(0);
      },
    });

    if (!handle) {
      if (sessionSeqRef.current === seq) {
        holdingRef.current = false;
        setAudioLevel(0);
        setPhase("ready");
      }
      return;
    }

    if (!holdingRef.current || sessionSeqRef.current !== seq) {
      sessionSeqRef.current += 1;
      void handle.stop();
      setAudioLevel(0);
      setPhase("ready");
      setNotice("دکمهٔ میکروفون را تا پایان تلاوت این بخش نگه دارید.");
      return;
    }

    recognitionRef.current = handle;
  };

  const endHold = () => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    if (recognitionRef.current) {
      setPhase("decoding");
      const handle = recognitionRef.current;
      recognitionRef.current = null;
      void handle.stop();
    }
  };

  const effectiveLocked = locked || spec.mode === "blind";
  const peekTimerRef = useRef<number | null>(null);
  const [submittingDone, setSubmittingDone] = useState(false);

  useEffect(() => {
    setSubmittingDone(false);
    return () => {
      if (peekTimerRef.current !== null) {
        window.clearTimeout(peekTimerRef.current);
        peekTimerRef.current = null;
      }
    };
  }, [spec.id]);

  const handleWordTap = (idx: number) => {
    if (effectiveLocked || spec.mode === "witness" || phase === "holding" || phase === "decoding") return;
    const w = wordStatesRef.current[idx];
    if (!w || !w.evaluated || (w.state === "matched" && !w.userConfirmed)) return;
    const nextConfirmed = !w.userConfirmed;
    if (nextConfirmed) {
      void recordUserConfirmedRecitationWord(w.ref)
        .then((res) => {
          if (res?.map) calibrationRef.current = res.map;
        })
        .catch(() => {});
      void appendEventLog("tap_correct", `verse ${spec.verse} word ${w.ref}`);
    }
    const nextStates = wordStatesRef.current.map((prev, i) =>
      i === idx ? { ...prev, userConfirmed: nextConfirmed } : prev,
    );
    wordStatesRef.current = nextStates;
    setWordStates(nextStates);
    if (phase === "attemptDone") {
      const summary = computeSummary(nextStates);
      const ev = evaluateReciteItem(spec.mode, summary, peeksRef.current);
      if (
        !bestRef.current ||
        (ev.passed && !bestRef.current.passed) ||
        summary.matched >= bestRef.current.summary.matched
      ) {
        bestRef.current = { passed: ev.passed, summary };
      }
      setLastEval({ passed: ev.passed, summary });
    }
  };

  const handlePeek = () => {
    if (peeksRef.current >= 2 || peekVisible) return;
    peeksRef.current += 1;
    setPeeks(peeksRef.current);
    setPeekVisible(true);
    if (peekTimerRef.current !== null) window.clearTimeout(peekTimerRef.current);
    peekTimerRef.current = window.setTimeout(() => {
      setPeekVisible(false);
      peekTimerRef.current = null;
    }, 2500);
  };

  const buildResult = (status: "passed" | "failed" | "skipped"): ReciteItemResult => {
    const best = bestRef.current;
    const summary = best?.summary ?? computeSummary(wordStatesRef.current);
    const ev = evaluateReciteItem(spec.mode, summary, peeksRef.current);
    return {
      itemId: spec.id,
      verse: spec.verse,
      mode: spec.mode,
      status,
      accuracyRatio: summary.totalWords > 0 ? summary.matched / summary.totalWords : 0,
      confirmedErrors: summary.confirmedErrors,
      peeks: peeksRef.current,
      attemptsUsed: attemptsRef.current,
      ...(spec.mode === "voice" ? { grade: ev.grade, cardKey: spec.cardKey } : {}),
      ...(spec.cardKey && spec.mode !== "voice" ? { cardKey: spec.cardKey } : {}),
    };
  };

  const hiddenMode = spec.mode === "blind" || spec.mode === "voice" || spec.mode === "link";
  const canPeek = spec.mode === "fade" && !peekVisible && peeks < 2;
  const canRetry = phase === "attemptDone" && lastEval && !lastEval.passed && attemptsUsed < MAX_RECITE_ATTEMPTS;
  const isBusy = phase === "holding" || phase === "decoding";
  const activeSeg = segments[activeSegIdx];
  const activeEndWord = activeSeg ? words[activeSeg.end] : undefined;

  const chipClass = (w: WordUiState, idx: number): string => {
    const inActiveSeg =
      phase !== "attemptDone" &&
      Boolean(activeSeg && idx >= activeSeg.start && idx <= activeSeg.end);
    const isFutureSeg = phase !== "attemptDone" && Boolean(activeSeg && idx > activeSeg.end);
    const isStopWord = shouldRevealSegmentEndWord(idx, segments, activeSegIdx, phase === "attemptDone");
    return getReciteWordChipClass({
      word: w,
      mode: spec.mode,
      inActiveSeg,
      isFutureSeg,
      isHolding: phase === "holding",
      isStopWord,
    });
  };

  const displayText = (w: WordUiState, idx: number): string => {
    if (peekVisible) return w.ref;
    if (shouldRevealSegmentEndWord(idx, segments, activeSegIdx, phase === "attemptDone")) {
      return w.ref;
    }
    if (hiddenMode) return w.evaluated ? w.ref : "••••";
    if (fadeDisplay) {
      const d = fadeDisplay[idx];
      if (d === "full") return w.ref;
      if (d === "first") return `${[...w.ref][0] ?? ""}…`;
      return "••••";
    }
    return w.ref;
  };

  return (
    <div className="recite-surface p-4 sm:p-5 shadow-sm">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="px-2.5 py-0.5 rounded-full bg-brand-recite text-white text-[10px] font-black shadow-sm">تلاوت</span>
        <div className="text-sm font-black text-brand-recite dark:text-brand-recite">{MODE_TITLES[spec.mode]}</div>
        {verseNumberEnabled && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400">آیهٔ {toFa(spec.verse)}</div>
        )}
        {spec.mode === "fade" && (
          <div className="text-[11px] text-amber-700 dark:text-amber-300">نگاه: {toFa(peeks)} از {toFa(2)}</div>
        )}
      </div>

      {(spec.mode === "link" || (spec.mode === "voice" && !verseNumberEnabled)) && linkWords && (
        <div className="mb-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
            {verseNumberEnabled
              ? `آیهٔ ${toFa(spec.linkFromVerse ?? 0)} — از انتهای این آیه، آیهٔ بعد را از حفظ ادامه بده:`
              : "با توجه به این آیه، آیهٔ بعدی را از حفظ بخوان:"}
          </div>
          <div className="quran-text text-lg leading-9 text-slate-800 dark:text-slate-100">
            {formatQuranDisplay(linkWords.map((w) => w.ar).join(" "))}
          </div>
        </div>
      )}
      {spec.mode === "voice" && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
          {!verseNumberEnabled && !linkWords
            ? "آیهٔ آغازین سوره را کامل از حفظ بخوان تا مرورش ثبت شود."
            : "این کارت امروز سررسید است؛ آیه را کامل از حفظ بخوان تا مرورش ثبت شود."}
        </p>
      )}
      {spec.mode === "blind" && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
          متن آیه پنهان است؛ کامل و روان از حفظ بخوان. در این آزمون امکان اصلاح دستی کلمات فعال نیست.
        </p>
      )}

      {phase !== "attemptDone" && segments.length > 1 && activeEndWord && (
        <div className="mb-2.5 px-3 py-2 rounded-2xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-300/80 dark:border-amber-700/70 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-amber-900 dark:text-amber-200">
            بخش {toFa(activeSegIdx + 1)} از {toFa(segments.length)}
          </span>
          <span className="text-slate-700 dark:text-slate-200">
            تا کلمهٔ{" "}
            <span className="quran-text font-bold text-amber-950 dark:text-amber-100 px-1.5 py-0.5 rounded-lg bg-white/80 dark:bg-slate-800 border border-amber-300 dark:border-amber-700">
              {formatQuranDisplay(activeEndWord.ar)}
            </span>{" "}
            بخوانید و رها کنید
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500 dark:text-slate-400 mb-2">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-500" /> درست
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-rose-500" /> اشتباه
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-amber-400" /> بخش فعلی
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-slate-400" /> باقی آیه
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 mb-3" dir="rtl">
        {segments.map((seg, sIdx) => {
          const sliceIndices = Array.from({ length: seg.end - seg.start + 1 }, (_, k) => seg.start + k);
          return (
            <Fragment key={`${seg.start}-${seg.end}`}>
              {sIdx > 0 && segments.length > 1 && (
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 px-0.5 font-bold select-none">
                  |
                </span>
              )}
              {sliceIndices.map((idx) => {
                const w = wordStates[idx];
                if (!w) return null;
                const isStopWord = shouldRevealSegmentEndWord(idx, segments, activeSegIdx, phase === "attemptDone");
                return (
                  <button
                    key={w.wordId + idx}
                    type="button"
                    disabled={locked || spec.mode === "witness" || isBusy || !w.evaluated}
                    onClick={() => handleWordTap(idx)}
                    className={`min-h-[44px] relative px-2 py-1 rounded-xl border-2 text-base quran-text transition-all inline-flex items-center gap-1 ${chipClass(w, idx)} ${
                      !locked && spec.mode !== "witness" && !isBusy && w.evaluated ? "cursor-pointer" : "cursor-default"
                    }`}
                  >
                    <span>{formatQuranDisplay(displayText(w, idx))}</span>
                    {isStopWord && (
                      <span className="font-sans text-[9px] font-black px-1 py-0.2 rounded bg-amber-200/90 dark:bg-amber-800/80 text-amber-950 dark:text-amber-100">
                        توقف
                      </span>
                    )}
                  </button>
                );
              })}
            </Fragment>
          );
        })}
      </div>

      {phase === "holding" && (
        <div className="mb-3 space-y-1.5">
          <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-75"
              style={{ width: `${Math.min(100, Math.round(audioLevel * 300))}%` }}
            />
          </div>
          <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 text-center">
            در حال دریافت صدا… (با رها کردن دکمه، همین بخش بررسی می‌شود)
          </div>
        </div>
      )}

      {notice && <p className="text-[11px] text-amber-700 dark:text-amber-300 mb-2">{notice}</p>}
      {asrError && <p className="text-[11px] text-rose-700 dark:text-rose-300 mb-2">{asrError}</p>}

      {phase === "attemptDone" && lastEval && (
        <div
          className={`mb-3 rounded-2xl border-2 p-3 flex items-start gap-2 ${
            lastEval.passed
              ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40"
              : "border-amber-300 bg-amber-50 dark:bg-amber-950/40"
          }`}
        >
          {lastEval.passed ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <XCircle className="w-5 h-5 text-amber-600 shrink-0" />
          )}
          <div className="text-xs text-slate-700 dark:text-slate-200">
            {lastEval.passed
              ? "تلاوت قبول شد."
              : spec.mode === "blind"
                ? "آزمون خواندن از حفظ قبول نشد: برای قبولی، خطای قطعی باید صفر و دقت دست‌کم ۹۰٪ باشد."
                : "این تلاش کامل نشد."}{" "}
            شنیده‌شده: {toFa(lastEval.summary.matched)} از {toFa(lastEval.summary.totalWords)} کلمه
            {lastEval.summary.confirmedErrors > 0 &&
              ` — خطای قطعی: ${toFa(lastEval.summary.confirmedErrors)}`}
            {!locked && spec.mode !== "witness" && !lastEval.passed && (
              <span className="block mt-1 text-slate-500 dark:text-slate-400">
                اگر کلمه‌ای را درست خوانده بودی، رویش بزن تا «درست خواندم» ثبت شود.
              </span>
            )}
          </div>
        </div>
      )}

      {phase !== "attemptDone" && (
        <div className="flex flex-col items-center gap-2 py-2">
          <div className="relative inline-flex items-center justify-center">
            {phase === "holding" && (
              <>
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-emerald-400/35 animate-ping pointer-events-none"
                />
                <span
                  aria-hidden="true"
                  className="absolute -inset-2 rounded-full bg-emerald-400/25 transition-transform duration-75 pointer-events-none"
                  style={{ transform: `scale(${1 + Math.min(0.45, audioLevel * 0.9)})` }}
                />
              </>
            )}
            <button
              type="button"
              disabled={phase === "decoding"}
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
                e.preventDefault();
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore capture errors in synthetic test environments
                }
                void beginHold();
              }}
              onPointerUp={() => endHold()}
              onPointerCancel={() => endHold()}
              onLostPointerCapture={() => endHold()}
              onKeyDown={(e) => {
                if ((e.key === " " || e.key === "Enter") && !e.repeat) {
                  e.preventDefault();
                  void beginHold();
                }
              }}
              onKeyUp={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  endHold();
                }
              }}
              aria-pressed={phase === "holding"}
              className={`relative z-10 w-16 h-16 rounded-full flex items-center justify-center text-white transition-all touch-none select-none shadow-lg ${
                phase === "holding"
                  ? "bg-emerald-500 ring-4 ring-emerald-300/80 shadow-[0_0_24px_rgba(16,185,129,0.55)] scale-105"
                  : phase === "decoding"
                  ? "bg-slate-400 cursor-wait"
                  : "bg-teal-600 hover:bg-teal-700 active:scale-95 cursor-pointer"
              }`}
            >
              {phase === "decoding" ? <Loader2 className="w-7 h-7 animate-spin" /> : <Mic className="w-7 h-7" />}
            </button>
          </div>
          <span className="text-xs font-bold text-slate-700 dark:text-slate-200 text-center">
            {phase === "holding"
              ? "در حال دریافت صدا… رها کنید تا بررسی شود"
              : phase === "decoding"
              ? "در حال بررسی تلاوت…"
              : segments.length > 1
              ? `نگه دارید و بخش ${toFa(activeSegIdx + 1)} را بخوانید`
              : "دکمهٔ میکروفون را نگه دارید و بخوانید"}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
        {canPeek && phase !== "attemptDone" && (
          <button
            type="button"
            onClick={handlePeek}
            className="min-h-[44px] px-3.5 py-2 rounded-2xl bg-white dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-black flex items-center gap-1.5"
          >
            <Eye className="w-4 h-4" /> نمایش متن ({toFa(peeks)})
          </button>
        )}
        {canRetry && (
          <button
            type="button"
            onClick={resetAttempt}
            className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-black flex items-center gap-2 active:translate-y-[1px]"
          >
            <RotateCcw className="w-4 h-4" /> تلاش دوباره ({toFa(attemptsUsed)} از {toFa(MAX_RECITE_ATTEMPTS)})
          </button>
        )}
        {phase === "attemptDone" && (
          <button
            type="button"
            disabled={submittingDone}
            onClick={() => {
              if (submittingDone) return;
              setSubmittingDone(true);
              onDone(buildResult(lastEval?.passed ? "passed" : "failed"));
            }}
            className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-black flex items-center gap-2 active:translate-y-[1px]"
          >
            <ArrowLeft className="w-4 h-4" /> ادامه
          </button>
        )}
        {spec.optional && phase !== "attemptDone" && (
          <button
            type="button"
            disabled={submittingDone}
            onClick={() => {
              if (submittingDone) return;
              setSubmittingDone(true);
              onDone(buildResult("skipped"));
            }}
            className="min-h-[44px] px-3.5 py-2 rounded-2xl text-slate-500 dark:text-slate-400 disabled:opacity-50 text-xs font-bold flex items-center gap-1.5"
          >
            <SkipForward className="w-4 h-4" /> رد کردن
          </button>
        )}
      </div>
    </div>
  );
}

/** اجراکنندهٔ بلوک تلاوت جلسه: آیتم‌ها را یکی‌یکی با نمای تلاوت سرو می‌کند */
export function ReciteBlockRunner() {
  const reciteSession = useLearningStore((s) => s.reciteSession);
  const submitReciteResult = useLearningStore((s) => s.submitReciteResult);
  if (!reciteSession || !reciteSession.active) return null;
  const item = reciteSession.items[reciteSession.idx];
  if (!item) return null;
  const locked = reciteSession.purpose === "gate" || reciteSession.purpose === "exam";
  return (
    <div>
      <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-2">
        بخش تلاوت — آیهٔ {toFa(reciteSession.idx + 1)} از {toFa(reciteSession.items.length)}
      </div>
      <ReciteItemView
        key={item.spec.id}
        item={item}
        locked={locked}
        onDone={(result) => void submitReciteResult(result)}
      />
    </div>
  );
}
