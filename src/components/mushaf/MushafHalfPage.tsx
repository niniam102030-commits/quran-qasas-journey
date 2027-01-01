// src/components/mushaf/MushafHalfPage.tsx
import { useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from "react";
import { Eye, EyeOff, BookOpen, Sparkles, ChevronRight, Maximize2, Minimize2, Footprints, Flame, AlertCircle, VolumeX, Mic, Play, Pause, X, Loader2, Palette, SlidersHorizontal, Download, Trash2, Check, Type, Columns2, FileText } from "lucide-react";
import { ldb, verseKey, type LexiconRow, type StoredCard } from "../../db/learningDb";
import { formatSurahCardKey } from "../../config/surahConfig";
import { formatQuranDisplay } from "../../utils/quranDisplay";
import { newCard, review } from "../../learning/cardScheduler";
import { skillLevel } from "../../learning/mastery";
import { planMutedSession } from "../../learning/mutedAudio";
import {
  buildMushafPageLayout,
  computeFittedMushafFontSize,
  computeLineNaturalWidth,
  getJuzNameAr,
  toArabicIndicDigits,
  type MushafLine,
  type MushafVerse,
  type MushafWord,
} from "../../learning/mushafLayout";
import { TAJWEED_RULES, getWordTajweedStyle, type SurahTajweedData, type TajweedRuleId } from "../../learning/tajweed";
import { getMeta, setMeta } from "../../services/metaStore";
import { scheduleAutoBackup } from "../../services/autoBackupService";
import {
  MUSHAF_FONTS,
  deleteMushafFont,
  downloadMushafFont,
  ensureMushafFontLoaded,
  getDownloadedMushafFontIds,
  getMushafFontCssStack,
  getMushafFontDef,
  type MushafFontId,
} from "../../services/mushafFontService";
import { usePreferencesStore, type MushafTheme } from "../../store/usePreferencesStore";
import { useContinuousPlay } from "../../hooks/useContinuousPlay";
import {
  findActiveWordAtMs,
  loadQulAudioTimings,
  loadQulMorphology,
  loadTajweedData,
  type QulMorphologyEntry,
  type WordAudioSegment,
} from "../../services/qulReferenceService";
import VerseAudioPlayer from "../audio/VerseAudioPlayer";
import SelfReciteRecorder from "../audio/SelfReciteRecorder";
import MutedAudioQuiz from "../audio/MutedAudioQuiz";
import TasmiModal from "./TasmiModal";

interface UnitMetaInfo {
  page?: number;
  half?: "a" | "b";
  lines?: { from: number; to: number };
}

interface Props {
  unitId: string;
  onClose?: () => void;
  onStartPractice?: () => void;
  onOpenTajweedLessons?: () => void;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
function toFarsiNum(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);
}

function AyahEndMedallion({ n, dimmed = false }: { n: number; dimmed?: boolean }) {
  const digits = toArabicIndicDigits(n);
  const textFontSize = digits.length >= 3 ? 11.5 : digits.length === 2 ? 13 : 14.5;
  return (
    <span
      title={`آیه ${toFarsiNum(n)}`}
      aria-label={`پایان آیه ${toFarsiNum(n)}`}
      className={`inline-flex items-center justify-center align-middle select-none shrink-0 ${
        dimmed ? "opacity-40" : "opacity-90"
      }`}
      style={{ width: "1.32em", height: "1.32em", lineHeight: 1 }}
    >
      <svg viewBox="0 0 36 36" className="w-full h-full overflow-visible" aria-hidden="true">
        <path
          d="M18 1.5 L21.4 5.4 L26.5 4.4 L27.6 9.5 L32.2 12 L30.3 16.9 L33.5 21 L29.5 24.4 L30.2 29.6 L25.1 30.4 L22.5 34.8 L18 32.6 L13.5 34.8 L10.9 30.4 L5.8 29.6 L6.5 24.4 L2.5 21 L5.7 16.9 L3.8 12 L8.4 9.5 L9.5 4.4 L14.6 5.4 Z"
          fill="currentColor"
          fillOpacity="0.08"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeOpacity="0.72"
          strokeLinejoin="round"
        />
        <circle
          cx="18"
          cy="18"
          r="11.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          strokeOpacity="0.45"
        />
        <text
          x="18"
          y="19"
          textAnchor="middle"
          dominantBaseline="central"
          fill="currentColor"
          fontSize={textFontSize}
          fontWeight="700"
          style={{ fontFamily: "'Vazirmatn', sans-serif", fontFeatureSettings: "normal" }}
        >
          {digits}
        </text>
      </svg>
    </span>
  );
}

const MUSHAF_PAPER_OPTIONS: readonly {
  id: MushafTheme;
  labelFa: string;
  swatchBg: string;
  swatchBorder: string;
}[] = [
  { id: "default", labelFa: "شاموا (حفظ)", swatchBg: "#FBF5E6", swatchBorder: "#C9B486" },
  { id: "green", labelFa: "سبز سنتی", swatchBg: "#F2F7F2", swatchBorder: "#7DA88B" },
  { id: "gold", labelFa: "طلایی", swatchBg: "#FAF0D7", swatchBorder: "#C89D3C" },
  { id: "night", labelFa: "شب", swatchBg: "#14181F", swatchBorder: "#3A4559" },
];

export default function MushafHalfPage({ unitId, onClose, onStartPractice, onOpenTajweedLessons }: Props) {
  const [verses, setVerses] = useState<MushafVerse[]>([]);
  const [pageVerses, setPageVerses] = useState<MushafVerse[]>([]);
  const [unitMeta, setUnitMeta] = useState<UnitMetaInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"reading" | "partial" | "hidden" | "step">("reading");
  const [revealedWords, setRevealedWords] = useState<Set<string>>(new Set());
  const [stepCursor, setStepCursor] = useState<number>(0);
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  const [activeAudioVerse, setActiveAudioVerse] = useState<number | null>(null);
  const [activeAudioWord, setActiveAudioWord] = useState<{ verse: number; wordIndex: number } | null>(null);
  const [audioTimings, setAudioTimings] = useState<Record<string, WordAudioSegment[]>>({});
  const [qulMorphMap, setQulMorphMap] = useState<Record<string, QulMorphologyEntry>>({});
  const [tajweedData, setTajweedData] = useState<SurahTajweedData | null>(null);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);
  const [cardsMap, setCardsMap] = useState<Map<string, StoredCard>>(new Map());
  const [lexiconMap, setLexiconMap] = useState<Map<string, LexiconRow>>(new Map());
  const [pinnedMistakes, setPinnedMistakes] = useState<Set<string>>(new Set());
  const [pinNotice, setPinNotice] = useState<string | null>(null);
  const [showMutedQuiz, setShowMutedQuiz] = useState<boolean>(false);
  const [showTasmi, setShowTasmi] = useState<boolean>(false);
  const [showTools, setShowTools] = useState<boolean>(false);
  const [surahNameFa, setSurahNameFa] = useState<string>("سوره قصص");
  const [surahNameAr, setSurahNameAr] = useState<string>("سُورَةُ القَصَصِ");
  const activeSurah = usePreferencesStore((s) => s.activeSurah);
  const fontSize = usePreferencesStore((s) => s.arabicFontSize);
  const mushafTheme = usePreferencesStore((s) => s.mushafTheme);
  const setMushafTheme = usePreferencesStore((s) => s.setMushafTheme);
  const mushafFont = usePreferencesStore((s) => s.mushafFont);
  const setMushafFont = usePreferencesStore((s) => s.setMushafFont);
  const mushafViewMode = usePreferencesStore((s) => s.mushafViewMode);
  const setMushafViewMode = usePreferencesStore((s) => s.setMushafViewMode);
  const autoFollowMushaf = usePreferencesStore((s) => s.autoFollowMushaf);
  const toggleAutoFollowMushaf = usePreferencesStore((s) => s.toggleAutoFollowMushaf);
  const tajweedColorsEnabled = usePreferencesStore((s) => s.tajweedColorsEnabled);
  const toggleTajweedColorsEnabled = usePreferencesStore((s) => s.toggleTajweedColorsEnabled);
  const verseSpanRefs = useRef<Map<number, HTMLElement>>(new Map());
  const linesContainerRef = useRef<HTMLDivElement | null>(null);
  const pinNoticeTimerRef = useRef<number | null>(null);
  const lastWidthRef = useRef<number>(0);
  const [fittedFontSize, setFittedFontSize] = useState<number>(fontSize);
  const [downloadedFonts, setDownloadedFonts] = useState<Set<MushafFontId>>(() => new Set(["kfgqpc-hafs"]));
  const [downloadingFont, setDownloadingFont] = useState<MushafFontId | null>(null);
  const [fontLoadedReady, setFontLoadedReady] = useState<boolean>(true);
  const [fontReadyVersion, setFontReadyVersion] = useState<number>(0);
  const [fontNotice, setFontNotice] = useState<string | null>(null);

  const allWordIds = useMemo(() => verses.flatMap((v) => v.words.map((w) => w.id)), [verses]);
  const verseNumsList = useMemo(() => verses.map((v) => v.n), [verses]);
  const continuous = useContinuousPlay({
    verses: verseNumsList,
    surahNumber: activeSurah,
    audioTimings,
    autoFollow: autoFollowMushaf,
    onScrollToVerse: (verseNum) => {
      const el = verseSpanRefs.current.get(verseNum);
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    },
  });
  const effectiveActiveVerse = continuous.status !== "idle" ? continuous.activeVerse : activeAudioVerse;
  const effectiveActiveWord = continuous.status !== "idle" ? continuous.activeWord : activeAudioWord;
  const mutedWordsInput = useMemo(
    () => verses.map((v) => ({ n: v.n, words: v.words.map((w) => w.ar) })),
    [verses],
  );
  const hasMutedTiming = useMemo(
    () => planMutedSession(mutedWordsInput, audioTimings, { count: 1 }).length > 0,
    [mutedWordsInput, audioTimings],
  );

  const handleSavePrecisionLog = useCallback(async (entry: { at: number; verse: number; accuracy: number }) => {
    try {
      const prev = await getMeta<{ at: number; verse: number; accuracy: number }[]>("precisionLog", []);
      await setMeta("precisionLog", [...prev, entry].slice(-100));
    } catch {
      // ignore
    }
  }, []);

  const loadStudyOverlay = useCallback(async () => {
    try {
      const [allCards, unitLex, allConfusions] = await Promise.all([
        ldb.cards.toArray(),
        ldb.lexicon.where("unitId").equals(unitId).toArray(),
        ldb.confusions.toArray(),
      ]);
      setCardsMap(new Map(allCards.map((c) => [c.key, c])));
      setLexiconMap(new Map(unitLex.map((l) => [l.wordId, l])));
      setPinnedMistakes(
        new Set(
          allConfusions
            .filter((c) => c.target.startsWith("w:"))
            .map((c) => {
              const parts = c.target.split(":");
              return parts.length >= 3 ? parts.slice(2).join(":") : parts[1] ?? "";
            })
            .filter(Boolean),
        ),
      );
    } catch {
      // ignore overlay load error
    }
  }, [unitId]);

  useEffect(() => {
    void loadStudyOverlay();
  }, [loadStudyOverlay]);

  useEffect(() => {
    let active = true;
    Promise.all([
      loadQulAudioTimings("qasas", activeSurah),
      loadQulMorphology("qasas", activeSurah),
      loadTajweedData("qasas", activeSurah),
    ]).then(([timings, morph, tajweed]) => {
      if (!active) return;
      setAudioTimings(timings);
      setQulMorphMap(morph);
      setTajweedData(tajweed);
    });
    return () => {
      active = false;
    };
  }, [activeSurah]);

  const tajweedByVerseWord = useMemo(() => {
    const map = new Map<string, TajweedRuleId[]>();
    if (!tajweedData?.verses) return map;
    for (const [vKey, list] of Object.entries(tajweedData.verses)) {
      for (const entry of list) {
        map.set(`${vKey}:${entry.w}`, entry.rules);
      }
    }
    return map;
  }, [tajweedData]);

  const handlePlaybackProgress = useCallback(
    (verse: number, currentTimeMs: number) => {
      const segs = audioTimings[String(verse)];
      const wordIdx = findActiveWordAtMs(segs, currentTimeMs);
      setActiveAudioWord((prev) => {
        if (wordIdx === null) return prev === null ? null : null;
        if (prev && prev.verse === verse && prev.wordIndex === wordIdx) return prev;
        return { verse, wordIndex: wordIdx };
      });
    },
    [audioTimings],
  );

  const handleActiveVerseChange = useCallback((verse: number | null) => {
    setActiveAudioVerse(verse);
    if (verse === null) setActiveAudioWord(null);
  }, []);

  const handleWordsRecitedCorrectly = useCallback((wordIds: string[]) => {
    setRevealedWords((prev) => {
      const next = new Set(prev);
      for (const id of wordIds) next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (pinNoticeTimerRef.current !== null) {
        window.clearTimeout(pinNoticeTimerRef.current);
      }
    };
  }, []);

  const handlePinRecitationMistake = async (wordId: string, verseNum: number) => {
    try {
      const now = new Date();
      const wKey = formatSurahCardKey("w", wordId, activeSurah);
      const vrKey = formatSurahCardKey("vr", verseNum, activeSurah);
      const [wCard, vrCard] = await Promise.all([ldb.cards.get(wKey), ldb.cards.get(vrKey)]);
      await ldb.transaction("rw", [ldb.cards, ldb.confusions], async () => {
        await ldb.cards.bulkPut([
          review(wCard ?? newCard(wKey, now), "again", now),
          review(vrCard ?? newCard(vrKey, now), "again", now),
        ]);
        await ldb.confusions.add({
          qid: `mushaf_pin:${wordId}`,
          target: wKey,
          chosenTag: "neighbor_word",
          at: now.getTime(),
        });
      });
      scheduleAutoBackup();
      setPinnedMistakes((prev) => new Set(prev).add(wordId));
      await loadStudyOverlay();
      setPinNotice("نقطه خطای تلاوت ثبت شد و به صف مرور هوشمند اضافه گردید.");
      if (pinNoticeTimerRef.current !== null) window.clearTimeout(pinNoticeTimerRef.current);
      pinNoticeTimerRef.current = window.setTimeout(() => setPinNotice(null), 3000);
    } catch {
      setPinNotice("خطا در ثبت نقطه خطا.");
    }
  };

  const getWordHeatClass = (wordId: string): string => {
    if (!showHeatmap) return "";
    const card = cardsMap.get(formatSurahCardKey("w", wordId, activeSurah));
    if (pinnedMistakes.has(wordId) || (card && card.state > 0 && (card.lapses > 0 || card.stability < 2))) {
      return "underline decoration-rose-500 decoration-2 underline-offset-8";
    }
    if (card && skillLevel(card) >= 3) {
      return "underline decoration-emerald-500/70 decoration-2 underline-offset-8";
    }
    if (card && card.state > 0) {
      return "underline decoration-amber-400/80 decoration-2 underline-offset-8";
    }
    return "";
  };

  useEffect(() => {
    let active = true;
    void getDownloadedMushafFontIds().then((ids) => {
      if (active) setDownloadedFonts(ids);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const def = getMushafFontDef(mushafFont);
    if (!def.bundled) setFontLoadedReady(false);
    void ensureMushafFontLoaded(mushafFont).then((ok) => {
      if (!active) return;
      setFontLoadedReady(ok);
      setFontReadyVersion((v) => v + 1);
    });
    return () => {
      active = false;
    };
  }, [mushafFont]);

  const handleSelectFont = async (id: MushafFontId) => {
    if (downloadedFonts.has(id)) {
      setMushafFont(id);
      return;
    }
    setDownloadingFont(id);
    setFontNotice(null);
    try {
      await downloadMushafFont(id);
      const ids = await getDownloadedMushafFontIds();
      setDownloadedFonts(ids);
      setMushafFont(id);
      setFontLoadedReady(true);
      setFontReadyVersion((v) => v + 1);
    } catch (err) {
      setFontNotice(err instanceof Error ? err.message : "خطا در دانلود فونت");
    } finally {
      setDownloadingFont(null);
    }
  };

  const handleDeleteFont = async (id: MushafFontId) => {
    await deleteMushafFont(id);
    const ids = await getDownloadedMushafFontIds();
    setDownloadedFonts(ids);
    if (mushafFont === id) setMushafFont("kfgqpc-hafs");
  };

  useEffect(() => {
    async function loadVerses() {
      setLoading(true);
      try {
        type PlanUnit = {
          id: string;
          page?: number;
          half?: "a" | "b";
          lines?: { from: number; to: number };
          verses?: string[];
          verseFrom?: number;
          verseTo?: number;
        };
        let unit: PlanUnit | undefined;
        if (activeSurah === 28) {
          setSurahNameFa("سوره قصص");
          setSurahNameAr("سُورَةُ القَصَصِ");
          const base = import.meta.env.BASE_URL || "/";
          const planRes = await fetch(`${base}content/base/units-plan.json`);
          const plan = await planRes.json();
          unit = plan.find((u: { id: string }) => u.id === unitId);
        } else {
          const packMeta = await getMeta<{
            nameFa?: string;
            nameAr?: string;
            units?: PlanUnit[];
          } | null>(`surahPackMeta:${activeSurah}`, null);
          if (packMeta?.nameFa) setSurahNameFa(packMeta.nameFa);
          setSurahNameAr(packMeta?.nameAr ? `سُورَةُ ${packMeta.nameAr}` : packMeta?.nameFa || `سوره ${toFarsiNum(activeSurah)}`);
          unit = packMeta?.units?.find((u) => u.id === unitId);
        }
        if (unit) {
          setUnitMeta({ page: unit.page, half: unit.half, lines: unit.lines });
          const verseNums: number[] = unit.verses?.length
            ? unit.verses
                .map((v: string) => {
                  const m = /(\d+)$/.exec(v);
                  return m ? Number(m[1]) : Number(v.slice(4));
                })
                .filter((n) => Number.isFinite(n) && n > 0)
            : unit.verseFrom && unit.verseTo
            ? Array.from({ length: unit.verseTo - unit.verseFrom + 1 }, (_, i) => unit!.verseFrom! + i)
            : [];
          const rawRows = await ldb.baseVerses.bulkGet(verseNums.map((n) => verseKey(activeSurah, n)));
          const baseRows = rawRows.filter((r): r is NonNullable<typeof r> => !!r);
          baseRows.sort((a, b) => a.n - b.n);
          const typedUnitVerses = baseRows as unknown as MushafVerse[];
          setVerses(typedUnitVerses);

          const targetPage =
            typeof unit.page === "number"
              ? unit.page
              : typeof typedUnitVerses[0]?.page === "number"
              ? typedUnitVerses[0].page
              : undefined;
          if (typeof targetPage === "number") {
            const sameSurahVerses = await ldb.baseVerses.where("surah").equals(activeSurah).toArray();
            const onPage = (sameSurahVerses as unknown as MushafVerse[])
              .filter(
                (v) =>
                  v.page === targetPage ||
                  v.endPage === targetPage ||
                  v.words?.some((w) => w.page === targetPage),
              )
              .sort((a, b) => a.n - b.n);
            setPageVerses(onPage.length ? onPage : typedUnitVerses);
          } else {
            setPageVerses(typedUnitVerses);
          }
        }
      } catch (e) {
        console.error("Failed to load unit verses for mushaf page:", e);
      } finally {
        setLoading(false);
      }
    }
    loadVerses();
  }, [unitId, activeSurah]);

  const activeVerseNumsSet = useMemo(() => new Set(verses.map((v) => v.n)), [verses]);

  const isFullPageEffective = mushafViewMode === "full" && pageVerses.length > 0;
  const renderedLayout = useMemo(() => {
    const sourceVerses = isFullPageEffective ? pageVerses : verses;
    return buildMushafPageLayout({
      verses: sourceVerses,
      activeVerseNums: activeVerseNumsSet,
      fullPageVerses: pageVerses,
      targetPage: unitMeta?.page ?? null,
      half: unitMeta?.half ?? null,
      isFullPage: isFullPageEffective,
      isSurahStart: sourceVerses.some((v) => v.n === 1),
    });
  }, [isFullPageEffective, pageVerses, verses, activeVerseNumsSet, unitMeta]);

  const activeFontDef = useMemo(
    () => (fontLoadedReady ? getMushafFontDef(mushafFont) : getMushafFontDef("kfgqpc-hafs")),
    [fontLoadedReady, mushafFont],
  );
  const activeFontStack = useMemo(
    () => (fontLoadedReady ? getMushafFontCssStack(mushafFont) : getMushafFontCssStack("kfgqpc-hafs")),
    [fontLoadedReady, mushafFont],
  );

  const fitLinesToContainer = useCallback(() => {
    const container = linesContainerRef.current;
    if (!container || !renderedLayout.hasLineMetadata) return;
    const clientW = container.clientWidth;
    if (clientW <= 0) return;
    lastWidthRef.current = clientW;

    const lineEls = container.querySelectorAll<HTMLElement>(".mushaf-line");
    if (lineEls.length === 0) return;

    const measureNaturalWidth = (el: HTMLElement, currentPx: number): number => {
      const widths: number[] = [];
      for (let i = 0; i < el.children.length; i++) {
        const child = el.children[i] as HTMLElement;
        widths.push(child.getBoundingClientRect().width);
      }
      // حداقل فاصلهٔ طبیعی بین کلمات عربی + حاشیه ایمنی دو طرف برای اعراب و کشیدگی حروف پایانی
      const minGapPx = Math.max(2.5, currentPx * 0.2);
      const inlineSafetyPx = 12;
      return computeLineNaturalWidth(widths, minGapPx, inlineSafetyPx);
    };

    lineEls.forEach((el) => {
      el.style.fontSize = "";
    });
    container.style.fontSize = `${fontSize}px`;

    let maxNaturalW = 0;
    lineEls.forEach((el) => {
      const nw = measureNaturalWidth(el, fontSize);
      if (nw > maxNaturalW) maxNaturalW = nw;
    });

    let target = computeFittedMushafFontSize(fontSize, clientW, maxNaturalW, 10);
    container.style.fontSize = `${target}px`;

    for (let pass = 0; pass < 4; pass++) {
      let maxAfter = 0;
      lineEls.forEach((el) => {
        const nw = measureNaturalWidth(el, target);
        if (nw > maxAfter) maxAfter = nw;
      });
      if (maxAfter <= clientW + 0.5 || target <= 10) break;
      const next = computeFittedMushafFontSize(target, clientW, maxAfter, 10);
      target = next < target ? next : Math.max(10, target - 0.5);
      container.style.fontSize = `${target}px`;
    }

    // فال‌بک اضطراری فقط اگر روی صفحه‌های خیلی باریک حتی در حداقل فونت ۱۰px یک سطر هنوز لبریز بود
    lineEls.forEach((el) => {
      const nw = measureNaturalWidth(el, target);
      if (nw > clientW + 0.5) {
        const lineTarget = Math.max(8, Math.floor((clientW / nw) * target * 0.96 * 10) / 10);
        el.style.fontSize = `${lineTarget}px`;
      }
    });

    setFittedFontSize((prev) => (prev === target ? prev : target));
  }, [fontSize, renderedLayout.hasLineMetadata]);

  useLayoutEffect(() => {
    fitLinesToContainer();
  }, [fitLinesToContainer, renderedLayout, mushafFont, fontLoadedReady, fontReadyVersion, mushafViewMode, focusMode]);

  useEffect(() => {
    const container = linesContainerRef.current;
    if (!container || !renderedLayout.hasLineMetadata || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? container.clientWidth;
      if (w > 0 && Math.abs(w - lastWidthRef.current) > 1) {
        fitLinesToContainer();
      }
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [fitLinesToContainer, renderedLayout.hasLineMetadata]);

  useEffect(() => {
    const fontSet = typeof document !== "undefined" ? document.fonts : undefined;
    if (!fontSet) return;
    let cancelled = false;
    const onFontsDone = () => {
      if (!cancelled) fitLinesToContainer();
    };
    void fontSet.ready?.then(onFontsDone);
    fontSet.addEventListener?.("loadingdone", onFontsDone);
    return () => {
      cancelled = true;
      fontSet.removeEventListener?.("loadingdone", onFontsDone);
    };
  }, [fitLinesToContainer, mushafFont, fontLoadedReady, fontReadyVersion]);

  const toggleRevealWord = (wordId: string) => {
    setRevealedWords((prev) => {
      const next = new Set(prev);
      if (next.has(wordId)) next.delete(wordId);
      else next.add(wordId);
      return next;
    });
  };

  const handleChangeMode = (nextMode: "reading" | "partial" | "hidden" | "step") => {
    setMode(nextMode);
    setRevealedWords(new Set());
    setStepCursor(0);
  };

  const revealAllWords = () => {
    setRevealedWords(new Set(allWordIds));
    setStepCursor(allWordIds.length);
  };

  const hideAllWords = () => {
    setRevealedWords(new Set());
    setStepCursor(0);
  };

  const revealNextStepWord = () => {
    if (stepCursor >= allWordIds.length) return;
    const nextId = allWordIds[stepCursor];
    setRevealedWords((prev) => new Set(prev).add(nextId));
    setStepCursor((c) => c + 1);
  };

  const isWordHidden = (word: MushafWord): boolean => {
    if (mode === "reading") return false;
    if (revealedWords.has(word.id)) return false;
    if (mode === "step") return true;
    if (mode === "hidden") {
      // In hidden mode, hide every 2nd and 3rd word
      return word.i % 2 === 0 || word.i % 3 === 0;
    }
    if (mode === "partial") {
      // In partial mode, show only first 2 words of the verse, hide the rest
      return word.i > 2;
    }
    return false;
  };

  const rootThemeClass =
    mushafTheme === "green"
      ? "bg-[#e9f2ea] text-[#14221a]"
      : mushafTheme === "gold"
      ? "bg-gradient-to-b from-amber-50 via-[#f8edd1] to-amber-100/80 text-slate-900"
      : mushafTheme === "night"
      ? "bg-[#0e1218] text-[#eae0c8]"
      : "bg-[#f6efe0] dark:bg-[#151c28] text-slate-900 dark:text-slate-100";

  const paperThemeClass =
    mushafTheme === "green"
      ? "mushaf-paper-green"
      : mushafTheme === "gold"
      ? "mushaf-paper-gold"
      : mushafTheme === "night"
      ? "mushaf-paper-night"
      : "mushaf-paper-default";

  return (
    <div dir="rtl" className={`flex flex-col min-h-screen max-w-full overflow-x-clip ${rootThemeClass} select-none overflow-y-auto ${focusMode ? "fixed inset-0 z-50" : ""}`}>
      {/* هدر مینیمال مصحف (در حالت تمرکز مخفی می‌شود) */}
      {!focusMode && (
        <header className="app-header flex items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-transform flex items-center justify-center"
                title="بازگشت"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
            <div className="min-w-0">
              <h1 className="text-sm font-black text-slate-800 dark:text-slate-100 truncate">
                {isFullPageEffective ? "صفحهٔ کامل قرآن (۱۵ سطری)" : "متن قرآن (نیم‌صفحه)"}
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {surahNameFa} (آیات {verses[0] ? toFarsiNum(verses[0].n) : "..."} تا {verses.length ? toFarsiNum(verses[verses.length - 1].n) : "..."})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!loading && verseNumsList.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (continuous.status === "idle") {
                    continuous.start(0);
                  } else {
                    void continuous.togglePause();
                  }
                }}
                title={continuous.status === "idle" ? "پخش پیوستهٔ واحد" : "توقف/ادامه پخش پیوسته"}
                className={`min-h-[44px] py-1.5 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
                  continuous.status !== "idle"
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "bg-brand-primary text-white shadow-sm hover:brightness-105"
                }`}
              >
                {continuous.status === "loading" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : continuous.status === "playing" ? (
                  <Pause className="w-3.5 h-3.5 fill-white" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-white" />
                )}
                <span className="hidden sm:inline">پخش پیوسته</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowTools((t) => !t)}
              title="ابزارها و تنظیمات صفحهٔ قرآن"
              aria-expanded={showTools}
              className={`min-h-[44px] min-w-[44px] p-2 rounded-xl transition-colors ${
                showTools
                  ? "bg-brand-primary/15 text-brand-primaryDark dark:text-brand-primary"
                  : "bg-black/[0.04] dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-black/10"
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setFocusMode(true)}
              title="حالت تمرکز تمام‌صفحه"
              className="min-h-[44px] min-w-[44px] p-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-black/10 transition-colors"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </header>
      )}

      {focusMode && (
        <button
          type="button"
          onClick={() => setFocusMode(false)}
          title="خروج از حالت تمرکز"
          className="min-h-[44px] fixed top-3 left-3 z-50 px-3 py-1.5 rounded-xl bg-black/65 text-white text-xs font-bold backdrop-blur flex items-center gap-1.5 shadow-lg hover:bg-black/80 transition-colors"
        >
          <Minimize2 className="w-3.5 h-3.5" />
          <span>خروج از تمرکز</span>
        </button>
      )}

      {/* Main Quran Mushaf Content */}
      <main className={`flex-1 max-w-2xl w-full min-w-0 overflow-x-clip mx-auto ${focusMode ? "px-2 py-3 sm:p-5 pb-16" : "px-2.5 py-3.5 sm:p-6 pb-28"} space-y-3.5`}>
        {/* نوار انتخاب حالت خواندن + سوییچ نیم‌صفحه / صفحهٔ کامل (در حالت تمرکز مخفی) */}
        {!focusMode && (
          <div className="space-y-2.5">
            <div className="segmented-track">
              {(
                [
                  { id: "reading", label: "روخوانی" },
                  { id: "partial", label: "شروع آیه" },
                  { id: "hidden", label: "حفظ" },
                  { id: "step", label: "کلمه‌به‌کلمه" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleChangeMode(tab.id)}
                  className={`min-h-[44px] segmented-pill ${
                    mode === tab.id
                      ? "bg-termeh-card dark:bg-lapis-card text-brand-primaryDark dark:text-brand-primary shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {pageVerses.length > 0 && (
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/[0.045] dark:bg-white/[0.06] border border-termeh-border/50 dark:border-lapis-border/50">
                  <button
                    type="button"
                    onClick={() => setMushafViewMode("half")}
                    className={`min-h-[44px] px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all ${
                      mushafViewMode === "half"
                        ? "bg-termeh-card dark:bg-lapis-card text-brand-primaryDark dark:text-brand-primary shadow-sm"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                    <span>نیم‌صفحه</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMushafViewMode("full")}
                    className={`min-h-[44px] px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all ${
                      mushafViewMode === "full"
                        ? "bg-termeh-card dark:bg-lapis-card text-brand-primaryDark dark:text-brand-primary shadow-sm"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>صفحهٔ کامل (۱۵ سطر)</span>
                  </button>
                </div>

                {renderedLayout.pageNumber && (
                  <span className="text-[11px] font-bold opacity-70">
                    صفحهٔ {toFarsiNum(renderedLayout.pageNumber)}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* پنل جمع‌شوندهٔ ابزارهای مصحف */}
        {!focusMode && showTools && (
          <div className="app-card p-3.5 space-y-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleTajweedColorsEnabled}
                className={`min-h-[44px] py-1.5 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors ${
                  tajweedColorsEnabled
                    ? "bg-brand-primary/12 border-brand-primary/50 text-brand-primaryDark dark:text-brand-primary"
                    : "bg-termeh-bg/60 dark:bg-lapis-bg/60 border-termeh-border dark:border-lapis-border text-slate-600 dark:text-slate-300"
                }`}
              >
                <Palette className="w-3.5 h-3.5" />
                <span>رنگ‌های تجوید</span>
              </button>

              <button
                type="button"
                onClick={() => setShowHeatmap((h) => !h)}
                className={`min-h-[44px] py-1.5 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors ${
                  showHeatmap
                    ? "bg-amber-100/80 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300"
                    : "bg-termeh-bg/60 dark:bg-lapis-bg/60 border-termeh-border dark:border-lapis-border text-slate-600 dark:text-slate-300"
                }`}
              >
                <Flame className="w-3.5 h-3.5" />
                <span>نقشه تسلط</span>
              </button>

              <button
                type="button"
                onClick={() => setShowTasmi(true)}
                className="min-h-[44px] py-1.5 px-3 rounded-xl bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300 text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <Mic className="w-3.5 h-3.5" />
                <span>ازبرخوانی نیم‌صفحه</span>
              </button>

              <button
                type="button"
                disabled={!hasMutedTiming}
                onClick={() => setShowMutedQuiz(true)}
                title={
                  hasMutedTiming
                    ? "پخش تلاوت با سکوت روی کلمهٔ هدف"
                    : "دادهٔ زمان‌بندی این نیم‌صفحه موجود نیست"
                }
                className="min-h-[44px] py-1.5 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <VolumeX className="w-3.5 h-3.5" />
                <span>جای‌خالی صوتی</span>
              </button>
            </div>

            {/* رنگ کاغذ مصحف */}
            <div className="pt-2.5 border-t border-termeh-border/60 dark:border-lapis-border/60 space-y-2">
              <div className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                رنگ صفحهٔ قرآن
              </div>
              <div className="grid grid-cols-4 gap-2">
                {MUSHAF_PAPER_OPTIONS.map((opt) => {
                  const active = mushafTheme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMushafTheme(opt.id)}
                      className={`min-h-[44px] min-w-[44px] p-2 rounded-xl border text-center transition-all flex flex-col items-center gap-1.5 ${
                        active
                          ? "border-brand-primary bg-brand-primary/10"
                          : "border-termeh-border/70 dark:border-lapis-border/70 bg-termeh-bg/40 dark:bg-lapis-bg/40"
                      }`}
                    >
                      <span
                        className="w-5 h-5 rounded-full border-2"
                        style={{ backgroundColor: opt.swatchBg, borderColor: opt.swatchBorder }}
                      />
                      <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200">
                        {opt.labelFa}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* انتخاب خط و مصحف */}
            <div className="pt-2.5 border-t border-termeh-border/60 dark:border-lapis-border/60 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-black text-slate-600 dark:text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Type className="w-3.5 h-3.5" />
                  انتخاب خط قرآن
                </span>
                {fontNotice && (
                  <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                    {fontNotice}
                  </span>
                )}
              </div>
              <div className="space-y-1.5">
                {MUSHAF_FONTS.map((f) => {
                  const isSelected = mushafFont === f.id;
                  const isCached = downloadedFonts.has(f.id);
                  const isBusy = downloadingFont === f.id;
                  return (
                    <div
                      key={f.id}
                      className={`flex items-center justify-between gap-2 p-2 rounded-xl border text-xs ${
                        isSelected
                          ? "border-brand-primary bg-brand-primary/10"
                          : "border-termeh-border/60 dark:border-lapis-border/60 bg-termeh-bg/40 dark:bg-lapis-bg/40"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectFont(f.id)}
                        disabled={isBusy}
                        className="min-h-[44px] flex-1 text-right min-w-0"
                      >
                        <div className="font-bold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                          {isSelected && <Check className="w-3.5 h-3.5 text-brand-primary shrink-0" />}
                          <span className="truncate">{f.nameFa}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {f.subtitleFa}
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isCached ? (
                          <>
                            <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                              آفلاین
                            </span>
                            {!f.bundled && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteFont(f.id)}
                                title="حذف فونت دانلودشده"
                                className="min-h-[44px] min-w-[44px] p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleSelectFont(f.id)}
                            disabled={isBusy}
                            className="min-h-[44px] px-2.5 py-1 rounded-lg bg-brand-primary text-white text-[10px] font-bold flex items-center gap-1 hover:brightness-105 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>دانلود ({toFarsiNum(f.sizeKb)} کیلوبایت)</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {!loading && verseNumsList.length > 0 && (
              <SelfReciteRecorder
                verses={verses}
                onWordsRecitedCorrectly={handleWordsRecitedCorrectly}
                onFinalPrecision={(entry) => void handleSavePrecisionLog(entry)}
              />
            )}
          </div>
        )}

        {!focusMode && !loading && verseNumsList.length > 0 && (
          <VerseAudioPlayer
            verses={verseNumsList}
            onActiveVerseChange={handleActiveVerseChange}
            onPlaybackProgress={handlePlaybackProgress}
          />
        )}

        {!loading && mode !== "reading" && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={revealAllWords}
                className="min-h-[44px] py-1.5 px-3 rounded-xl text-xs font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 hover:bg-amber-200 transition-colors flex items-center gap-1.5"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>نمایش همه</span>
              </button>
              <button
                type="button"
                onClick={hideAllWords}
                className="min-h-[44px] py-1.5 px-3 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 transition-colors flex items-center gap-1.5"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>پنهان همه</span>
              </button>
            </div>

            {mode === "step" && (
              <button
                type="button"
                onClick={revealNextStepWord}
                disabled={stepCursor >= allWordIds.length}
                className="min-h-[44px] py-1.5 px-4 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white shadow-sm active:scale-95 transition-all flex items-center gap-1.5"
              >
                <Footprints className="w-3.5 h-3.5" />
                <span>
                  کلمه بعدی ({toFarsiNum(stepCursor)} / {toFarsiNum(allWordIds.length)})
                </span>
              </button>
            )}
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-slate-400">
            <BookOpen className="w-8 h-8 animate-pulse text-amber-500" />
            <span className="text-sm">در حال بارگذاری متن قرآن...</span>
          </div>
        ) : (
          <div className={`rounded-3xl p-2.5 sm:p-5 max-w-full overflow-x-clip transition-colors space-y-2 ${paperThemeClass}`}>
            {/* سربرگ حاشیهٔ بالای صفحه مطابق مصحف مدینه: در صفحهٔ راست، جزء در راست و سوره در چپ؛ در صفحهٔ چپ برعکس */}
            <div className="flex items-center justify-between px-2 pt-0.5 text-[11px] sm:text-xs font-extrabold opacity-80">
              {renderedLayout.pageSide === "left" ? (
                <>
                  <span style={{ fontFamily: activeFontStack, fontFeatureSettings: "normal" }} className="text-sm sm:text-base font-normal">
                    {surahNameAr}
                  </span>
                  <span style={{ fontFamily: activeFontStack, fontFeatureSettings: "normal" }} className="text-sm sm:text-base font-normal">
                    {renderedLayout.juzNumber ? getJuzNameAr(renderedLayout.juzNumber) : "رسم‌الخط عثمانی"}
                  </span>
                </>
              ) : (
                <>
                  <span style={{ fontFamily: activeFontStack, fontFeatureSettings: "normal" }} className="text-sm sm:text-base font-normal">
                    {renderedLayout.juzNumber ? getJuzNameAr(renderedLayout.juzNumber) : "رسم‌الخط عثمانی"}
                  </span>
                  <span style={{ fontFamily: activeFontStack, fontFeatureSettings: "normal" }} className="text-sm sm:text-base font-normal">
                    {surahNameAr}
                  </span>
                </>
              )}
            </div>

            <div className="mushaf-inner-frame px-2.5 py-3 sm:px-5 sm:py-4 space-y-1.5 max-w-full overflow-x-clip min-w-0">
              {/* جایگاه نیمهٔ بالایی صفحهٔ ۳۸۵ (سطرهای ۱ تا ۷ پایان سوره نمل) با تناسب واقعی در نمای صفحهٔ کامل */}
              {isFullPageEffective && activeSurah === 28 && renderedLayout.pageNumber === 385 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.2)}px` }}
                >
                  <span className="font-bold">پایان سورهٔ نمل</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱ تا ۷ صفحهٔ ۳۸۵</span>
                </div>
              )}

              {/* جایگاه نیمهٔ بالایی صفحهٔ ۳۹۶ (سطرهای ۱ تا ۷ پایان سوره قصص) در نمای صفحهٔ کامل سوره عنکبوت */}
              {isFullPageEffective && activeSurah === 29 && renderedLayout.pageNumber === 396 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.2)}px` }}
                >
                  <span className="font-bold">پایان سورهٔ قصص</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱ تا ۷ صفحهٔ ۳۹۶</span>
                </div>
              )}

              {/* جایگاه نیمهٔ بالایی صفحهٔ ۴۰۴ (سطرهای ۱ تا ۹ پایان سوره عنکبوت) در نمای صفحهٔ کامل سوره روم */}
              {isFullPageEffective && activeSurah === 30 && renderedLayout.pageNumber === 404 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.6)}px` }}
                >
                  <span className="font-bold">پایان سورهٔ عنکبوت</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱ تا ۹ صفحهٔ ۴۰۴</span>
                </div>
              )}

              {/* جایگاه نیمهٔ بالایی صفحهٔ ۴۳۴ (سطرهای ۱ تا ۷ پایان سوره سبأ) در نمای صفحهٔ کامل سوره فاطر */}
              {isFullPageEffective && activeSurah === 35 && renderedLayout.pageNumber === 434 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.2)}px` }}
                >
                  <span className="font-bold">پایان سورهٔ سبأ</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱ تا ۷ صفحهٔ ۴۳۴</span>
                </div>
              )}

              {/* جایگاه نیمهٔ بالایی صفحهٔ ۴۴۰ (سطرهای ۱ تا ۳ پایان سوره فاطر) در نمای صفحهٔ کامل سوره یس */}
              {isFullPageEffective && activeSurah === 36 && renderedLayout.pageNumber === 440 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 2.4)}px` }}
                >
                  <span className="font-bold">پایان سورهٔ فاطر</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱ تا ۳ صفحهٔ ۴۴۰</span>
                </div>
              )}

              {/* جایگاه نیمهٔ بالایی صفحهٔ ۴۵۸ (سطرهای ۱ تا ۳ پایان سوره ص) در نمای صفحهٔ کامل سوره زمر */}
              {isFullPageEffective && activeSurah === 39 && renderedLayout.pageNumber === 458 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 2.4)}px` }}
                >
                  <span className="font-bold">پایان سورهٔ ص</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱ تا ۳ صفحهٔ ۴۵۸</span>
                </div>
              )}

              {/* جایگاه نیمهٔ بالایی صفحهٔ ۴۶۷ (سطرهای ۱ تا ۲ پایان سوره زمر) در نمای صفحهٔ کامل سوره غافر */}
              {isFullPageEffective && activeSurah === 40 && renderedLayout.pageNumber === 467 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 2.0)}px` }}
                >
                  <span className="font-bold">پایان سورهٔ زمر</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱ تا ۲ صفحهٔ ۴۶۷</span>
                </div>
              )}

              {/* جایگاه نیمهٔ بالایی صفحهٔ ۴۸۹ (سطرهای ۱ تا ۴ پایان سوره شوریٰ) در نمای صفحهٔ کامل سوره زخرف */}
              {isFullPageEffective && activeSurah === 43 && renderedLayout.pageNumber === 489 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 2.6)}px` }}
                >
                  <span className="font-bold">پایان سورهٔ شوریٰ</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱ تا ۴ صفحهٔ ۴۸۹</span>
                </div>
              )}

              {/* جایگاه نیمهٔ بالایی صفحهٔ ۵۰۲ (سطرهای ۱ تا ۶ پایان سوره جاثیه) در نمای صفحهٔ کامل سوره احقاف */}
              {isFullPageEffective && activeSurah === 46 && renderedLayout.pageNumber === 502 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.0)}px` }}
                >
                  <span className="font-bold">پایان سورهٔ جاثیه</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱ تا ۶ صفحهٔ ۵۰۲</span>
                </div>
              )}

              {/* کادر سرسوره (سطر ۸) و بسم‌الله (سطر ۹) در ابتدای سوره */}
              {renderedLayout.showSurahHeaderAboveLine !== null && (
                <div className="space-y-1 pb-1">
                  <div
                    className="mushaf-surah-banner py-1 px-4 text-center font-normal tracking-wide"
                    style={{
                      fontFamily: activeFontStack,
                      fontFeatureSettings: "normal",
                      fontSize: `${Math.max(17, Math.min(24, fittedFontSize + 1))}px`,
                    }}
                  >
                    {surahNameAr}
                  </div>
                  <div
                    className="text-center leading-relaxed"
                    style={{
                      fontFamily: activeFontStack,
                      fontFeatureSettings: "normal",
                      fontSize: `${Math.max(15, fittedFontSize - 1)}px`,
                    }}
                  >
                    بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ
                  </div>
                </div>
              )}

              {/* چیدمان ۱۵ سطری استاندارد مدینه یا فال‌بک پیوسته */}
              {renderedLayout.hasLineMetadata ? (
                <div
                  ref={linesContainerRef}
                  className="space-y-0.5 sm:space-y-1 w-full max-w-full"
                  style={{
                    fontFamily: activeFontStack,
                    fontFeatureSettings: "normal",
                    fontSize: `${fittedFontSize}px`,
                    lineHeight: activeFontDef.lineHeight,
                  }}
                >
                  {renderedLayout.lines.map((line: MushafLine, lineIdx: number) => {
                    const prevLine = lineIdx > 0 ? renderedLayout.lines[lineIdx - 1] : null;
                    const lineHasActive = line.tokens.some((t) => t.inActiveUnit);
                    const prevHasActive = prevLine ? prevLine.tokens.some((t) => t.inActiveUnit) : lineHasActive;
                    const showHalfDivider = isFullPageEffective && lineIdx > 0 && lineHasActive !== prevHasActive;
                    const alignClass =
                      line.alignment === "justify"
                        ? "justify-between"
                        : line.alignment === "end"
                        ? "justify-end"
                        : line.alignment === "center"
                        ? "justify-center"
                        : "justify-start";

                    return (
                      <div key={line.lineNumber} className="space-y-1">
                        {showHalfDivider && (
                          <div className="flex items-center gap-2 py-0.5 opacity-55">
                            <span className="flex-1 border-t border-dashed border-current/40" />
                            <span className="text-[10px] font-bold" style={{ fontFamily: "'Vazirmatn', sans-serif" }}>
                              مرز نیم‌صفحه
                            </span>
                            <span className="flex-1 border-t border-dashed border-current/40" />
                          </div>
                        )}
                        <div className={`mushaf-line ${alignClass}`}>
                          {line.tokens.map((tok, tIdx) => {
                            if (tok.kind === "ayahEnd") {
                              return (
                                <AyahEndMedallion
                                  key={`ae-${tok.verse.n}-${tIdx}`}
                                  n={tok.verse.n}
                                  dimmed={!tok.inActiveUnit}
                                />
                              );
                            }

                            const { verse: v, word: w, wordIdxInVerse: wIdx, inActiveUnit } = tok;
                            const hidden = inActiveUnit && isWordHidden(w);
                            const isAudioHighlighted =
                              effectiveActiveWord !== null &&
                              effectiveActiveWord.verse === v.n &&
                              effectiveActiveWord.wordIndex === w.i;
                            const isActiveVerse = effectiveActiveVerse === v.n;
                            const tajweedRules = tajweedColorsEnabled
                              ? tajweedByVerseWord.get(`${v.n}:${wIdx}`)
                              : undefined;
                            const tajweedStyle = tajweedRules ? getWordTajweedStyle(tajweedRules) : null;
                            const wordColorOrHeat = tajweedStyle?.className
                              ? `${tajweedStyle.className} ${tajweedStyle.hasMultiple ? "" : getWordHeatClass(w.id)}`
                              : getWordHeatClass(w.id);

                            return (
                              <span
                                key={w.id}
                                ref={(el) => {
                                  if (el && wIdx === 0) verseSpanRefs.current.set(v.n, el);
                                }}
                                onClick={() => {
                                  if (inActiveUnit && mode !== "reading") toggleRevealWord(w.id);
                                  setSelectedWord(selectedWord === w.id ? null : w.id);
                                }}
                                className={`inline-block rounded-sm transition-colors cursor-pointer ${
                                  !inActiveUnit ? "opacity-45" : ""
                                } ${
                                  hidden && !isAudioHighlighted
                                    ? "text-transparent border-b-2 border-dashed border-current/35 bg-black/[0.06] dark:bg-white/[0.08]"
                                    : isAudioHighlighted
                                    ? "bg-emerald-400/35 ring-1 ring-emerald-500/70"
                                    : selectedWord === w.id
                                    ? `bg-amber-300/45 ${wordColorOrHeat}`
                                    : isActiveVerse
                                    ? `bg-amber-200/30 ${wordColorOrHeat}`
                                    : `hover:bg-black/[0.04] dark:hover:bg-white/[0.06] ${wordColorOrHeat}`
                                }`}
                              >
                                {formatQuranDisplay(w.ar)}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  className="text-right leading-[2.6] sm:leading-[3.0] tracking-wide max-w-full break-words"
                  style={{ fontFamily: activeFontStack, fontFeatureSettings: "normal", fontSize: `${fontSize}px` }}
                >
                  {verses.map((v) => (
                    <span
                      key={v.n}
                      ref={(el) => {
                        if (el) verseSpanRefs.current.set(v.n, el);
                        else verseSpanRefs.current.delete(v.n);
                      }}
                      className={`inline rounded-xl transition-colors ${
                        effectiveActiveVerse === v.n ? "bg-amber-200/40" : ""
                      }`}
                    >
                      {v.words.map((w, wIdx) => {
                        const hidden = isWordHidden(w);
                        const isAudioHighlighted =
                          effectiveActiveWord !== null &&
                          effectiveActiveWord.verse === v.n &&
                          effectiveActiveWord.wordIndex === w.i;
                        const tajweedRules = tajweedColorsEnabled ? tajweedByVerseWord.get(`${v.n}:${wIdx}`) : undefined;
                        const tajweedStyle = tajweedRules ? getWordTajweedStyle(tajweedRules) : null;
                        const wordColorOrHeat = tajweedStyle?.className
                          ? `${tajweedStyle.className} ${tajweedStyle.hasMultiple ? "" : getWordHeatClass(w.id)}`
                          : getWordHeatClass(w.id);
                        return (
                          <span
                            key={w.id}
                            onClick={() => {
                              if (mode !== "reading") toggleRevealWord(w.id);
                              setSelectedWord(selectedWord === w.id ? null : w.id);
                            }}
                            className={`inline-block mx-1 px-0.5 rounded-sm transition-colors cursor-pointer ${
                              hidden && !isAudioHighlighted
                                ? "text-transparent border-b-2 border-dashed border-current/35 bg-black/[0.06] dark:bg-white/[0.08]"
                                : isAudioHighlighted
                                ? "bg-emerald-400/35 ring-1 ring-emerald-500/70"
                                : selectedWord === w.id
                                ? `bg-amber-300/45 ${wordColorOrHeat}`
                                : `hover:bg-black/[0.04] dark:hover:bg-white/[0.06] ${wordColorOrHeat}`
                            }`}
                          >
                            {formatQuranDisplay(w.ar)}
                          </span>
                        );
                      })}
                      <span className="inline-flex mx-1 align-middle">
                        <AyahEndMedallion n={v.n} />
                      </span>
                    </span>
                  ))}
                </div>
              )}

              {/* جایگاه نیمهٔ پایینی صفحهٔ ۳۹۶ (سطرهای ۸ تا ۱۵ آغاز سوره عنکبوت) در نمای صفحهٔ کامل */}
              {isFullPageEffective && activeSurah === 28 && renderedLayout.pageNumber === 396 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.5)}px` }}
                >
                  <span className="font-bold">آغاز سورهٔ عنکبوت</span>
                  <span className="text-[10px] opacity-80">سطرهای ۸ تا ۱۵ صفحهٔ ۳۹۶</span>
                </div>
              )}

              {/* جایگاه نیمهٔ پایینی صفحهٔ ۴۰۴ (سطرهای ۱۰ تا ۱۵ آغاز سوره روم) در نمای صفحهٔ کامل سوره عنکبوت */}
              {isFullPageEffective && activeSurah === 29 && renderedLayout.pageNumber === 404 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.0)}px` }}
                >
                  <span className="font-bold">آغاز سورهٔ روم</span>
                  <span className="text-[10px] opacity-80">سطرهای ۱۰ تا ۱۵ صفحهٔ ۴۰۴</span>
                </div>
              )}

              {/* جایگاه نیمهٔ پایینی صفحهٔ ۴۳۴ (سطرهای ۸ تا ۱۵ آغاز سوره فاطر) در نمای صفحهٔ کامل سوره سبأ */}
              {isFullPageEffective && activeSurah === 34 && renderedLayout.pageNumber === 434 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.5)}px` }}
                >
                  <span className="font-bold">آغاز سورهٔ فاطر</span>
                  <span className="text-[10px] opacity-80">سطرهای ۸ تا ۱۵ صفحهٔ ۴۳۴</span>
                </div>
              )}

              {/* جایگاه نیمهٔ پایینی صفحهٔ ۴۴۰ (سطرهای ۴ تا ۱۵ آغاز سوره یس) در نمای صفحهٔ کامل سوره فاطر */}
              {isFullPageEffective && activeSurah === 35 && renderedLayout.pageNumber === 440 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 4.2)}px` }}
                >
                  <span className="font-bold">آغاز سورهٔ یس</span>
                  <span className="text-[10px] opacity-80">سطرهای ۴ تا ۱۵ صفحهٔ ۴۴۰</span>
                </div>
              )}

              {/* جایگاه نیمهٔ پایینی صفحهٔ ۴۵۸ (سطرهای ۴ تا ۱۵ آغاز سوره زمر) در نمای صفحهٔ کامل سوره ص */}
              {isFullPageEffective && activeSurah === 38 && renderedLayout.pageNumber === 458 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 4.0)}px` }}
                >
                  <span className="font-bold">آغاز سورهٔ زمر</span>
                  <span className="text-[10px] opacity-80">سطرهای ۴ تا ۱۵ صفحهٔ ۴۵۸</span>
                </div>
              )}

              {/* جایگاه نیمهٔ پایینی صفحهٔ ۴۶۷ (سطرهای ۳ تا ۱۵ آغاز سوره غافر) در نمای صفحهٔ کامل سوره زمر */}
              {isFullPageEffective && activeSurah === 39 && renderedLayout.pageNumber === 467 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 4.2)}px` }}
                >
                  <span className="font-bold">آغاز سورهٔ غافر</span>
                  <span className="text-[10px] opacity-80">سطرهای ۳ تا ۱۵ صفحهٔ ۴۶۷</span>
                </div>
              )}

              {/* جایگاه نیمهٔ پایینی صفحهٔ ۴۸۹ (سطرهای ۵ تا ۱۵ آغاز سوره زخرف) در نمای صفحهٔ کامل سوره شوریٰ */}
              {isFullPageEffective && activeSurah === 42 && renderedLayout.pageNumber === 489 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.8)}px` }}
                >
                  <span className="font-bold">آغاز سورهٔ زخرف</span>
                  <span className="text-[10px] opacity-80">سطرهای ۵ تا ۱۵ صفحهٔ ۴۸۹</span>
                </div>
              )}

              {/* جایگاه نیمهٔ پایینی صفحهٔ ۵۰۲ (سطرهای ۷ تا ۱۵ آغاز سوره احقاف) در نمای صفحهٔ کامل سوره جاثیه */}
              {isFullPageEffective && activeSurah === 45 && renderedLayout.pageNumber === 502 && (
                <div
                  className="rounded-lg border border-dashed border-current/20 bg-current/[0.02] flex flex-col items-center justify-center px-3 text-center text-[11px] opacity-55"
                  style={{ minHeight: `${Math.round(fittedFontSize * activeFontDef.lineHeight * 3.4)}px` }}
                >
                  <span className="font-bold">آغاز سورهٔ احقاف</span>
                  <span className="text-[10px] opacity-80">سطرهای ۷ تا ۱۵ صفحهٔ ۵۰۲</span>
                </div>
              )}

              {/* Hint Notice */}
              {mode !== "reading" && (
                <div className="pt-2 text-center text-xs opacity-70 flex items-center justify-center gap-1.5">
                  <Eye className="w-3.5 h-3.5" />
                  <span>برای نمایش یا پنهان‌سازی هر کلمه، روی آن ضربه بزنید.</span>
                </div>
              )}

              {/* راهنمای رنگ‌های تجوید (B2) */}
              {tajweedColorsEnabled && (
                <div className="mt-3 pt-3 border-t border-current/15 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">
                      راهنمای رنگ‌های تجوید (خط چین = چند حکم هم‌زمان)
                    </span>
                    {onOpenTajweedLessons && (
                      <button
                        type="button"
                        onClick={onOpenTajweedLessons}
                        className="min-h-[44px] px-3 py-1 rounded-xl bg-teal-50 hover:bg-teal-100 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#028090] dark:text-teal-300 font-bold text-[11px]"
                      >
                        درس‌های کوتاه تجوید
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {TAJWEED_RULES.map((rule) => (
                      <span
                        key={rule.id}
                        title={rule.shortDescFa}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-current/15 text-[11px]"
                      >
                        <span className={`w-2.5 h-2.5 rounded-full ${rule.swatchClass}`} />
                        <span className={`font-bold ${rule.colorClass}`}>{rule.nameFa}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* پاورقی حاشیهٔ پایین صفحه مطابق مصحف مدینه: شماره صفحه در مرکز، سمت صفحه و نشانگر نیم‌صفحه */}
            <div className="flex items-center justify-between px-2 pb-0.5 text-[11px] font-bold opacity-75">
              <span>
                {renderedLayout.pageSide === "right"
                  ? "صفحهٔ راست"
                  : renderedLayout.pageSide === "left"
                  ? "صفحهٔ چپ"
                  : ""}
              </span>
              <span className="px-3 py-0.5 rounded-full border border-current/25 bg-current/[0.04] font-black tracking-wide">
                {renderedLayout.pageNumber ? toArabicIndicDigits(renderedLayout.pageNumber) : "—"}
              </span>
              <span>
                {!isFullPageEffective && unitMeta?.half
                  ? unitMeta.half === "a"
                    ? "نیمهٔ بالایی صفحه"
                    : "نیمهٔ پایینی صفحه"
                  : isFullPageEffective
                  ? "نمای ۱۵ سطری"
                  : ""}
              </span>
            </div>
          </div>
        )}

        {/* Translation + Word Lexicon + Mistake Pin Drawer */}
        {selectedWord && (
          <div className="mt-4 p-4 rounded-2xl bg-white dark:bg-slate-800 border border-[#e6dbc5] dark:border-slate-700 shadow-sm space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-700 text-xs font-bold text-[#028090] dark:text-amber-400">
              <span>جزئیات واژه و ترجمه دقیق</span>
              <button
                onClick={() => setSelectedWord(null)}
                className="min-h-[44px] text-slate-400 hover:text-slate-600 text-xs"
              >
                بستن
              </button>
            </div>
            {(() => {
              const currentV =
                verses.find((v) => v.words.some((w) => w.id === selectedWord)) ??
                pageVerses.find((v) => v.words.some((w) => w.id === selectedWord));
              const currentW = currentV?.words.find((w) => w.id === selectedWord);
              const lex = lexiconMap.get(selectedWord);
              const qulMorph = qulMorphMap[selectedWord];
              const meaningFa = (lex?.fa || lex?.meaningFa || lex?.gloss || lex?.glossFa) as string | undefined;
              return currentV && currentW ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-amber-50/70 dark:bg-slate-900/70 border border-amber-200/60 dark:border-slate-700">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        style={{ fontFamily: activeFontStack, fontSize: "1.4rem" }}
                        className="text-slate-900 dark:text-white"
                      >
                        {formatQuranDisplay(currentW.ar)}
                      </span>
                      {meaningFa && (
                        <span className="text-xs font-bold text-amber-900 dark:text-amber-300">
                          ← {meaningFa}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handlePinRecitationMistake(currentW.id, currentV.n)}
                      className="min-h-[44px] py-1 px-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px] font-bold flex items-center gap-1 transition-colors"
                    >
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>ثبت خطا در تلاوت (مرور هوشمند)</span>
                    </button>
                  </div>

                  {qulMorph && (qulMorph.posFa || (qulMorph.rootAr && qulMorph.rootAr !== "-") || qulMorph.lemmaAr) && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] px-2.5 py-1.5 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/60 dark:border-teal-800/60 text-teal-900 dark:text-teal-200">
                      <span className="font-extrabold">تحلیل صرفی خودکار (QUL — آزمایشی):</span>
                      {qulMorph.posFa && (
                        <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/70 font-bold">
                          نقش: {qulMorph.posFa}
                        </span>
                      )}
                      {qulMorph.rootAr && qulMorph.rootAr !== "-" && (
                        <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/70 font-bold">
                          ریشه: {qulMorph.rootAr}
                        </span>
                      )}
                      {qulMorph.lemmaAr && (
                        <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/70 font-bold">
                          لِما: {qulMorph.lemmaAr}
                        </span>
                      )}
                    </div>
                  )}

                  {pinNotice && (
                    <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                      {pinNotice}
                    </div>
                  )}

                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                      آیه {toFarsiNum(currentV.n)}:
                    </div>
                    <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                      {currentV.fa}
                    </p>
                  </div>
                </div>
              ) : null;
            })()}
          </div>
        )}
      </main>

      {showMutedQuiz && (
        <MutedAudioQuiz
          unitId={unitId}
          verses={mutedWordsInput}
          timings={audioTimings}
          onClose={() => {
            setShowMutedQuiz(false);
            void loadStudyOverlay();
          }}
        />
      )}

      {showTasmi && (
        <TasmiModal
          unitId={unitId}
          verseFrom={verses[0]?.n}
          verseTo={verses[verses.length - 1]?.n}
          onClose={() => {
            setShowTasmi(false);
            void loadStudyOverlay();
          }}
          onStartReview={() => {
            setShowTasmi(false);
            onStartPractice?.();
          }}
        />
      )}

      {/* Floating Continuous Play Control Pill (B3) */}
      {continuous.status !== "idle" && (
        <div className="fixed bottom-20 inset-x-0 z-30 flex justify-center px-4 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-slate-900/95 dark:bg-slate-800/95 text-white shadow-xl border border-amber-400/50 text-xs">
            <button
              type="button"
              onClick={() => void continuous.togglePause()}
              className="w-11 h-11 rounded-xl bg-emerald-700 hover:bg-emerald-600 flex items-center justify-center shrink-0"
              aria-label={continuous.status === "playing" ? "توقف پخش پیوسته" : "ادامه پخش پیوسته"}
            >
              {continuous.status === "loading" ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : continuous.status === "playing" ? (
                <Pause className="w-4 h-4 fill-white" />
              ) : (
                <Play className="w-4 h-4 fill-white" />
              )}
            </button>
            <span className="font-bold">
              {continuous.activeVerse ? `آیه ${toFarsiNum(continuous.activeVerse)}` : "در حال پخش..."}
            </span>
            <button
              type="button"
              onClick={toggleAutoFollowMushaf}
              className={`min-h-[44px] px-2 py-1 rounded-lg text-[11px] font-bold border ${
                autoFollowMushaf
                  ? "bg-teal-600 border-teal-400 text-white"
                  : "bg-slate-700 border-slate-600 text-slate-300"
              }`}
            >
              دنبال‌کردن {autoFollowMushaf ? "روشن" : "خاموش"}
            </button>
            <button
              type="button"
              onClick={continuous.stop}
              aria-label="بستن پخش پیوسته"
              className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-white/10 text-slate-300 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Sticky Action Bar */}
      {onStartPractice && (
        <div className="fixed bottom-0 inset-x-0 p-3 sm:p-4 bg-termeh-card/95 dark:bg-lapis-card/95 backdrop-blur border-t border-termeh-border dark:border-lapis-border flex items-center justify-center">
          <button
            onClick={onStartPractice}
            className="min-h-[44px] w-full max-w-md py-3.5 px-6 rounded-2xl font-bold text-white bg-[#b37e3d] hover:bg-[#9d6b2f] active:scale-[0.98] shadow-lg shadow-amber-800/20 transition-all flex items-center justify-center gap-2"
          >
            <Sparkles className="w-5 h-5" />
            <span>شروع آزمون و تمرین این واحد</span>
          </button>
        </div>
      )}
    </div>
  );
}
