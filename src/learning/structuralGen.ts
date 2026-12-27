// src/learning/structuralGen.ts
// مولّد قطعی و ۱۰۰٪ آفلاینِ ۱۲ نوع سؤال ساختاری (بدون نیاز به ذخیره در JSON و بدون افت کیفیت)
// از داده‌های پایه (آیات، کلمات) و نگاشت شباهت آیات (similarity.json) استفاده می‌کند.
import { formatSurahCardKey, parseSurahCardKey } from "../config/surahConfig";
import type { QuestionRow } from "../db/learningDb";
import type { BaseVerse, QuestionType, UnitPlan } from "../types/learning";
import { normalizeArabic } from "./mutashabihat";
import { rng, shuffle } from "./sessionPlanner";

export const STRUCTURAL_QUESTION_TYPES: ReadonlySet<QuestionType> = new Set([
  "ORDER_VERSES",
  "NEXT_VERSE_CHOICE",
  "PREV_VERSE_CHOICE",
  "VERSE_TO_NUMBER",
  "NUMBER_TO_VERSE_START",
  "MATCH_NUMBER_OPENING",
  "ENDING_CHOICE",
  "BUILD_FROM_NUMBER",
  "BUILD_NEXT_VERSE",
  "BUILD_PREV_VERSE",
  "CLOZE_AR",
  "CLOZE_COMPLETE_REST",
]);

export interface SimilarityEntry {
  sameStart?: string[];
  sameEnd?: string[];
  sharedPhrases?: { ar: string; verses: string[] }[];
}

export type SimilarityMap = Record<string, SimilarityEntry>;

interface GenOpts {
  surah: number;
  unitId: string;
  stage?: 3 | 4 | 5 | 6 | 7 | 8;
  seed?: number;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFarsi = (n: number | string) => String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);

function cardKey(kind: "vr" | "sq" | "vn", verse: number, surah: number): string {
  return formatSurahCardKey(kind, verse, surah);
}

function verseWordsList(v: BaseVerse): { i: number; ar: string }[] {
  if (Array.isArray(v.words) && v.words.length > 0) return v.words;
  const tokens = String(v.arText ?? "").trim().split(/\s+/).filter(Boolean);
  return tokens.map((ar, idx) => ({ i: idx + 1, ar }));
}

export function parseVerseNumFromRef(ref: string): number | null {
  const m = /(\d+)$/.exec(String(ref ?? "").trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function lookupSimilarityEntry(
  verseNum: number,
  surah: number,
  similarity: SimilarityMap | null | undefined,
): SimilarityEntry | null {
  if (!similarity) return null;
  const keys = [
    `v${surah}_${String(verseNum).padStart(3, "0")}`,
    `v${surah}_${verseNum}`,
    String(verseNum),
  ];
  for (const k of keys) {
    if (similarity[k]) return similarity[k];
  }
  return null;
}

export function getSimilarVerseNums(
  verseNum: number,
  surah: number,
  similarity: SimilarityMap | null | undefined,
  priority: "start" | "end" | "any" = "any",
): number[] {
  const entry = lookupSimilarityEntry(verseNum, surah, similarity);
  if (!entry) return [];

  const fromStart = (entry.sameStart ?? []).map(parseVerseNumFromRef).filter((n): n is number => n !== null);
  const fromEnd = (entry.sameEnd ?? []).map(parseVerseNumFromRef).filter((n): n is number => n !== null);
  const fromShared = (entry.sharedPhrases ?? [])
    .flatMap((sp) => sp.verses ?? [])
    .map(parseVerseNumFromRef)
    .filter((n): n is number => n !== null);

  const ordered =
    priority === "start"
      ? [...fromStart, ...fromShared, ...fromEnd]
      : priority === "end"
      ? [...fromEnd, ...fromShared, ...fromStart]
      : [...fromShared, ...fromStart, ...fromEnd];

  const seen = new Set<number>([verseNum]);
  const out: number[] = [];
  for (const n of ordered) {
    if (!seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

export function openingPhrase(v: BaseVerse, maxWords = 4): string {
  const words = verseWordsList(v);
  if (words.length === 0) return String(v.arText ?? "").trim();
  return words.slice(0, Math.min(maxWords, words.length)).map((w) => w.ar).join(" ");
}

export function splitIntoChunks(
  words: readonly { i: number; ar: string }[],
  targetChunks = 4,
): { ar: string; wordIdx: number[] }[] {
  if (words.length < 2) return [];
  let chunkCount = targetChunks;
  if (words.length <= 4) {
    chunkCount = words.length;
  } else if (words.length <= 12) {
    chunkCount = Math.min(4, Math.max(3, targetChunks));
  } else {
    chunkCount = Math.min(6, Math.max(4, targetChunks));
  }
  chunkCount = Math.min(chunkCount, words.length);

  const out: { ar: string; wordIdx: number[] }[] = [];
  const baseSize = Math.floor(words.length / chunkCount);
  let remainder = words.length % chunkCount;
  let cursor = 0;

  for (let c = 0; c < chunkCount; c++) {
    const take = baseSize + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
    const slice = words.slice(cursor, cursor + take);
    cursor += take;
    if (slice.length > 0) {
      out.push({
        ar: slice.map((w) => w.ar).join(" "),
        wordIdx: slice.map((w) => w.i),
      });
    }
  }
  return out;
}

function pickDistractorVerses(
  target: BaseVerse,
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  priority: "start" | "end" | "any",
  labelFn: (v: BaseVerse) => string,
  count: number,
  rand: () => number,
  surah: number,
  excludeNums?: ReadonlySet<number>,
): { verse: BaseVerse; label: string; tag: "similar_verse" | "neighbor_verse" }[] {
  const targetNorm = normalizeArabic(labelFn(target));
  const seenLabels = new Set<string>(targetNorm ? [targetNorm] : []);
  const byNum = new Map(allVerses.map((v) => [v.n, v]));
  const picked: { verse: BaseVerse; label: string; tag: "similar_verse" | "neighbor_verse" }[] = [];

  const simNums = getSimilarVerseNums(target.n, surah, similarity, priority);
  for (const n of simNums) {
    if (picked.length >= count) break;
    if (n === target.n || excludeNums?.has(n)) continue;
    const v = byNum.get(n);
    if (!v) continue;
    const lbl = labelFn(v).trim();
    const norm = normalizeArabic(lbl);
    if (!lbl || !norm || seenLabels.has(norm)) continue;
    seenLabels.add(norm);
    picked.push({ verse: v, label: lbl, tag: "similar_verse" });
  }

  if (picked.length < count) {
    const neighbors = allVerses
      .filter((v) => v.n !== target.n && !excludeNums?.has(v.n))
      .slice()
      .sort((a, b) => Math.abs(a.n - target.n) - Math.abs(b.n - target.n));

    // کمی تنوع قطعی بین همسایه‌های نزدیک
    const nearBand = shuffle(neighbors.slice(0, 12), rand);
    const restBand = neighbors.slice(12);
    for (const v of [...nearBand, ...restBand]) {
      if (picked.length >= count) break;
      const lbl = labelFn(v).trim();
      const norm = normalizeArabic(lbl);
      if (!lbl || !norm || seenLabels.has(norm)) continue;
      seenLabels.add(norm);
      picked.push({ verse: v, label: lbl, tag: "neighbor_verse" });
    }
  }

  return picked;
}

function makeChoiceRow(params: {
  id: string;
  unitId: string;
  stage: 3 | 4 | 5 | 6 | 7 | 8;
  difficulty: 1 | 2 | 3 | 4 | 5;
  skill: "word" | "translation" | "recall" | "number" | "sequence" | "page";
  type: QuestionType;
  verse: number;
  targets: string[];
  promptFa: string;
  stem: Record<string, unknown>;
  correctOption: { id: string; ar?: string; num?: number };
  distractors: { id: string; ar?: string; num?: number; tag: string }[];
  explanationFa: string;
  rand: () => number;
}): QuestionRow | null {
  if (params.distractors.length < 3) return null;
  const rawOptions = [
    params.correctOption,
    ...params.distractors.slice(0, 3).map(({ id, ar, num }) => ({
      id,
      ...(ar !== undefined ? { ar } : {}),
      ...(num !== undefined ? { num } : {}),
    })),
  ];
  const options = shuffle(rawOptions, params.rand);
  const distractorTags: Record<string, string> = {};
  for (const d of params.distractors.slice(0, 3)) {
    distractorTags[d.id] = d.tag;
  }

  return {
    id: params.id,
    unitId: params.unitId,
    part: "gen",
    type: params.type,
    shape: "choice",
    stage: params.stage,
    difficulty: params.difficulty,
    skill: params.skill,
    verse: params.verse,
    targets: [...new Set(params.targets)],
    promptFa: params.promptFa,
    stem: params.stem,
    options,
    answer: params.correctOption.id,
    distractorTags,
    explanationFa: params.explanationFa,
  } as unknown as QuestionRow;
}

export function genNextVerseChoice(
  verse: BaseVerse,
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: GenOpts,
): QuestionRow | null {
  const byNum = new Map(allVerses.map((v) => [v.n, v]));
  const nextVerse = byNum.get(verse.n + 1);
  if (!nextVerse) return null;

  const rand = rng((opts.seed ?? verse.n * 31 + opts.surah * 7) >>> 0);
  const labelFn = (v: BaseVerse) => (verseWordsList(v).length > 8 ? openingPhrase(v, 6) : v.arText);
  const correctText = labelFn(nextVerse).trim();
  if (!correctText) return null;

  const distractors = pickDistractorVerses(
    nextVerse,
    allVerses,
    similarity,
    "start",
    labelFn,
    3,
    rand,
    opts.surah,
    new Set([verse.n]),
  );

  return makeChoiceRow({
    id: `gen:next:${opts.surah}:${opts.unitId}:${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage ?? 5,
    difficulty: 3,
    skill: "sequence",
    type: "NEXT_VERSE_CHOICE",
    verse: verse.n,
    targets: [cardKey("sq", verse.n, opts.surah), cardKey("vr", nextVerse.n, opts.surah)],
    promptFa: "آیهٔ بعدی کدام است؟",
    stem: { ar: verse.arText, verse: verse.n },
    correctOption: { id: "o1", ar: correctText },
    distractors: distractors.map((d, i) => ({ id: `o${i + 2}`, ar: d.label, tag: d.tag })),
    explanationFa: `پس از آیهٔ ${toFarsi(verse.n)}، آیهٔ ${toFarsi(nextVerse.n)} می‌آید.`,
    rand,
  });
}

export function genPrevVerseChoice(
  verse: BaseVerse,
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: GenOpts,
): QuestionRow | null {
  const byNum = new Map(allVerses.map((v) => [v.n, v]));
  const prevVerse = byNum.get(verse.n - 1);
  if (!prevVerse) return null;

  const rand = rng((opts.seed ?? verse.n * 37 + opts.surah * 11) >>> 0);
  const labelFn = (v: BaseVerse) => (verseWordsList(v).length > 8 ? openingPhrase(v, 6) : v.arText);
  const correctText = labelFn(prevVerse).trim();
  if (!correctText) return null;

  const distractors = pickDistractorVerses(
    prevVerse,
    allVerses,
    similarity,
    "start",
    labelFn,
    3,
    rand,
    opts.surah,
    new Set([verse.n]),
  );

  return makeChoiceRow({
    id: `gen:prev:${opts.surah}:${opts.unitId}:${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage ?? 5,
    difficulty: 3,
    skill: "sequence",
    type: "PREV_VERSE_CHOICE",
    verse: verse.n,
    targets: [cardKey("sq", prevVerse.n, opts.surah), cardKey("vr", prevVerse.n, opts.surah)],
    promptFa: "آیهٔ قبلی کدام است؟",
    stem: { ar: verse.arText, verse: verse.n },
    correctOption: { id: "o1", ar: correctText },
    distractors: distractors.map((d, i) => ({ id: `o${i + 2}`, ar: d.label, tag: d.tag })),
    explanationFa: `پیش از آیهٔ ${toFarsi(verse.n)}، آیهٔ ${toFarsi(prevVerse.n)} آمده است.`,
    rand,
  });
}

export function genOrderVerses(
  unitVerses: readonly BaseVerse[],
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: GenOpts & { startIndex?: number; count?: number },
): QuestionRow | null {
  const sorted = unitVerses.slice().sort((a, b) => a.n - b.n);
  if (sorted.length < 3) return null;
  const count = Math.min(opts.count ?? 4, sorted.length);
  const startIdx = Math.max(0, Math.min(opts.startIndex ?? 0, sorted.length - count));
  const slice = sorted.slice(startIdx, startIdx + count);

  const labelFn = (v: BaseVerse) => (verseWordsList(v).length > 7 ? openingPhrase(v, 5) : v.arText);
  const normSet = new Set<string>();
  for (const v of slice) {
    const norm = normalizeArabic(labelFn(v));
    if (!norm || normSet.has(norm)) return null;
    normSet.add(norm);
  }

  const rand = rng((opts.seed ?? slice[0].n * 41 + opts.surah * 13) >>> 0);
  const realItems = slice.map((v, i) => ({ id: `b${i + 1}`, ar: labelFn(v) }));
  const answer = realItems.map((b) => b.id);
  const bank: { id: string; ar: string; decoy?: boolean }[] = [...realItems];

  const stage = opts.stage ?? 5;
  if (stage >= 7) {
    const excludeNums = new Set(slice.map((v) => v.n));
    const decoyCand = pickDistractorVerses(
      slice[0],
      allVerses,
      similarity,
      "start",
      labelFn,
      1,
      rand,
      opts.surah,
      excludeNums,
    )[0];
    if (decoyCand && !normSet.has(normalizeArabic(decoyCand.label))) {
      bank.push({ id: "d1", ar: decoyCand.label, decoy: true });
    }
  }

  const targets = slice.slice(0, -1).map((v) => cardKey("sq", v.n, opts.surah));
  if (targets.length === 0) targets.push(cardKey("sq", slice[0].n, opts.surah));

  return {
    id: `gen:order:${opts.surah}:${opts.unitId}:${stage}:${slice[0].n}-${slice[slice.length - 1].n}`,
    unitId: opts.unitId,
    part: "gen",
    type: "ORDER_VERSES",
    shape: "order",
    stage,
    difficulty: stage >= 7 ? 4 : 3,
    skill: "sequence",
    verse: slice[0].n,
    targets,
    promptFa: bank.length > answer.length ? "آیات درست را به ترتیب قرآن بچین" : "آیات زیر را به ترتیب قرآن بچین",
    stem: { fromVerse: slice[0].n, toVerse: slice[slice.length - 1].n },
    bank: shuffle(bank, rand),
    answer,
    explanationFa: `ترتیب درست آیات از آیهٔ ${toFarsi(slice[0].n)} تا آیهٔ ${toFarsi(slice[slice.length - 1].n)} است.`,
  } as unknown as QuestionRow;
}

export function genVerseToNumber(
  verse: BaseVerse,
  allVerses: readonly BaseVerse[],
  opts: GenOpts,
): QuestionRow | null {
  if (allVerses.length < 4) return null;
  const rand = rng((opts.seed ?? verse.n * 43 + opts.surah * 17) >>> 0);
  const candidates = allVerses
    .filter((v) => v.n !== verse.n)
    .slice()
    .sort((a, b) => Math.abs(a.n - verse.n) - Math.abs(b.n - verse.n));

  const pickedNums = shuffle(candidates.slice(0, 8), rand)
    .slice(0, 3)
    .map((v) => v.n);
  if (pickedNums.length < 3) return null;

  return makeChoiceRow({
    id: `gen:v2n:${opts.surah}:${opts.unitId}:${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage ?? 6,
    difficulty: 3,
    skill: "number",
    type: "VERSE_TO_NUMBER",
    verse: verse.n,
    targets: [cardKey("vn", verse.n, opts.surah)],
    promptFa: "شمارهٔ این آیه چند است؟",
    stem: { ar: verse.arText, verse: verse.n },
    correctOption: { id: "o1", num: verse.n },
    distractors: pickedNums.map((num, i) => ({ id: `o${i + 2}`, num, tag: "adjacent_number" })),
    explanationFa: `این متن مربوط به آیهٔ ${toFarsi(verse.n)} است.`,
    rand,
  });
}

export function genNumberToVerseStart(
  verse: BaseVerse,
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: GenOpts,
): QuestionRow | null {
  const rand = rng((opts.seed ?? verse.n * 47 + opts.surah * 19) >>> 0);
  const labelFn = (v: BaseVerse) => openingPhrase(v, 4);
  const correctOpening = labelFn(verse).trim();
  if (!correctOpening) return null;

  const distractors = pickDistractorVerses(
    verse,
    allVerses,
    similarity,
    "start",
    labelFn,
    3,
    rand,
    opts.surah,
  );

  return makeChoiceRow({
    id: `gen:n2s:${opts.surah}:${opts.unitId}:${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage ?? 6,
    difficulty: 3,
    skill: "number",
    type: "NUMBER_TO_VERSE_START",
    verse: verse.n,
    targets: [cardKey("vn", verse.n, opts.surah)],
    promptFa: `آیهٔ ${toFarsi(verse.n)} چگونه آغاز می‌شود؟`,
    stem: { verse: verse.n, num: verse.n },
    correctOption: { id: "o1", ar: correctOpening },
    distractors: distractors.map((d, i) => ({ id: `o${i + 2}`, ar: d.label, tag: d.tag })),
    explanationFa: `آیهٔ ${toFarsi(verse.n)} با «${correctOpening}» آغاز می‌شود.`,
    rand,
  });
}

export function genMatchNumberOpening(
  unitVerses: readonly BaseVerse[],
  opts: GenOpts & { startIndex?: number },
): QuestionRow | null {
  const sorted = unitVerses.slice().sort((a, b) => a.n - b.n);
  if (sorted.length < 3) return null;

  const uniqueVerses: { v: BaseVerse; opening: string }[] = [];
  const seenOpenings = new Set<string>();
  const offset = Math.max(0, opts.startIndex ?? 0);
  const rotated = [...sorted.slice(offset), ...sorted.slice(0, offset)];

  for (const v of rotated) {
    const opening = openingPhrase(v, 4).trim();
    const norm = normalizeArabic(opening);
    if (!opening || !norm || seenOpenings.has(norm)) continue;
    seenOpenings.add(norm);
    uniqueVerses.push({ v, opening });
    if (uniqueVerses.length === 4) break;
  }
  if (uniqueVerses.length < 3) return null;

  uniqueVerses.sort((a, b) => a.v.n - b.v.n);
  const left = uniqueVerses.map((item, i) => ({ id: `l${i + 1}`, num: item.v.n }));
  const right = uniqueVerses.map((item, i) => ({ id: `r${i + 1}`, ar: item.opening }));
  const pairs: [string, string][] = uniqueVerses.map((_, i) => [`l${i + 1}`, `r${i + 1}`]);

  return {
    id: `gen:mno:${opts.surah}:${opts.unitId}:${uniqueVerses.map((u) => u.v.n).join("_")}`,
    unitId: opts.unitId,
    part: "gen",
    type: "MATCH_NUMBER_OPENING",
    shape: "match",
    stage: opts.stage ?? 6,
    difficulty: 3,
    skill: "number",
    verse: uniqueVerses[0].v.n,
    targets: uniqueVerses.map((u) => cardKey("vn", u.v.n, opts.surah)),
    promptFa: "شمارهٔ هر آیه را به آغاز آن وصل کن",
    stem: { mode: "NUMBER_TO_OPENING" },
    left,
    right,
    pairs,
    explanationFa: `تطبیق شمارهٔ آیات ${toFarsi(uniqueVerses[0].v.n)} تا ${toFarsi(uniqueVerses[uniqueVerses.length - 1].v.n)} با آغاز هر آیه.`,
  } as unknown as QuestionRow;
}

function findSameOpeningRivals(
  openingNorm: string,
  targetVerseNum: number,
  allVerses: readonly BaseVerse[],
): Set<number> {
  const rivals = new Set<number>();
  if (!openingNorm) return rivals;
  for (const v of allVerses) {
    if (v.n === targetVerseNum) continue;
    const vn = normalizeArabic(v.arText);
    if (vn === openingNorm || vn.startsWith(openingNorm + " ")) {
      rivals.add(v.n);
    }
  }
  return rivals;
}

export function genEndingChoice(
  verse: BaseVerse,
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: GenOpts,
): QuestionRow | null {
  const words = verseWordsList(verse);
  if (words.length < 4) return null;

  let hideLastWords = words.length >= 7 ? 3 : 2;
  let keepCount = words.length - hideLastWords;
  if (keepCount < 2) return null;

  let openingAr = words.slice(0, keepCount).map((w) => w.ar).join(" ");
  const initialRivals = findSameOpeningRivals(normalizeArabic(openingAr), verse.n, allVerses);
  const excludedRivals = new Set<number>(initialRivals);
  if (initialRivals.size > 0 && hideLastWords > 2) {
    hideLastWords = 2;
    keepCount = words.length - hideLastWords;
    openingAr = words.slice(0, keepCount).map((w) => w.ar).join(" ");
    for (const r of findSameOpeningRivals(normalizeArabic(openingAr), verse.n, allVerses)) {
      excludedRivals.add(r);
    }
  }

  const endingFn = (v: BaseVerse) => {
    const ws = verseWordsList(v);
    if (ws.length < 2) return "";
    const take = Math.min(hideLastWords, ws.length - 1);
    return ws.slice(-take).map((w) => w.ar).join(" ");
  };
  const excludedEndings = new Set<string>();
  for (const v of allVerses) {
    if (excludedRivals.has(v.n)) {
      const normEnd = normalizeArabic(endingFn(v));
      if (normEnd) excludedEndings.add(normEnd);
    }
  }
  const safeEndingFn = (v: BaseVerse) => {
    if (excludedRivals.has(v.n)) return "";
    const raw = endingFn(v);
    if (excludedEndings.has(normalizeArabic(raw))) return "";
    return raw;
  };
  const correctEnding = words.slice(keepCount).map((w) => w.ar).join(" ");
  if (!correctEnding) return null;

  const remainingRivals = findSameOpeningRivals(normalizeArabic(openingAr), verse.n, allVerses);
  const correctEndingNorm = normalizeArabic(correctEnding);
  const hasDifferentEndingRival = [...remainingRivals].some((rn) => {
    const rv = allVerses.find((x) => x.n === rn);
    return rv ? normalizeArabic(endingFn(rv)) !== correctEndingNorm : false;
  });
  if (hasDifferentEndingRival) return null;

  const rand = rng((opts.seed ?? verse.n * 53 + opts.surah * 23) >>> 0);
  const distractors = pickDistractorVerses(
    verse,
    allVerses,
    similarity,
    "end",
    safeEndingFn,
    3,
    rand,
    opts.surah,
    excludedRivals,
  );
  if (distractors.length < 3) return null;

  return makeChoiceRow({
    id: `gen:end:${opts.surah}:${opts.unitId}:${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage ?? 3,
    difficulty: 3,
    skill: "recall",
    type: "ENDING_CHOICE",
    verse: verse.n,
    targets: [cardKey("vr", verse.n, opts.surah)],
    promptFa: "پایان درست این آیه کدام است؟",
    stem: { openingAr, hideLastWords, verse: verse.n },
    correctOption: { id: "o1", ar: correctEnding },
    distractors: distractors.map((d, i) => ({ id: `o${i + 2}`, ar: d.label, tag: d.tag })),
    explanationFa: `پایان درست آیهٔ ${toFarsi(verse.n)} «${correctEnding}» است.`,
    rand,
  });
}

export function genBuildFromNumber(
  verse: BaseVerse,
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: GenOpts,
): QuestionRow | null {
  const words = verseWordsList(verse);
  if (words.length < 2) return null;

  const chunks = splitIntoChunks(words, 4);
  if (chunks.length < 2) return null;

  const normChunks = new Set(chunks.map((c) => normalizeArabic(c.ar)));
  if (normChunks.size !== chunks.length) return null;

  const stage = opts.stage ?? 3;
  const rand = rng((opts.seed ?? verse.n * 59 + opts.surah * 29 + stage) >>> 0);
  const realBank = chunks.map((c, idx) => ({
    id: `b${idx + 1}`,
    ar: c.ar,
    wordIdx: c.wordIdx,
  }));
  const answer = realBank.map((b) => b.id);
  const bank: { id: string; ar: string; wordIdx?: number[]; decoy?: boolean }[] = [...realBank];

  if (stage >= 7) {
    const decoyFn = (v: BaseVerse) => {
      const ws = verseWordsList(v);
      return ws.length >= 2 ? ws.slice(0, 2).map((w) => w.ar).join(" ") : v.arText;
    };
    const decoy = pickDistractorVerses(verse, allVerses, similarity, "any", decoyFn, 1, rand, opts.surah)[0];
    if (decoy && !normChunks.has(normalizeArabic(decoy.label))) {
      bank.push({ id: "d1", ar: decoy.label, decoy: true });
    }
  }

  return {
    id: `gen:bnum:${opts.surah}:${opts.unitId}:${stage}:${verse.n}`,
    unitId: opts.unitId,
    part: "gen",
    type: "BUILD_FROM_NUMBER",
    shape: "order",
    stage,
    difficulty: stage >= 7 ? 4 : 3,
    skill: "number",
    verse: verse.n,
    targets: [cardKey("vn", verse.n, opts.surah), cardKey("vr", verse.n, opts.surah)],
    promptFa:
      bank.length > answer.length
        ? `با انتخاب بخش‌های درست، آیهٔ ${toFarsi(verse.n)} را بساز`
        : `آیهٔ ${toFarsi(verse.n)} را به ترتیب درست بچین`,
    stem: { verse: verse.n, num: verse.n },
    bank: shuffle(bank, rand),
    answer,
    explanationFa: `متن کامل آیهٔ ${toFarsi(verse.n)}: «${verse.arText}».`,
  } as unknown as QuestionRow;
}

export function genBuildAdjacentVerse(
  anchor: BaseVerse,
  target: BaseVerse,
  dir: "next" | "prev",
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: GenOpts,
): QuestionRow | null {
  const words = verseWordsList(target);
  if (words.length < 2) return null;

  const chunks = splitIntoChunks(words, 4);
  if (chunks.length < 2) return null;
  const normChunks = new Set(chunks.map((c) => normalizeArabic(c.ar)));
  if (normChunks.size !== chunks.length) return null;

  const stage = opts.stage ?? 5;
  const rand = rng((opts.seed ?? anchor.n * 61 + target.n * 7 + opts.surah) >>> 0);
  const realBank = chunks.map((c, idx) => ({
    id: `b${idx + 1}`,
    ar: c.ar,
    wordIdx: c.wordIdx,
  }));
  const answer = realBank.map((b) => b.id);
  const bank: { id: string; ar: string; wordIdx?: number[]; decoy?: boolean }[] = [...realBank];

  if (stage >= 7) {
    const decoyFn = (v: BaseVerse) => {
      const ws = verseWordsList(v);
      return ws.length >= 2 ? ws.slice(-2).map((w) => w.ar).join(" ") : v.arText;
    };
    const decoy = pickDistractorVerses(
      target,
      allVerses,
      similarity,
      "any",
      decoyFn,
      1,
      rand,
      opts.surah,
      new Set([anchor.n]),
    )[0];
    if (decoy && !normChunks.has(normalizeArabic(decoy.label))) {
      bank.push({ id: "d1", ar: decoy.label, decoy: true });
    }
  }

  const seqVerse = dir === "next" ? anchor.n : target.n;
  const hasDecoy = bank.length > answer.length;

  return {
    id: `gen:b${dir}:${opts.surah}:${opts.unitId}:${stage}:${anchor.n}`,
    unitId: opts.unitId,
    part: "gen",
    type: dir === "next" ? "BUILD_NEXT_VERSE" : "BUILD_PREV_VERSE",
    shape: "order",
    stage,
    difficulty: stage >= 7 ? 4 : 3,
    skill: "sequence",
    verse: anchor.n,
    targets: [cardKey("sq", seqVerse, opts.surah), cardKey("vr", target.n, opts.surah)],
    promptFa:
      dir === "next"
        ? hasDecoy
          ? "بخش‌های درست آیهٔ بعدی را به ترتیب بچین"
          : "آیهٔ بعدی را به ترتیب درست بچین"
        : hasDecoy
        ? "بخش‌های درست آیهٔ قبلی را به ترتیب بچین"
        : "آیهٔ قبلی را به ترتیب درست بچین",
    stem: { ar: anchor.arText, verse: anchor.n, targetVerse: target.n },
    bank: shuffle(bank, rand),
    answer,
    explanationFa: `متن کامل آیهٔ ${toFarsi(target.n)}: «${target.arText}».`,
  } as unknown as QuestionRow;
}

export function genClozeAr(
  verse: BaseVerse,
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: GenOpts & { gaps?: number },
): QuestionRow | null {
  const words = verseWordsList(verse);
  if (words.length < 4) return null;

  const stage = opts.stage ?? 4;
  const gapCount = Math.min(opts.gaps ?? (stage >= 7 ? 3 : 2), Math.max(1, Math.floor(words.length / 2)));
  const rand = rng((opts.seed ?? verse.n * 67 + opts.surah * 31 + stage) >>> 0);

  // انتخاب کلمات غیرتکراری برای جای خالی
  const candidates = shuffle(words.map((w, idx) => ({ w, idx })), rand);
  const chosen: { i: number; ar: string }[] = [];
  const chosenNorms = new Set<string>();
  for (const { w } of candidates) {
    const norm = normalizeArabic(w.ar);
    if (!norm || chosenNorms.has(norm)) continue;
    chosenNorms.add(norm);
    chosen.push(w);
    if (chosen.length >= gapCount) break;
  }
  if (chosen.length === 0) return null;
  chosen.sort((a, b) => a.i - b.i);

  const answer: Record<string, string> = {};
  const bank: { id: string; ar: string; wordIdx?: number[]; decoy?: boolean }[] = [];
  chosen.forEach((w, idx) => {
    const bid = `g${idx + 1}`;
    answer[String(w.i)] = bid;
    bank.push({ id: bid, ar: w.ar, wordIdx: [w.i] });
  });

  // افزودن ۲ گزینهٔ انحرافی از آیات مشابه یا مجاور
  const decoyPoolVerses = [
    ...getSimilarVerseNums(verse.n, opts.surah, similarity, "any")
      .map((n) => allVerses.find((v) => v.n === n))
      .filter((v): v is BaseVerse => Boolean(v)),
    ...allVerses
      .filter((v) => v.n !== verse.n)
      .slice()
      .sort((a, b) => Math.abs(a.n - verse.n) - Math.abs(b.n - verse.n))
      .slice(0, 8),
  ];
  let decoyIdx = 1;
  for (const dv of decoyPoolVerses) {
    if (decoyIdx > 2) break;
    for (const dw of shuffle(verseWordsList(dv), rand)) {
      const norm = normalizeArabic(dw.ar);
      if (!norm || chosenNorms.has(norm)) continue;
      chosenNorms.add(norm);
      bank.push({ id: `d${decoyIdx++}`, ar: dw.ar, decoy: true });
      if (decoyIdx > 2) break;
    }
  }

  return {
    id: `gen:clozear:${opts.surah}:${opts.unitId}:${stage}:${verse.n}`,
    unitId: opts.unitId,
    part: "gen",
    type: "CLOZE_AR",
    shape: "cloze",
    stage,
    difficulty: stage >= 7 ? 4 : 3,
    skill: "recall",
    verse: verse.n,
    targets: [cardKey("vr", verse.n, opts.surah)],
    promptFa: chosen.length === 1 ? "کلمهٔ جاافتادهٔ این آیه را انتخاب کن" : "جاهای خالی این آیه را پر کن",
    stem: { verse: verse.n, hiddenIdx: chosen.map((w) => w.i) },
    bank: shuffle(bank, rand),
    answer,
    explanationFa: `جاهای خالی آیهٔ ${toFarsi(verse.n)}: ${chosen.map((w) => w.ar).join(" ، ")}.`,
  } as unknown as QuestionRow;
}

export function genClozeCompleteRest(
  verse: BaseVerse,
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: GenOpts,
): QuestionRow | null {
  const words = verseWordsList(verse);
  if (words.length < 5) return null;

  const keepCount = Math.max(2, Math.floor(words.length * 0.45));
  const restWords = words.slice(keepCount);
  if (restWords.length < 2) return null;

  const targetChunks = restWords.length >= 6 ? 3 : 2;
  const chunks = splitIntoChunks(restWords, targetChunks);
  if (chunks.length < 2) return null;

  const normSet = new Set(chunks.map((c) => normalizeArabic(c.ar)));
  if (normSet.size !== chunks.length) return null;

  const stage = opts.stage ?? 4;
  const rand = rng((opts.seed ?? verse.n * 71 + opts.surah * 37 + stage) >>> 0);
  const answer: Record<string, string> = {};
  const bank: { id: string; ar: string; wordIdx?: number[]; decoy?: boolean }[] = [];

  chunks.forEach((chunk, idx) => {
    const bid = `c${idx + 1}`;
    bank.push({ id: bid, ar: chunk.ar, wordIdx: chunk.wordIdx });
    for (const wi of chunk.wordIdx) {
      answer[String(wi)] = bid;
    }
  });

  const decoyFn = (v: BaseVerse) => {
    const ws = verseWordsList(v);
    return ws.length >= 2 ? ws.slice(-2).map((w) => w.ar).join(" ") : v.arText;
  };
  const decoy = pickDistractorVerses(verse, allVerses, similarity, "end", decoyFn, 1, rand, opts.surah)[0];
  if (decoy && !normSet.has(normalizeArabic(decoy.label))) {
    bank.push({ id: "d1", ar: decoy.label, decoy: true });
  }

  return {
    id: `gen:crest:${opts.surah}:${opts.unitId}:${stage}:${verse.n}`,
    unitId: opts.unitId,
    part: "gen",
    type: "CLOZE_COMPLETE_REST",
    shape: "cloze",
    stage,
    difficulty: stage >= 7 ? 4 : 3,
    skill: "recall",
    verse: verse.n,
    targets: [cardKey("vr", verse.n, opts.surah)],
    promptFa: "ادامهٔ این آیه را تا پایان کامل کن",
    stem: { verse: verse.n, hiddenIdx: restWords.map((w) => w.i) },
    bank: shuffle(bank, rand),
    answer,
    explanationFa: `ادامهٔ آیهٔ ${toFarsi(verse.n)}: «${restWords.map((w) => w.ar).join(" ")}».`,
  } as unknown as QuestionRow;
}

export function generateStructuralStageQuestions(input: {
  surah: number;
  unitId: string;
  stage: 3 | 4 | 5 | 6 | 7 | 8;
  unitVerses: readonly BaseVerse[];
  allVerses: readonly BaseVerse[];
  similarity?: SimilarityMap | null;
  seed?: number;
}): QuestionRow[] {
  const { surah, unitId, stage, unitVerses, allVerses, similarity, seed = 1 } = input;
  const sortedUnit = unitVerses.slice().sort((a, b) => a.n - b.n);
  if (sortedUnit.length === 0 || allVerses.length === 0) return [];

  const byNum = new Map(allVerses.map((v) => [v.n, v]));
  const out: QuestionRow[] = [];
  const push = (q: QuestionRow | null) => {
    if (q) out.push(q);
  };
  const opts = (s: 3 | 4 | 5 | 6 | 7 | 8 = stage): GenOpts => ({ surah, unitId, stage: s, seed });

  if (stage === 3) {
    for (const v of sortedUnit) {
      push(genBuildFromNumber(v, allVerses, similarity, opts(3)));
      push(genEndingChoice(v, allVerses, similarity, opts(3)));
    }
  } else if (stage === 4) {
    for (const v of sortedUnit) {
      push(genClozeAr(v, allVerses, similarity, { ...opts(4), gaps: 2 }));
      push(genClozeCompleteRest(v, allVerses, similarity, opts(4)));
      push(genEndingChoice(v, allVerses, similarity, opts(4)));
    }
  } else if (stage === 5) {
    for (const v of sortedUnit) {
      push(genNextVerseChoice(v, allVerses, similarity, opts(5)));
      push(genPrevVerseChoice(v, allVerses, similarity, opts(5)));
      const nextV = byNum.get(v.n + 1);
      if (nextV) push(genBuildAdjacentVerse(v, nextV, "next", allVerses, similarity, opts(5)));
      const prevV = byNum.get(v.n - 1);
      if (prevV) push(genBuildAdjacentVerse(v, prevV, "prev", allVerses, similarity, opts(5)));
    }
    push(genOrderVerses(sortedUnit, allVerses, similarity, { ...opts(5), startIndex: 0, count: 4 }));
    if (sortedUnit.length >= 5) {
      push(genOrderVerses(sortedUnit, allVerses, similarity, { ...opts(5), startIndex: sortedUnit.length - 4, count: 4 }));
    }
  } else if (stage === 6) {
    for (const v of sortedUnit) {
      push(genVerseToNumber(v, allVerses, opts(6)));
      push(genNumberToVerseStart(v, allVerses, similarity, opts(6)));
    }
    push(genMatchNumberOpening(sortedUnit, { ...opts(6), startIndex: 0 }));
    if (sortedUnit.length >= 6) {
      push(genMatchNumberOpening(sortedUnit, { ...opts(6), startIndex: 3 }));
    }
  } else if (stage === 7) {
    for (const v of sortedUnit) {
      push(genClozeAr(v, allVerses, similarity, { ...opts(7), gaps: 3 }));
      push(genClozeCompleteRest(v, allVerses, similarity, opts(7)));
      push(genBuildFromNumber(v, allVerses, similarity, opts(7)));
      push(genNumberToVerseStart(v, allVerses, similarity, opts(7)));
    }
    push(genOrderVerses(sortedUnit, allVerses, similarity, { ...opts(7), startIndex: 0, count: 4 }));
  } else if (stage === 8) {
    for (const v of sortedUnit) {
      push(genClozeCompleteRest(v, allVerses, similarity, opts(8)));
      push(genNextVerseChoice(v, allVerses, similarity, opts(8)));
      push(genVerseToNumber(v, allVerses, opts(8)));
      push(genEndingChoice(v, allVerses, similarity, opts(8)));
      push(genBuildFromNumber(v, allVerses, similarity, opts(8)));
    }
    push(genOrderVerses(sortedUnit, allVerses, similarity, { ...opts(8), startIndex: 0, count: 4 }));
    push(genMatchNumberOpening(sortedUnit, { ...opts(8), startIndex: 0 }));
  }

  // تکمیل خودکار برای واحدهای تک‌آیه‌ای تا هر مرحله دست‌کم ۴ پرسش داشته باشد
  if (sortedUnit.length < 2) {
    const v = sortedUnit[0];
    const extras: Array<() => QuestionRow | null> = [
      () => genClozeAr(v, allVerses, similarity, { ...opts(stage), gaps: 2 }),
      () => genClozeCompleteRest(v, allVerses, similarity, opts(stage)),
      () => genBuildFromNumber(v, allVerses, similarity, opts(stage)),
      () => genEndingChoice(v, allVerses, similarity, opts(stage)),
      () => genVerseToNumber(v, allVerses, opts(stage)),
      () => genNumberToVerseStart(v, allVerses, similarity, opts(stage)),
      () => genNextVerseChoice(v, allVerses, similarity, opts(stage)),
      () => genPrevVerseChoice(v, allVerses, similarity, opts(stage)),
    ];
    for (const make of extras) {
      const existingIds = new Set(out.map((q) => q.id));
      if (existingIds.size >= 4) break;
      const cand = make();
      if (cand && !existingIds.has(cand.id)) {
        out.push(cand);
      }
    }
  }

  // تضمین یکتایی شناسه
  const seen = new Set<string>();
  return out.filter((q) => {
    if (seen.has(q.id)) return false;
    seen.add(q.id);
    return true;
  });
}

export function generateStructuralUnitQuestions(input: {
  surah: number;
  unitId: string;
  unitVerses: readonly BaseVerse[];
  allVerses: readonly BaseVerse[];
  similarity?: SimilarityMap | null;
  seed?: number;
}): QuestionRow[] {
  const seen = new Set<string>();
  const out: QuestionRow[] = [];
  for (const stage of [3, 4, 5, 6, 7, 8] as const) {
    for (const q of generateStructuralStageQuestions({ ...input, stage })) {
      if (!seen.has(q.id)) {
        seen.add(q.id);
        out.push(q);
      }
    }
  }
  return out;
}

export function generateStructuralReviewQuestionForCard(input: {
  cardKey: string;
  surah: number;
  allVerses: readonly BaseVerse[];
  units: readonly UnitPlan[];
  similarity?: SimilarityMap | null;
  seed?: number;
}): QuestionRow | null {
  const parsed = parseSurahCardKey(input.cardKey);
  if (!parsed || parsed.surahNumber !== input.surah) return null;
  const verseNum = Number(parsed.targetId);
  if (!Number.isInteger(verseNum) || verseNum <= 0) return null;

  const verse = input.allVerses.find((v) => v.n === verseNum);
  if (!verse) return null;

  const unit =
    input.units.find((u) => verseNum >= u.verseFrom && verseNum <= u.verseTo) ??
    input.units[0];
  const unitId = unit?.id ?? `s${input.surah}_u_all`;
  const opts: GenOpts = { surah: input.surah, unitId, stage: 8, seed: input.seed };

  if (parsed.kind === "vr") {
    return (
      genClozeAr(verse, input.allVerses, input.similarity, { ...opts, gaps: 2 }) ??
      genEndingChoice(verse, input.allVerses, input.similarity, opts) ??
      genBuildFromNumber(verse, input.allVerses, input.similarity, opts) ??
      genNextVerseChoice(verse, input.allVerses, input.similarity, opts) ??
      genPrevVerseChoice(verse, input.allVerses, input.similarity, opts)
    );
  }
  if (parsed.kind === "sq") {
    return (
      genNextVerseChoice(verse, input.allVerses, input.similarity, opts) ??
      genPrevVerseChoice(verse, input.allVerses, input.similarity, opts)
    );
  }
  if (parsed.kind === "vn") {
    return (
      genVerseToNumber(verse, input.allVerses, opts) ??
      genNumberToVerseStart(verse, input.allVerses, input.similarity, opts)
    );
  }
  return null;
}
