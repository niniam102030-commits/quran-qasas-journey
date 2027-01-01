// src/components/learning/QuestionRenderer.tsx
// نمایش و جمع‌آوری پاسخ برای چهار شکل سوال. پاسخ بر پایه‌ی شناسه‌هاست، نه متن عربی.
import { useMemo, useRef, useState, useEffect } from "react";
import { HelpCircle, Check, X, RotateCcw, ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { ldb, verseKey, type QuestionRow } from "../../db/learningDb";
import { buildFaClozeModel } from "../../learning/faCloze";
import { getActiveSurahNumber } from "../../config/surahConfig";
import { usePreferencesStore } from "../../store/usePreferencesStore";
import { useHapticsAndSfx } from "../../hooks/useHapticsAndSfx";
import { labelOption } from "./questionOptionLabel";
import { buildClearQuestionPrompt, cleanFallbackPrompt, hasQuranicMarks } from "./questionPrompt";
import { shuffleItems, shuffleMatchRight, shuffleOrderBank } from "./questionShuffle";
import { formatQuranDisplay, isPersianLabelInArSlot } from "../../utils/quranDisplay";
import {
  buildWordContextSnippet,
  extractWordIdRef,
  isContextDependentWord,
  type WordContextSnippet,
} from "../../learning/wordContext";
import {
  resolveMatchHintPair,
  resolveMatchPick,
  type MatchPending,
  type MatchSide,
  type MatchTargetFlash,
} from "./matchSelection";
import {
  alignQuestionResponse,
  arePiecesEquivalent,
} from "../../learning/sequenceAlignment";

interface Item {
  id: string;
  ar?: string;
  fa?: string;
  num?: number;
  n?: number;
  words?: string[];
  wordsAr?: string[];
  wordIdx?: number[];
  wordRange?: { verse: number; from: number; to: number };
  contextBefore?: string;
  contextAfter?: string;
}

export interface StemData {
  ar?: string;
  arText?: string;
  openingAr?: string;
  arPrefix?: string;
  hideLastWords?: number;
  fa?: string;
  faTemplate?: string;
  verse?: number;
  shownVerse?: number;
  num?: number;
  number?: number;
  wordId?: string;
  contextBefore?: string;
  contextAfter?: string;
  contextHasMoreBefore?: boolean;
  contextHasMoreAfter?: boolean;
  hiddenIdx?: number[];
  faHidden?: { start: number; text: string }[];
  faSegments?: string[];
  showFa?: boolean;
  showVerse?: boolean;
  showAr?: boolean;
}

export type RenderableQuestion = QuestionRow & {
  promptFa?: string;
  stem?: StemData;
  options?: Item[];
  left?: Item[];
  right?: Item[];
  pairs?: [string, string][];
  bank?: Item[];
  answer?: unknown;
  explanationFa?: string;
};

interface Props {
  q: RenderableQuestion;
  locked: boolean;
  disableHint?: boolean;
  noHintNoticeFa?: string;
  /** بازخورد پس از تصحیح: شناسه‌های گزینه‌های غلط کاربر و (در سؤال انتخابی) شناسهٔ پاسخ درست */
  feedback?: { wrongIds: string[]; correctId?: string } | null;
  revealFeedback?: boolean;
  onSubmit: (response: unknown, meta: { usedHint: boolean; changedAnswer: boolean; responseMs: number; matchMistakes?: number; matchWrongPairs?: string[] }) => void;
}

function makeArStyle(fontSizePx: number): React.CSSProperties {
  return {
    fontFamily: "'KFGQPC-Hafs', 'UthmanTaha', serif",
    fontFeatureSettings: "normal",
    direction: "rtl",
    fontSize: `${fontSizePx}px`,
    lineHeight: 2.3,
  };
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
function toFarsiNum(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);
}

function renderRichFa(text: string | undefined) {
  if (!text) return null;
  const parts = text.split(/(«[^»]+»)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("«") && part.endsWith("»") && hasQuranicMarks(part)) {
      return (
        <span key={idx} className="quran-text font-normal text-[1.18em] mx-0.5">
          {formatQuranDisplay(part)}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function formatOpeningPrefix(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  if (trimmed.endsWith("…") || trimmed.endsWith("...")) return trimmed;
  return `${trimmed} …`;
}

export function extractEndingPrefixFromWords(
  words: { i: number; ar: string }[],
  q: Pick<RenderableQuestion, "stem" | "options" | "answer">,
): string | undefined {
  if (words.length === 0) return undefined;
  const hideLast = q.stem?.hideLastWords;
  if (typeof hideLast === "number" && hideLast > 0) {
    const keep = words.length - hideLast;
    return keep > 0 ? formatOpeningPrefix(words.slice(0, keep).map((w) => w.ar).join(" ")) : undefined;
  }
  const correctOpt = q.options?.find((o) => o.id === q.answer);
  let keep = 0;
  if (correctOpt?.wordRange?.from) {
    keep = correctOpt.wordRange.from - 1;
  } else if (correctOpt?.words?.length && correctOpt.words.every((id) => /^w\d+_\d+_\d+$/.test(id))) {
    const indices = correctOpt.words.map((id) => Number(/^w\d+_\d+_(\d+)$/.exec(id)![1]));
    keep = Math.min(...indices) - 1;
  } else if (correctOpt?.ar?.trim()) {
    const endCount = correctOpt.ar.trim().split(/\s+/).length;
    keep = words.length - endCount;
  }
  return keep > 0 && keep < words.length
    ? formatOpeningPrefix(words.slice(0, keep).map((w) => w.ar).join(" "))
    : undefined;
}

export function adaptPromptForNoVerseNumber(prompt: string, type: string, hasFramedAr: boolean): string {
  if (type === "ENDING_CHOICE" && hasFramedAr) return "پایان درست این آیه کدام است؟";
  if (type === "CLOZE_COMPLETE_REST") return "ادامهٔ این آیه را تا پایان کامل کن";
  if (type === "CLOZE_AR") return "جاهای خالی این آیه را پر کن";
  if (type === "MUTASHABIH_SPOT") return "کدام گزینه دقیقاً مطابق متن قرآن است؟";
  if (type === "ORDER_VERSES") return "آیات زیر را به ترتیب قرآن بچین";

  return cleanFallbackPrompt(prompt, false);
}

const isArabicItem = (o: Item, rangeLabels: Record<string, string>) =>
  Boolean(o.ar?.trim() || o.wordsAr?.length || o.wordRange || (o.words?.length && rangeLabels[o.id]));

const label = (o: Item, rangeLabels: Record<string, string>, arStyle: React.CSSProperties) => {
  const text = labelOption(o, rangeLabels);
  if (isArabicItem(o, rangeLabels) && !isPersianLabelInArSlot(text)) {
    if (o.contextBefore || o.contextAfter) {
      return (
        <span style={arStyle} className="inline-flex flex-wrap items-baseline justify-center gap-1 leading-relaxed">
          {o.contextBefore && (
            <span className="text-slate-400 dark:text-slate-500 text-[0.84em]">
              {formatQuranDisplay(o.contextBefore)}
            </span>
          )}
          <span className="px-1.5 py-0.2 rounded-lg bg-amber-100/80 dark:bg-teal-900/50 text-slate-900 dark:text-slate-100 border-b-2 border-amber-500 dark:border-teal-400">
            {formatQuranDisplay(text)}
          </span>
          {o.contextAfter && (
            <span className="text-slate-400 dark:text-slate-500 text-[0.84em]">
              {formatQuranDisplay(o.contextAfter)}
            </span>
          )}
        </span>
      );
    }
    return <span style={arStyle} className="text-slate-900 dark:text-slate-100">{formatQuranDisplay(text)}</span>;
  }
  return <span className="text-sm font-semibold">{text}</span>;
};

export default function QuestionRenderer({ q, locked, disableHint = false, noHintNoticeFa, feedback = null, revealFeedback = false, onSubmit }: Props) {
  const t0 = useRef(Date.now());
  const changed = useRef(false);
  const [hint, setHint] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [resolvedLabels, setResolvedLabels] = useState<Record<string, string>>({});
  const [resolvedStem, setResolvedStem] = useState<{
    arText?: string;
    fa?: string;
    wordContext?: WordContextSnippet;
  }>({});
  const [shuffleSalt] = useState(() => Math.floor(Math.random() * 0xffff));
  const arabicFontSize = usePreferencesStore((s) => s.arabicFontSize);
  const verseNumberEnabled = usePreferencesStore((s) => s.goals.verseNumber);
  const { playSfx } = useHapticsAndSfx();
  const arStyle = useMemo(() => makeArStyle(arabicFontSize), [arabicFontSize]);
  const shuffledOptions = useMemo(
    () => shuffleItems(q.options ?? [], `choice:${q.id}:${shuffleSalt}`),
    [q.id, q.options, shuffleSalt],
  );
  const directOpeningAr = q.stem?.openingAr?.trim() || q.stem?.arPrefix?.trim() || undefined;
  const framedAr =
    q.stem?.ar ??
    q.stem?.arText ??
    (directOpeningAr ? formatOpeningPrefix(directOpeningAr) : undefined) ??
    resolvedStem.arText;

  const hasFramedFa = Boolean(
    q.type !== "CLOZE_FA" && ((q.stem?.fa && !q.stem.ar) || resolvedStem.fa),
  );
  const gapCount =
    q.shape === "cloze" && q.answer && typeof q.answer === "object"
      ? new Set(Object.values(q.answer as Record<string, string>)).size
      : undefined;

  const precomputedWordContext = useMemo<WordContextSnippet | undefined>(() => {
    if (q.shape !== "choice" || q.stem?.showVerse || q.stem?.showAr) return undefined;
    const beforeAr = q.stem?.contextBefore?.trim() ?? "";
    const afterAr = q.stem?.contextAfter?.trim() ?? "";
    if (!beforeAr && !afterAr) return undefined;
    if (q.type === "WORD_AR_TO_FA") {
      const targetAr = (q.stem?.ar ?? q.stem?.arText ?? "").trim();
      if (!targetAr) return undefined;
      return {
        beforeAr,
        targetAr,
        afterAr,
        hasMoreBefore: Boolean(q.stem?.contextHasMoreBefore),
        hasMoreAfter: Boolean(q.stem?.contextHasMoreAfter),
      };
    }
    if (q.type === "WORD_FA_TO_AR" || q.type === "REVERSE_MEANING") {
      return {
        beforeAr,
        targetAr: "",
        afterAr,
        hasMoreBefore: Boolean(q.stem?.contextHasMoreBefore),
        hasMoreAfter: Boolean(q.stem?.contextHasMoreAfter),
      };
    }
    return undefined;
  }, [q.shape, q.type, q.stem]);

  const activeWordContext =
    q.shape === "choice" && !q.stem?.showVerse && !q.stem?.showAr
      ? precomputedWordContext ?? resolvedStem.wordContext
      : undefined;

  const displayPrompt = useMemo(
    () =>
      buildClearQuestionPrompt({
        id: q.id,
        type: q.type,
        shape: q.shape,
        promptFa: q.promptFa,
        verse: typeof q.verse === "number" ? q.verse : undefined,
        stem: q.stem,
        bankLength: q.bank?.length,
        answerLength: Array.isArray(q.answer) ? q.answer.length : undefined,
        gapCount,
        framedAr,
        hasFramedFa,
        hasWordContext: Boolean(activeWordContext),
        verseNumberEnabled,
      }),
    [q.id, q.type, q.shape, q.promptFa, q.verse, q.stem, q.bank?.length, q.answer, gapCount, framedAr, hasFramedFa, activeWordContext, verseNumberEnabled],
  );
  // راهنمای هوشمند بدون لو دادن پاسخ: در سوالات چهارگزینه‌ای یک گزینه نادرست حذف می‌شود
  const eliminatedChoiceId = useMemo(() => {
    if (!hint || q.shape !== "choice") return null;
    const wrong = shuffledOptions.find((o) => o.id !== q.answer);
    return wrong?.id ?? null;
  }, [hint, q.shape, q.answer, shuffledOptions]);

  useEffect(() => {
    let active = true;
    const items = [...(q.options ?? []), ...(q.left ?? []), ...(q.right ?? []), ...(q.bank ?? [])];
    const verses = new Map<number, Promise<{ i: number; ar: string }[]>>();
    const getWords = (verseNumber: number) => {
      if (!verses.has(verseNumber)) {
        verses.set(verseNumber, ldb.baseVerses.get(verseKey(getActiveSurahNumber(), verseNumber)).then((verse) => (verse?.words as { i: number; ar: string }[] | undefined) ?? []));
      }
      return verses.get(verseNumber)!;
    };
    Promise.all(items.map(async (item) => {
      if (item.wordRange) {
        const range = item.wordRange;
        const words = await getWords(range.verse);
        return [item.id, words.filter((word) => word.i >= range.from && word.i <= range.to).map((word) => word.ar).join(" ")] as const;
      }
      if (item.words?.length && item.words.every((id) => /^w\d+_\d+_\d+$/.test(id))) {
        const parsed = item.words.map((id) => {
          const match = /^w\d+_(\d+)_(\d+)$/.exec(id)!;
          return { id, verse: Number(match[1]), index: Number(match[2]) };
        });
        const verseWords = new Map(await Promise.all([...new Set(parsed.map((word) => word.verse))].map(async (n) => [n, await getWords(n)] as const)));
        const text = parsed.map((word) => verseWords.get(word.verse)?.find((entry) => entry.i === word.index)?.ar ?? "").filter(Boolean).join(" ");
        return [item.id, text] as const;
      }
      return [item.id, ""] as const;
    })).then((entries) => {
      if (active) setResolvedLabels(Object.fromEntries(entries));
    }).catch(() => {
      if (active) setResolvedLabels({});
    });
    return () => { active = false; };
  }, [q.id, q.options, q.left, q.right, q.bank]);

  // بارگذاری متن عربی یا ترجمهٔ ساقه از جدول پایه برای سؤال‌هایی که متنشان در stem ذخیره نشده
  // (از جمله آیهٔ مبنا در NEXT/PREV/BUILD_NEXT/BUILD_PREV، ترجمهٔ آیه، و کلمهٔ هدف در WORD_AR_TO_FA)
  useEffect(() => {
    let active = true;
    const stem = q.stem;
    const wordRef = extractWordIdRef(stem?.wordId, q.targets);
    const verseNum =
      stem?.shownVerse ??
      stem?.verse ??
      (typeof q.verse === "number" ? q.verse : wordRef?.verse);

    const TYPES_NEEDING_ANCHOR_AR = new Set([
      "VERSE_TO_NUMBER",
      "NEXT_VERSE_CHOICE",
      "PREV_VERSE_CHOICE",
      "BUILD_NEXT_VERSE",
      "BUILD_PREV_VERSE",
      "VERSE_TO_TRANSLATION",
      "ORDER_TRANSLATION_CHUNKS",
      "CLOZE_FA",
    ]);

    const needFa = Boolean((stem?.showFa || q.type === "TRANSLATION_TO_VERSE") && !stem?.fa);
    const needAr = Boolean((stem?.showVerse || stem?.showAr || TYPES_NEEDING_ANCHOR_AR.has(q.type)) && !stem?.ar && !stem?.arText);
    const needSingleWordAr = Boolean(
      q.type === "WORD_AR_TO_FA" &&
        q.shape === "choice" &&
        !stem?.ar &&
        !stem?.arText &&
        !needAr &&
        wordRef,
    );
    const needEndingPrefix = Boolean(q.type === "ENDING_CHOICE" && !stem?.ar && !stem?.arText && !directOpeningAr);
    const isWordChoice =
      q.shape === "choice" &&
      (q.type === "WORD_AR_TO_FA" || q.type === "WORD_FA_TO_AR" || q.type === "REVERSE_MEANING");
    const needWordContext = Boolean(
      isWordChoice &&
        !needAr &&
        !stem?.showVerse &&
        !stem?.showAr &&
        !precomputedWordContext &&
        wordRef,
    );

    if (!verseNum || (!needFa && !needAr && !needSingleWordAr && !needEndingPrefix && !needWordContext)) {
      setResolvedStem({});
      return () => { active = false; };
    }
    ldb.baseVerses.get(verseKey(getActiveSurahNumber(), verseNum)).then((verse) => {
      if (!active) return;
      const words = (verse?.words as { i: number; ar: string }[] | undefined) ?? [];
      const singleWord =
        needSingleWordAr && wordRef
          ? words.find((w) => w.i === wordRef.wordIndex)?.ar
          : undefined;
      let wordContext: WordContextSnippet | undefined;
      if (needWordContext && wordRef) {
        const targetWord = words.find((w) => w.i === wordRef.wordIndex);
        if (targetWord && isContextDependentWord(targetWord.ar)) {
          const snippet = buildWordContextSnippet(words, wordRef.wordIndex);
          if (snippet) {
            wordContext =
              q.type === "WORD_FA_TO_AR" || q.type === "REVERSE_MEANING"
                ? { ...snippet, targetAr: "" }
                : snippet;
          }
        }
      }
      setResolvedStem({
        arText: needAr
          ? (verse?.arText as string | undefined)
          : singleWord
          ? singleWord
          : needEndingPrefix
          ? extractEndingPrefixFromWords(words, q)
          : undefined,
        fa: needFa ? (verse?.fa as string | undefined) : undefined,
        wordContext,
      });
    }).catch(() => {
      if (active) setResolvedStem({});
    });
    return () => { active = false; };
  }, [q.id, q.stem, q.targets, q.type, q.shape, q.verse, directOpeningAr, precomputedWordContext]);

  useEffect(() => {
    t0.current = Date.now();
    changed.current = false;
    setHint(false);
    setSelectedChoice(null);
  }, [q.id]);

  const meta = () => ({
    usedHint: hint,
    changedAnswer: changed.current,
    responseMs: Date.now() - t0.current,
  });

  const handleChoiceSelect = (optionId: string) => {
    if (locked) return;
    if (selectedChoice && selectedChoice !== optionId) {
      changed.current = true;
    }
    setSelectedChoice(optionId);
    onSubmit(optionId, meta());
  };

  return (
    <div dir="rtl" className="w-full max-w-xl mx-auto space-y-5 px-3 py-2 select-none">
      {/* Prompt */}
      <div className="space-y-2">
        <h2 className="text-base sm:text-lg font-bold text-slate-800 dark:text-slate-100 leading-snug">
          {renderRichFa(displayPrompt)}
        </h2>

        {/* Stem Arabic or Persian Text (Iranian-Islamic Tazhib Frame) */}
        {q.type === "WORD_AR_TO_FA" && activeWordContext ? (
          <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-b from-[#fffdf7] to-[#f8f2e4] dark:from-[#162032] dark:to-[#1a2639] border-2 border-[#d4af37]/65 dark:border-teal-700/70 tazhib-frame text-center space-y-2">
            <p style={arStyle} className="leading-relaxed">
              {activeWordContext.hasMoreBefore && (
                <span className="text-slate-400/70 dark:text-slate-500/70 ml-1.5">…</span>
              )}
              {activeWordContext.beforeAr && (
                <span className="text-slate-500/70 dark:text-slate-400/65 ml-1.5">
                  {formatQuranDisplay(activeWordContext.beforeAr)}
                </span>
              )}
              <span className="inline-block px-2.5 py-0.5 mx-0.5 rounded-xl bg-amber-100/90 dark:bg-teal-900/60 text-amber-950 dark:text-teal-100 border-b-2 border-amber-500 dark:border-teal-400 shadow-sm">
                {formatQuranDisplay(activeWordContext.targetAr)}
              </span>
              {activeWordContext.afterAr && (
                <span className="text-slate-500/70 dark:text-slate-400/65 mr-1.5">
                  {formatQuranDisplay(activeWordContext.afterAr)}
                </span>
              )}
              {activeWordContext.hasMoreAfter && (
                <span className="text-slate-400/70 dark:text-slate-500/70 mr-1.5">…</span>
              )}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              فقط معنای کلمهٔ مشخص‌شده را انتخاب کن؛ کلمات کمرنگ فقط برای تشخیص کاربرد آن در آیه‌اند.
            </p>
          </div>
        ) : (
          framedAr && (
            <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-b from-[#fffdf7] to-[#f8f2e4] dark:from-[#162032] dark:to-[#1a2639] border-2 border-[#d4af37]/65 dark:border-teal-700/70 tazhib-frame text-center">
              <p style={arStyle}>{formatQuranDisplay(framedAr)}</p>
            </div>
          )
        )}
        {q.type !== "CLOZE_FA" && ((q.stem?.fa && !q.stem.ar) || resolvedStem.fa) && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed font-medium">
              «{q.stem?.fa ?? resolvedStem.fa}»
            </p>
          </div>
        )}
        {(q.type === "WORD_FA_TO_AR" || q.type === "REVERSE_MEANING") && activeWordContext && (
          <div className="p-3.5 sm:p-4 rounded-3xl bg-gradient-to-b from-[#fffdf7] to-[#f8f2e4] dark:from-[#162032] dark:to-[#1a2639] border-2 border-[#d4af37]/55 dark:border-teal-700/60 tazhib-frame text-center space-y-1.5">
            <p style={arStyle} className="leading-relaxed">
              {activeWordContext.hasMoreBefore && (
                <span className="text-slate-400/70 dark:text-slate-500/70 ml-1.5">…</span>
              )}
              {activeWordContext.beforeAr && (
                <span className="text-slate-600/80 dark:text-slate-300/80 ml-1.5">
                  {formatQuranDisplay(activeWordContext.beforeAr)}
                </span>
              )}
              <span
                aria-label="جای خالی کلمهٔ مورد سؤال"
                className="inline-flex items-center justify-center min-w-[3.2rem] px-2.5 py-0.5 mx-0.5 rounded-xl border-2 border-dashed border-amber-500 dark:border-teal-400 bg-amber-50/80 dark:bg-teal-950/40 text-amber-700 dark:text-teal-300 text-[0.78em] font-sans font-bold align-middle"
              >
                ؟
              </span>
              {activeWordContext.afterAr && (
                <span className="text-slate-600/80 dark:text-slate-300/80 mr-1.5">
                  {formatQuranDisplay(activeWordContext.afterAr)}
                </span>
              )}
              {activeWordContext.hasMoreAfter && (
                <span className="text-slate-400/70 dark:text-slate-500/70 mr-1.5">…</span>
              )}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              بافت آیه برای تشخیص نقش و معنای کلمهٔ مورد نظر
            </p>
          </div>
        )}
      </div>

      {/* Shapes */}
      {q.shape === "choice" && (
        <div className="grid grid-cols-1 gap-2.5">
          {shuffledOptions.map((o) => {
            const isSelected = selectedChoice === o.id;
            const isEliminated = eliminatedChoiceId === o.id;
            const isWrong = locked && !!feedback?.wrongIds.includes(o.id);
            const isCorrectReveal =
              locked && !!feedback && feedback.wrongIds.length > 0 && feedback.correctId === o.id;
            const isCorrectPick = locked && !feedback && isSelected;
            const isCorrect = isCorrectReveal || isCorrectPick;

            return (
              <button
                key={o.id}
                disabled={locked || isEliminated}
                onClick={() => {
                  playSfx("snap-click");
                  handleChoiceSelect(o.id);
                }}
                className={`min-h-[44px] w-full rounded-2xl p-4 text-right transition-all duration-150 border-2 border-b-[3px] active:border-b-2 active:translate-y-[1px] active:scale-[0.985] flex items-center justify-between gap-3 min-h-[3.75rem] ${
                  isEliminated
                    ? "opacity-35 line-through border-dashed border-b-2 border-slate-300 dark:border-slate-700 bg-slate-100/50 dark:bg-slate-900/40 cursor-not-allowed"
                    : isWrong
                    ? "answer-shake bg-rose-50 dark:bg-rose-950/50 border-brand-ruby text-rose-950 dark:text-rose-100 shadow-sm"
                    : isCorrect
                    ? "answer-pop bg-emerald-50 dark:bg-emerald-950/50 border-brand-success text-emerald-950 dark:text-emerald-100 shadow-sm"
                    : isSelected
                    ? "bg-brand-primary/10 border-brand-primary border-b-brand-primaryDark dark:bg-brand-primary/15 shadow-sm"
                    : "bg-termeh-card dark:bg-lapis-card border-termeh-border dark:border-lapis-border hover:border-brand-primary/60 hover:bg-brand-primary/[0.04]"
                } ${locked ? "cursor-default" : isEliminated ? "" : "cursor-pointer"}`}
              >
                <div className="flex-1 min-w-0 pr-1">{label(o, resolvedLabels, arStyle)}</div>
                <div
                  className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                    isWrong
                      ? "border-brand-ruby bg-brand-ruby text-white"
                      : isCorrect
                      ? "border-brand-success bg-brand-success text-white"
                      : isSelected
                      ? "border-brand-primary bg-brand-primary text-white"
                      : "border-slate-300 dark:border-slate-600"
                  }`}
                >
                  {isWrong ? (
                    <X className="w-3.5 h-3.5 stroke-[3]" />
                  ) : isCorrect || isSelected ? (
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {q.shape === "match" && (
        <MatchView
          q={q}
          locked={locked}
          feedback={feedback}
          hintActive={hint}
          rangeLabels={resolvedLabels}
          arStyle={arStyle}
          shuffleSalt={shuffleSalt}
          onDone={(p, matchMistakes, matchWrongPairs) => onSubmit(p, { ...meta(), matchMistakes, matchWrongPairs })}
          markChanged={() => (changed.current = true)}
        />
      )}

      {q.shape === "order" && (
        <OrderView
          q={q}
          locked={locked}
          revealFeedback={revealFeedback}
          hintActive={hint}
          rangeLabels={resolvedLabels}
          arStyle={arStyle}
          shuffleSalt={shuffleSalt}
          onDone={(a) => onSubmit(a, meta())}
          markChanged={() => (changed.current = true)}
        />
      )}

      {q.shape === "cloze" && (
        <ClozeView
          q={q}
          locked={locked}
          revealFeedback={revealFeedback}
          hintActive={hint}
          rangeLabels={resolvedLabels}
          arStyle={arStyle}
          shuffleSalt={shuffleSalt}
          onDone={(m) => onSubmit(m, meta())}
          markChanged={() => (changed.current = true)}
        />
      )}

      {!locked && !disableHint && q.stage !== 8 && (
        <div className="space-y-2 pt-2">
          <div className="flex items-center justify-end">
            <button
              onClick={() => {
                playSfx("snap-click");
                setHint(true);
              }}
              disabled={hint}
              aria-expanded={hint}
              className="min-h-[44px] text-xs flex items-center gap-1.5 py-1.5 px-3 rounded-xl text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/30 hover:bg-amber-100/80 dark:hover:bg-amber-950/50 disabled:opacity-60 transition-colors"
            >
              <HelpCircle className="w-4 h-4" />
              <span>{hint ? "راهنما فعال شد" : "راهنمای هوشمند"}</span>
            </button>
          </div>
          {hint && (
            <div role="note" className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs sm:text-sm leading-relaxed text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100 flex items-start gap-2">
              <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {q.shape === "choice"
                  ? `یک گزینهٔ نادرست حذف شد.${verseNumberEnabled && q.stem?.verse ? ` (آیهٔ ${toFarsiNum(q.stem.verse)})` : ""}`
                  : q.shape === "order"
                  ? "بخش بعدیِ درست در پایین با حاشیهٔ طلایی مشخص شد."
                  : q.shape === "match"
                  ? "جفت درست مورد انتخاب‌شده با حاشیهٔ طلایی مشخص شد."
                  : "دو گزینهٔ نزدیک‌تر برای جای خالیِ فعال با حاشیهٔ طلایی مشخص شدند."}
              </span>
            </div>
          )}
        </div>
      )}
      {!locked && (disableHint || q.stage === 8) && (
        <div className="pt-2 text-left">
          <span className="text-[11px] text-slate-400">
            {disableHint ? (noHintNoticeFa || "آزمون میانبر (بدون راهنما)") : "آزمون پایانی مرحلهٔ ۸ (بدون راهنما)"}
          </span>
        </div>
      )}
    </div>
  );
}

function MatchView({
  q,
  locked,
  feedback = null,
  hintActive,
  onDone,
  markChanged,
  rangeLabels,
  arStyle,
  shuffleSalt,
}: {
  q: RenderableQuestion;
  locked: boolean;
  feedback?: { wrongIds: string[]; correctId?: string } | null;
  hintActive: boolean;
  rangeLabels: Record<string, string>;
  arStyle: React.CSSProperties;
  shuffleSalt: number;
  onDone: (p: [string, string][], matchMistakes: number, matchWrongPairs: string[]) => void;
  markChanged: () => void;
}) {
  const [pairs, setPairs] = useState<[string, string][]>([]);
  const [pending, setPending] = useState<MatchPending | null>(null);
  const [wrongFlash, setWrongFlash] = useState<{ leftId: string; rightId: string } | null>(null);
  const [matchedFlash, setMatchedFlash] = useState<MatchTargetFlash | null>(null);
  const mistakesRef = useRef(0);
  const wrongPairsRef = useRef<string[]>([]);
  const flashTimerRef = useRef<number | null>(null);
  const matchedFlashTimerRef = useRef<number | null>(null);
  const { playSfx } = useHapticsAndSfx();

  const leftItems = useMemo(() => q.left ?? [], [q.left]);
  const rightItems = useMemo(
    () => shuffleMatchRight(leftItems, q.right ?? [], q.pairs, `match:${q.id}:${shuffleSalt}`),
    [leftItems, q.right, q.pairs, q.id, shuffleSalt],
  );

  useEffect(() => {
    setPairs([]);
    setPending(null);
    setWrongFlash(null);
    setMatchedFlash(null);
    mistakesRef.current = 0;
    wrongPairsRef.current = [];
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    if (matchedFlashTimerRef.current) window.clearTimeout(matchedFlashTimerRef.current);
  }, [q.id]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      if (matchedFlashTimerRef.current) window.clearTimeout(matchedFlashTimerRef.current);
    };
  }, []);

  const usedL = useMemo(() => new Set(pairs.map((p) => p[0])), [pairs]);
  const usedR = useMemo(() => new Set(pairs.map((p) => p[1])), [pairs]);
  const need = leftItems.length;

  // راهنمای هوشمند تطبیق: مشخص کردن همتای مورد انتخاب‌شده (از هر یک از دو ستون) یا یک مورد جفت‌نشده
  const hintPair = useMemo(
    () =>
      resolveMatchHintPair({
        hintActive,
        expectedPairs: q.pairs,
        pending,
        leftIds: leftItems.map((l) => l.id),
        usedLeft: usedL,
        usedRight: usedR,
      }),
    [hintActive, q.pairs, pending, leftItems, usedL, usedR],
  );

  const pickItem = (side: MatchSide, id: string) => {
    const outcome = resolveMatchPick({
      side,
      id,
      pending,
      expectedPairs: q.pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked,
    });
    if (!outcome) return;

    if (outcome.changed) markChanged();
    playSfx(outcome.sfx);
    setPending(outcome.pending);

    if (outcome.wrongPair && outcome.wrongPairKey) {
      mistakesRef.current += 1;
      wrongPairsRef.current.push(outcome.wrongPairKey);
      setWrongFlash(outcome.wrongPair);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => setWrongFlash(null), 900);
      return;
    }

    if (outcome.matchedPair) {
      const np: [string, string][] = [...pairs, outcome.matchedPair];
      setPairs(np);
      if (outcome.targetFlash) {
        setMatchedFlash(outcome.targetFlash);
        if (matchedFlashTimerRef.current) window.clearTimeout(matchedFlashTimerRef.current);
        matchedFlashTimerRef.current = window.setTimeout(() => setMatchedFlash(null), 450);
      }
      if (np.length === need) onDone(np, mistakesRef.current, [...wrongPairsRef.current]);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2.5 items-stretch min-h-[44vh]">
        {/* Left column */}
        <div className="grid gap-2 h-full" style={{ gridTemplateRows: `repeat(${Math.max(need, 1)}, minmax(0, 1fr))` }}>
          {leftItems.map((l) => {
            const isUsed = usedL.has(l.id);
            const isSelected = pending?.side === "left" && pending.id === l.id;
            const awaitingMatch = pending?.side === "right";
            const isHinted = hintPair?.leftId === l.id;
            const myPair = pairs.find((p) => p[0] === l.id);
            const pairWrong = locked && !!feedback && !!myPair && feedback.wrongIds.includes(`${myPair[0]}>${myPair[1]}`);
            const pairRight = locked && !!feedback && !!myPair && !pairWrong;
            const isWrongFlashL = wrongFlash?.leftId === l.id;
            const isMatchedFlashL = matchedFlash?.side === "left" && matchedFlash.id === l.id;
            return (
              <button
                key={l.id}
                type="button"
                aria-pressed={isSelected}
                disabled={locked || isUsed}
                onClick={() => pickItem("left", l.id)}
                className={`min-h-[44px] w-full h-full flex items-center justify-center p-3 rounded-2xl border-2 text-center transition-all ${
                  isWrongFlashL
                    ? "border-rose-500 bg-rose-100 dark:bg-rose-950/50 ring-2 ring-rose-400 animate-pulse"
                    : isMatchedFlashL
                    ? "border-emerald-500 bg-emerald-100 dark:bg-emerald-950/50"
                    : isUsed && pairWrong
                    ? "border-rose-500 bg-rose-50 dark:bg-rose-950/40 ring-2 ring-rose-300 dark:ring-rose-800"
                    : isUsed && pairRight
                    ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40"
                    : isUsed
                    ? "opacity-30 border-dashed border-slate-300 dark:border-slate-700 bg-transparent"
                    : isSelected
                    ? "border-amber-500 bg-amber-100/70 dark:bg-amber-950/40 text-amber-900 shadow-sm"
                    : isHinted
                    ? "border-amber-400 ring-2 ring-amber-300 dark:ring-amber-700 bg-amber-50/70 dark:bg-amber-950/30 cursor-pointer"
                    : awaitingMatch
                    ? "border-amber-300 dark:border-amber-700/60 bg-white dark:bg-[#1e2738] hover:bg-amber-50/50 cursor-pointer"
                    : "border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1e2738] hover:border-amber-300 cursor-pointer"
                }`}
              >
                {label(l, rangeLabels, arStyle)}
              </button>
            );
          })}
        </div>

        {/* Right column */}
        <div className="grid gap-2 h-full" style={{ gridTemplateRows: `repeat(${Math.max(need, 1)}, minmax(0, 1fr))` }}>
          {rightItems.map((r) => {
            const isUsed = usedR.has(r.id);
            const isSelected = pending?.side === "right" && pending.id === r.id;
            const awaitingMatch = pending?.side === "left";
            const isHinted = hintPair?.rightId === r.id;
            const myPairR = pairs.find((p) => p[1] === r.id);
            const pairWrongR = locked && !!feedback && !!myPairR && feedback.wrongIds.includes(`${myPairR[0]}>${myPairR[1]}`);
            const pairRightR = locked && !!feedback && !!myPairR && !pairWrongR;
            const isWrongFlashR = wrongFlash?.rightId === r.id;
            const isMatchedFlashR = matchedFlash?.side === "right" && matchedFlash.id === r.id;
            return (
              <button
                key={r.id}
                type="button"
                aria-pressed={isSelected}
                disabled={locked || isUsed}
                onClick={() => pickItem("right", r.id)}
                className={`min-h-[44px] w-full h-full flex items-center justify-center p-3 rounded-2xl border-2 text-center transition-all ${
                  isWrongFlashR
                    ? "border-rose-500 bg-rose-100 dark:bg-rose-950/50 ring-2 ring-rose-400 animate-pulse"
                    : isMatchedFlashR
                    ? "border-emerald-500 bg-emerald-100 dark:bg-emerald-950/50"
                    : isUsed && pairWrongR
                    ? "border-rose-500 bg-rose-50 dark:bg-rose-950/40 ring-2 ring-rose-300 dark:ring-rose-800"
                    : isUsed && pairRightR
                    ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40"
                    : isUsed
                    ? "opacity-30 border-dashed border-slate-300 dark:border-slate-700 bg-transparent"
                    : isSelected
                    ? "border-amber-500 bg-amber-100/70 dark:bg-amber-950/40 text-amber-900 shadow-sm"
                    : isHinted
                    ? "border-amber-400 ring-2 ring-amber-300 dark:ring-amber-700 bg-amber-50/70 dark:bg-amber-950/30 cursor-pointer"
                    : awaitingMatch
                    ? "border-amber-300 dark:border-amber-700/60 bg-white dark:bg-[#1e2738] hover:bg-amber-50/50 cursor-pointer"
                    : "border-slate-200 dark:border-slate-700 bg-white dark:bg-[#1e2738] hover:border-amber-300 cursor-pointer"
                }`}
              >
                {label(r, rangeLabels, arStyle)}
              </button>
            );
          })}
        </div>
      </div>

      {pairs.length > 0 && !locked && (
        <div className="flex justify-center">
          <button
            onClick={() => {
              setPairs([]);
              setPending(null);
              setWrongFlash(null);
              setMatchedFlash(null);
              if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
              if (matchedFlashTimerRef.current) window.clearTimeout(matchedFlashTimerRef.current);
              markChanged();
            }}
            className="min-h-[44px] text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 flex items-center gap-1 py-1 px-3 rounded-lg hover:bg-black/5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>پاک‌کردن جفت‌ها و چیدن دوباره</span>
          </button>
        </div>
      )}
    </div>
  );
}

function OrderView({
  q,
  locked,
  revealFeedback = false,
  hintActive,
  onDone,
  markChanged,
  rangeLabels,
  arStyle,
  shuffleSalt,
}: {
  q: RenderableQuestion;
  locked: boolean;
  revealFeedback?: boolean;
  hintActive: boolean;
  rangeLabels: Record<string, string>;
  arStyle: React.CSSProperties;
  shuffleSalt: number;
  onDone: (a: string[]) => void;
  markChanged: () => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const { playSfx } = useHapticsAndSfx();
  const answerArr = useMemo(() => (Array.isArray(q.answer) ? (q.answer as string[]) : []), [q.answer]);
  const expectedCount = answerArr.length || (q.bank?.length ?? 0);
  const bank = useMemo(
    () => shuffleOrderBank(q.bank ?? [], answerArr.length ? answerArr : undefined, `order:${q.id}:${shuffleSalt}`),
    [q.bank, answerArr, q.id, shuffleSalt],
  );
  const byId = useMemo(() => new Map(bank.map((b) => [b.id, b])), [bank]);

  useEffect(() => {
    setPicked([]);
  }, [q.id]);

  // راهنمای هوشمند: قطعهٔ بعدیِ درست (یا هم‌متنِ آن) را اگر در بانک باقی مانده باشد هایلایت می‌کند
  const hintedNextId = useMemo(() => {
    if (!hintActive || !answerArr.length) return null;
    const expectedNextId = answerArr[picked.length];
    if (!expectedNextId) return null;
    const nextAvailable = bank.find(
      (b) => !picked.includes(b.id) && arePiecesEquivalent(byId, b.id, expectedNextId, rangeLabels),
    );
    return nextAvailable?.id ?? null;
  }, [hintActive, answerArr, picked, bank, byId, rangeLabels]);

  const orderAlignment = useMemo(() => {
    if (!locked || !revealFeedback) return null;
    return alignQuestionResponse(q, picked, rangeLabels);
  }, [locked, revealFeedback, q, picked, rangeLabels]);

  const removePicked = (id: string) => {
    if (locked) return;
    playSfx("snap-click");
    setPicked(picked.filter((x) => x !== id));
    markChanged();
  };

  const addPicked = (id: string) => {
    if (locked) return;
    playSfx("snap-click");
    setPicked([...picked, id]);
  };

  const movePicked = (index: number, delta: -1 | 1) => {
    if (locked) return;
    const target = index + delta;
    if (target < 0 || target >= picked.length) return;
    playSfx("snap-click");
    const next = picked.slice();
    [next[index], next[target]] = [next[target], next[index]];
    setPicked(next);
    markChanged();
  };

  const canSubmit = !locked && picked.length > 0 && (expectedCount === 0 || picked.length >= expectedCount);

  return (
    <div className="space-y-4">
      {/* Answer Slots Box */}
      <div dir="rtl" className="min-h-[5.5rem] p-3 rounded-3xl bg-[#f7f2e4]/70 dark:bg-slate-900/60 border-2 border-dashed border-[#d9ccb2] dark:border-slate-700 flex flex-wrap gap-2 items-center justify-start">
        {picked.length === 0 && !(locked && revealFeedback && orderAlignment) ? (
          <span className="text-xs text-slate-400 mx-auto">
            بخش‌ها را به ترتیب درست از پایین لمس کن ({toFarsiNum(expectedCount)} بخش)
          </span>
        ) : locked && revealFeedback && orderAlignment ? (
          orderAlignment.alignedUserSlots.map((slot, idx) => {
            const item = byId.get(slot.item.id);
            if (!item) return null;
            if (slot.kind === "missing") {
              return (
                <div
                  key={`miss-${slot.expectedIndex}-${idx}`}
                  className="inline-flex items-center gap-1.5 py-1.5 px-2.5 rounded-2xl bg-rose-50/40 dark:bg-rose-950/20 border-2 border-dashed border-rose-400 dark:border-rose-500 text-rose-800 dark:text-rose-200"
                >
                  <span className="text-[10px] font-sans font-bold px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/70 text-rose-700 dark:text-rose-200">
                    جاافتاده
                  </span>
                  {label(item, rangeLabels, arStyle)}
                </div>
              );
            }
            const isMatched = slot.kind === "matched";
            return (
              <div
                key={`slot-${slot.actualIndex}-${idx}`}
                className={`inline-flex items-center gap-1 py-1.5 px-2.5 rounded-2xl border-2 shadow-sm ${
                  isMatched
                    ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 text-emerald-950 dark:text-emerald-100"
                    : "bg-rose-50 dark:bg-rose-950/50 border-rose-500 text-rose-950 dark:text-rose-100 ring-1 ring-rose-300 dark:ring-rose-800"
                }`}
              >
                {label(item, rangeLabels, arStyle)}
              </div>
            );
          })
        ) : (
          picked.map((id, idx) => {
            const item = byId.get(id);
            if (!item) return null;
            return (
              <div
                key={id}
                className="inline-flex items-center gap-1 py-1.5 px-2 rounded-2xl bg-white dark:bg-slate-800 border-2 border-amber-300 dark:border-amber-700 shadow-sm"
              >
                {!locked && idx > 0 && (
                  <button
                    type="button"
                    onClick={() => movePicked(idx, -1)}
                    title="جابه‌جایی به قبل"
                    className="min-h-[44px] min-w-[44px] p-2 rounded-xl text-slate-400 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-slate-700 inline-flex items-center justify-center"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => removePicked(id)}
                  title="حذف از ترتیب"
                  className="min-h-[44px] px-1 active:scale-95 transition-transform"
                >
                  {label(item, rangeLabels, arStyle)}
                </button>
                {!locked && idx < picked.length - 1 && (
                  <button
                    type="button"
                    onClick={() => movePicked(idx, 1)}
                    title="جابه‌جایی به بعد"
                    className="min-h-[44px] min-w-[44px] p-2 rounded-xl text-slate-400 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-slate-700 inline-flex items-center justify-center"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Available Bank Items */}
      <div className="flex flex-wrap gap-2 justify-center pt-1">
        {bank
          .filter((b) => !picked.includes(b.id))
          .map((b) => {
            const isHinted = hintedNextId === b.id;
            return (
              <button
                key={b.id}
                disabled={locked}
                onClick={() => addPicked(b.id)}
                className={`min-h-[44px] py-2.5 px-3.5 rounded-2xl border-2 shadow-sm active:scale-95 transition-all ${
                  isHinted
                    ? "bg-amber-50 dark:bg-amber-950/50 border-amber-500 ring-2 ring-amber-300 dark:ring-amber-700"
                    : "bg-white dark:bg-[#1e2738] border-slate-200 dark:border-slate-700 hover:border-amber-400"
                }`}
              >
                {label(b, rangeLabels, arStyle)}
              </button>
            );
          })}
      </div>

      {picked.length > 0 && !locked && (
        <div className="flex justify-center">
          <button
            onClick={() => {
              setPicked([]);
              markChanged();
            }}
            className="min-h-[44px] text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 flex items-center gap-1 py-1 px-3 rounded-lg hover:bg-black/5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>پاک‌کردن و چیدن دوباره</span>
          </button>
        </div>
      )}

      {/* Action Check button for order */}
      <button
        disabled={!canSubmit}
        onClick={() => onDone(picked)}
        className="min-h-[44px] w-full py-3.5 px-6 rounded-2xl font-bold text-white bg-[#b37e3d] hover:bg-[#9d6b2f] disabled:opacity-40 disabled:cursor-not-allowed shadow-md shadow-amber-900/10 active:scale-[0.99] transition-all"
      >
        {expectedCount > 0 && picked.length < expectedCount
          ? `بررسی ترتیب (${toFarsiNum(picked.length)} از ${toFarsiNum(expectedCount)} بخش)`
          : "بررسی پاسخ"}
      </button>
    </div>
  );
}

function ClozeView({
  q,
  locked,
  revealFeedback = false,
  hintActive,
  onDone,
  markChanged,
  rangeLabels,
  arStyle,
  shuffleSalt,
}: {
  q: RenderableQuestion;
  locked: boolean;
  revealFeedback?: boolean;
  hintActive: boolean;
  rangeLabels: Record<string, string>;
  arStyle: React.CSSProperties;
  shuffleSalt: number;
  onDone: (m: Record<string, string>) => void;
  markChanged: () => void;
}) {
  const answerMap = useMemo(() => (q.answer as Record<string, string>) ?? {}, [q.answer]);
  const gaps = useMemo(() => Object.keys(answerMap), [answerMap]);
  const [filled, setFilled] = useState<Record<string, string>>({});
  const [activeGap, setActiveGap] = useState<string | null>(gaps[0] ?? null);
  const [verseWords, setVerseWords] = useState<{ i: number; ar: string }[]>([]);
  const [baseFa, setBaseFa] = useState<string | null>(null);
  const { playSfx } = useHapticsAndSfx();
  const shuffledBank = useMemo(
    () => shuffleItems(q.bank ?? [], `cloze:${q.id}:${shuffleSalt}`),
    [q.bank, q.id, shuffleSalt],
  );
  const byId = useMemo(() => new Map((q.bank ?? []).map((b) => [b.id, b])), [q.bank]);

  // در داده‌های جاخالی، هر آیتم بانک می‌تواند یک «تکه»ی چندکلمه‌ای باشد
  // (wordIdx آن چند کلمه از آیه را پوشش می‌دهد) و کلید پاسخ برای هر کلمه از
  // تکه جدا ثبت شده، ولی مقدار همه‌شان همان یک آیتم است. پس جای خالی واقعی
  // «تکه» است، نه تک‌کلمه: کلمه‌های زیر پوشش تکه باید در متن آیه پنهان شوند
  // و پر/خالی‌کردن هم در سطح تکه انجام شود تا نگاشت پاسخ برای نمره‌دهی
  // (که کلیدبه‌کلید مقایسه می‌کند) دست‌نخورده بماند.
  const gapOfWord = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of gaps) {
      const item = byId.get(answerMap[g]);
      const idxs = item?.wordIdx?.length ? item.wordIdx : [Number(g)];
      const start = String(Math.min(...idxs));
      for (const wi of idxs) {
        const key = String(wi);
        if (!map.has(key)) map.set(key, start);
      }
    }
    return map;
  }, [gaps, byId, answerMap]);

  const canonicalGaps = useMemo(
    () => gaps.filter((g) => gapOfWord.get(g) === g),
    [gaps, gapOfWord],
  );

  useEffect(() => {
    setFilled({});
    setActiveGap(gaps[0] ?? null);
  }, [q.id, gaps]);

  useEffect(() => {
    let active = true;
    const verseNum = q.stem?.verse;
    if (!verseNum) {
      setVerseWords([]);
      setBaseFa(null);
      return () => { active = false; };
    }
    if (q.type === "CLOZE_FA") {
      // برای ساخت قالبِ جای‌خالی‌دارِ ترجمه، متن پایه‌ی آیه لازم است.
      ldb.baseVerses.get(verseKey(getActiveSurahNumber(), verseNum)).then((verse) => {
        if (active) setBaseFa((verse?.fa as string | undefined) ?? null);
      }).catch(() => {
        if (active) setBaseFa(null);
      });
      return () => { active = false; };
    }
    ldb.baseVerses.get(verseKey(getActiveSurahNumber(), verseNum)).then((verse) => {
      if (!active) return;
      const words = (verse?.words as { i: number; ar: string }[] | undefined) ?? [];
      setVerseWords(words);
    }).catch(() => {
      if (active) setVerseWords([]);
    });
    return () => { active = false; };
  }, [q.id, q.stem?.verse, q.type]);

  const used = useMemo(() => new Set(Object.values(filled)), [filled]);

  // راهنمای هوشمند جای‌خالی: دو کاندیدا (یکی درست/هم‌متن + یکی غلط) برای جای خالی فعال هایلایت می‌شوند
  const hintedCandidateIds = useMemo(() => {
    const set = new Set<string>();
    if (!hintActive || !activeGap) return set;
    const correctId = answerMap[activeGap];
    if (correctId) {
      const candidate = shuffledBank.find(
        (b) => !used.has(b.id) && arePiecesEquivalent(byId, b.id, correctId, rangeLabels),
      );
      if (candidate) set.add(candidate.id);
    }
    const distractor = shuffledBank.find(
      (b) => !used.has(b.id) && (!correctId || !arePiecesEquivalent(byId, b.id, correctId, rangeLabels)),
    );
    if (distractor) set.add(distractor.id);
    return set;
  }, [hintActive, activeGap, answerMap, shuffledBank, used, byId, rangeLabels]);

  const clozeSeqAlignment = useMemo(() => {
    if (!locked || !revealFeedback || q.type !== "CLOZE_COMPLETE_REST") return null;
    return alignQuestionResponse(q, filled, rangeLabels);
  }, [locked, revealFeedback, q, filled, rangeLabels]);

  const place = (bid: string) => {
    if (!activeGap || locked) return;
    playSfx("snap-click");
    // پر کردن در سطح تکه: همه‌ی کلیدهای زیر پوشش این تکه همان آیتم را می‌گیرند.
    const start = gapOfWord.get(activeGap) ?? activeGap;
    const nextFilled = { ...filled };
    for (const g of gaps) {
      if (gapOfWord.get(g) === start) nextFilled[g] = bid;
    }
    setFilled(nextFilled);
    const nextGap = gaps.find((g) => !nextFilled[g]);
    setActiveGap(nextGap ?? null);
    if (!nextGap) {
      onDone(nextFilled);
    }
  };

  const clearGap = (g: string) => {
    if (locked) return;
    playSfx("snap-click");
    const start = gapOfWord.get(g) ?? g;
    const nextFilled = { ...filled };
    for (const k of gaps) {
      if (gapOfWord.get(k) === start) delete nextFilled[k];
    }
    setFilled(nextFilled);
    setActiveGap(start);
    markChanged();
  };

  const renderGapButton = (g: string, idx: number, inline = false) => {
    const filledId = filled[g];
    const item = filledId ? byId.get(filledId) : null;
    const isActive = activeGap === g;
    let gapTone = item
      ? "bg-amber-100 border-amber-400 text-amber-900 dark:bg-amber-950 dark:border-amber-700 dark:text-amber-200"
      : isActive
      ? "border-amber-500 bg-white dark:bg-slate-800 ring-2 ring-amber-300 dark:ring-amber-900"
      : "border-dashed border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-800/50";
    if (locked && revealFeedback && item) {
      if (clozeSeqAlignment) {
        const canonicalIdx = canonicalGaps.indexOf(g);
        const st = canonicalIdx !== -1 ? clozeSeqAlignment.actualStatusByIndex[canonicalIdx] : undefined;
        gapTone =
          st === "matched"
            ? "bg-emerald-50 border-emerald-500 text-emerald-950 dark:bg-emerald-950/60 dark:border-emerald-500 dark:text-emerald-100"
            : "bg-rose-50 border-rose-500 text-rose-950 dark:bg-rose-950/60 dark:border-rose-500 dark:text-rose-100 ring-1 ring-rose-300 dark:ring-rose-800";
      } else {
        const ok = arePiecesEquivalent(byId, filledId, answerMap[g], rangeLabels);
        gapTone = ok
          ? "bg-emerald-50 border-emerald-500 text-emerald-950 dark:bg-emerald-950/60 dark:border-emerald-500 dark:text-emerald-100"
          : "bg-rose-50 border-rose-500 text-rose-950 dark:bg-rose-950/60 dark:border-rose-500 dark:text-rose-100 ring-1 ring-rose-300 dark:ring-rose-800";
      }
    }
    return (
      <button
        key={g}
        disabled={locked}
        onClick={() => (filledId ? clearGap(g) : setActiveGap(g))}
        className={`min-h-[44px] ${inline ? "inline-flex mx-1 align-middle" : "flex"} min-w-[4.5rem] py-1.5 px-3 rounded-2xl border-2 transition-all items-center justify-center ${gapTone}`}
      >
        {item ? (
          label(item, rangeLabels, arStyle)
        ) : (
          <span className="text-xs font-sans text-slate-400">
            جای خالی {toFarsiNum(idx + 1)}
          </span>
        )}
      </button>
    );
  };

  const canRenderInlineArabic =
    verseWords.length > 0 &&
    gaps.length > 0 &&
    gaps.every((g) => verseWords.some((w) => String(w.i) === g));

  const faModel = useMemo(() => buildFaClozeModel(q, baseFa), [q, baseFa]);
  const faParts = faModel?.parts ?? null;
  const faKeys = faModel?.keys ?? gaps;
  const canRenderInlineFa = Boolean(faModel);

  return (
    <div className="space-y-4">
      {/* Gap Fillers View */}
      <div className="p-4 rounded-3xl bg-[#fcf9f2] dark:bg-slate-900 border border-[#e8dfcd] dark:border-slate-800 space-y-3">
        <div className="text-xs font-semibold text-slate-500">
          روی گزینه‌های پایین بزن تا جاهای خالی پر شوند:
        </div>

        {canRenderInlineArabic ? (
          <div style={arStyle} className="text-right text-slate-900 dark:text-slate-100 leading-[2.6]">
            {verseWords.map((w) => {
              const key = String(w.i);
              const gapIdx = canonicalGaps.indexOf(key);
              if (gapIdx !== -1) {
                return renderGapButton(key, gapIdx, true);
              }
              // کلمه زیر پوشش یک تکه است و دکمه‌اش در ابتدای تکه رندر شده؛
              // خودش نباید دوباره در متن دیده شود (علت آیه‌های تکراری/ساختگی).
              if (gapOfWord.has(key)) {
                return null;
              }
              return (
                <span key={w.i} className="inline-block mx-1">
                  {formatQuranDisplay(w.ar)}
                </span>
              );
            })}
            {clozeSeqAlignment &&
              clozeSeqAlignment.missingItems.map((m, idx) => {
                const missItem = byId.get(m.item.id);
                if (!missItem) return null;
                return (
                  <span
                    key={`cloze-miss-${m.expectedIndex}-${idx}`}
                    className="inline-flex mx-1 align-middle items-center gap-1 py-1 px-2.5 rounded-2xl border-2 border-dashed border-rose-400 dark:border-rose-500 bg-rose-50/40 dark:bg-rose-950/20 text-rose-800 dark:text-rose-200"
                  >
                    <span className="text-[10px] font-sans font-bold px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/70 text-rose-700 dark:text-rose-200">
                      جاافتاده
                    </span>
                    {label(missItem, rangeLabels, arStyle)}
                  </span>
                );
              })}
          </div>
        ) : canRenderInlineFa && faParts ? (
          <div className="text-sm sm:text-base leading-loose text-slate-800 dark:text-slate-100 font-medium">
            {faParts.map((part, idx) => (
              <span key={idx}>
                {part}
                {idx < faKeys.length && renderGapButton(faKeys[idx], idx, true)}
              </span>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2.5 items-center justify-center">
            {canonicalGaps.map((g, idx) => renderGapButton(g, idx, false))}
          </div>
        )}
      </div>

      {/* Word Bank */}
      <div className="flex flex-wrap gap-2 justify-center pt-1">
        {shuffledBank
          .filter((b) => !used.has(b.id))
          .map((b) => {
            const isHinted = hintedCandidateIds.has(b.id);
            return (
              <button
                key={b.id}
                disabled={locked || !activeGap}
                onClick={() => place(b.id)}
                className={`min-h-[44px] py-2.5 px-3.5 rounded-2xl border-2 shadow-sm active:scale-95 transition-all ${
                  isHinted
                    ? "bg-amber-50 dark:bg-amber-950/50 border-amber-500 ring-2 ring-amber-300 dark:ring-amber-700"
                    : "bg-white dark:bg-[#1e2738] border-slate-200 dark:border-slate-700 hover:border-amber-400"
                }`}
              >
                {label(b, rangeLabels, arStyle)}
              </button>
            );
          })}
      </div>
    </div>
  );
}
