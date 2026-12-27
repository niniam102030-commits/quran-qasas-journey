// src/learning/semanticGen.ts
// مولّد قطعی و ۱۰۰٪ آفلاینِ ۹ نوع سؤال معنایی (مراحل ۱ و ۲: واژگان و ترجمه) از روی دادهٔ طلایی سوره
import { formatSurahCardKey, parseSurahCardKey } from "../config/surahConfig";
import type { ChunkRow, LexiconRow, QuestionRow } from "../db/learningDb";
import type { QulMorphologyEntry } from "../services/qulReferenceService";
import type { BaseVerse, QuestionType, UnitPlan } from "../types/learning";
import { faClozeServable, type FaClozeQuestion } from "./faCloze";
import { normalizeArabic } from "./mutashabihat";
import { rng, shuffle } from "./sessionPlanner";
import type { SimilarityMap } from "./structuralGen";
import { isGloballyMastered, normalizeVocabKey, type GlobalVocabRecord } from "./globalVocab";
import {
  buildWordContextSnippet,
  isContextDependentWord,
  type WordContextSnippet,
} from "./wordContext";

export const SEMANTIC_QUESTION_TYPES: ReadonlySet<QuestionType> = new Set([
  "WORD_AR_TO_FA",
  "WORD_FA_TO_AR",
  "MATCH_WORDS",
  "MATCH_PHRASES",
  "VERSE_TO_TRANSLATION",
  "TRANSLATION_TO_VERSE",
  "ORDER_TRANSLATION_CHUNKS",
  "CLOZE_FA",
  "BUILD_FROM_TRANSLATION",
]);

export interface GoldenChunkItem {
  from: number;
  to: number;
  fa: string;
}

interface WordEntry {
  wordId: string;
  unitId: string;
  verse: number;
  wordIndex: number;
  ar: string;
  arNorm: string;
  gloss: string;
  meaningFa: string;
  hard: boolean;
  pos: string;
  trapFa?: string;
  tipFa?: string;
  distractorsFa?: string[];
}

interface SemanticGenOpts {
  surah: number;
  unitId: string;
  stage: 1 | 2;
  seed?: number;
  verseWordsByVerse?: ReadonlyMap<number, readonly { i: number; ar: string }[]>;
  glossVariantsByArNorm?: ReadonlyMap<string, number>;
}

function countGlossVariantsByArNorm(allEntries: readonly WordEntry[]): Map<string, number> {
  const byNorm = new Map<string, Set<string>>();
  for (const e of allEntries) {
    if (!e.arNorm || !e.gloss) continue;
    let set = byNorm.get(e.arNorm);
    if (!set) {
      set = new Set<string>();
      byNorm.set(e.arNorm, set);
    }
    set.add(normalizeFa(e.gloss));
  }
  const counts = new Map<string, number>();
  for (const [k, set] of byNorm) counts.set(k, set.size);
  return counts;
}

function resolveWordContext(
  target: WordEntry,
  allEntries: readonly WordEntry[],
  opts: SemanticGenOpts,
): WordContextSnippet | null {
  let variantCount = opts.glossVariantsByArNorm?.get(target.arNorm);
  if (variantCount === undefined) {
    const distinct = new Set<string>();
    for (const e of allEntries) {
      if (e.arNorm === target.arNorm && e.gloss) distinct.add(normalizeFa(e.gloss));
    }
    variantCount = distinct.size;
  }
  if (!isContextDependentWord(target.ar, { pos: target.pos, glossVariantCount: variantCount })) {
    return null;
  }
  const words =
    opts.verseWordsByVerse?.get(target.verse) ??
    allEntries
      .filter((e) => e.verse === target.verse)
      .sort((a, b) => a.wordIndex - b.wordIndex)
      .map((e) => ({ i: e.wordIndex, ar: e.ar }));
  return buildWordContextSnippet(words, target.wordIndex);
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFarsi = (n: number | string) => String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);

function parseWordIdMeta(wordId: string): { verse: number; wordIndex: number } {
  const m = /(?:^|_)w\d+_(\d+)_(\d+)$/.exec(wordId);
  return {
    verse: m ? Number(m[1]) : 0,
    wordIndex: m ? Number(m[2]) : 0,
  };
}

function verseWordsList(v: BaseVerse): { i: number; ar: string; id?: string }[] {
  if (Array.isArray(v.words) && v.words.length > 0) return v.words;
  const tokens = String(v.arText ?? "").trim().split(/\s+/).filter(Boolean);
  return tokens.map((ar, idx) => ({ i: idx + 1, ar }));
}

function normalizeFa(text: string): string {
  return String(text ?? "")
    .replace(/[\u200C\u200D]/g, "")
    .replace(/[ي]/g, "ی")
    .replace(/[ك]/g, "ک")
    .replace(/[.,،؛:؟!«»()[\]\s]+/g, " ")
    .trim();
}

export function normalizeFaBase(text: string): string {
  const stripped = String(text ?? "").replace(/\([^)]*\)/g, "");
  const base = normalizeFa(stripped);
  return base || normalizeFa(text);
}

function buildWordIndexMap(
  allVerses: readonly BaseVerse[],
  allLexicon: readonly LexiconRow[],
  morphology?: Record<string, QulMorphologyEntry> | null,
): { allEntries: WordEntry[]; byWordId: Map<string, WordEntry> } {
  const arByWordId = new Map<string, { ar: string; verse: number; wordIndex: number }>();
  for (const v of allVerses) {
    for (const w of verseWordsList(v)) {
      if (w.id) {
        arByWordId.set(w.id, { ar: w.ar, verse: v.n, wordIndex: w.i });
      }
    }
  }

  const allEntries: WordEntry[] = [];
  const byWordId = new Map<string, WordEntry>();

  for (const row of allLexicon) {
    const rawId = String(row.wordId ?? "").trim();
    if (!rawId) continue;
    const parsed = parseWordIdMeta(rawId);
    const matched = arByWordId.get(rawId);
    const verse = matched?.verse || parsed.verse;
    const wordIndex = matched?.wordIndex || parsed.wordIndex;
    let ar = matched?.ar || String(row.ar ?? "").trim();
    if (!ar && verse > 0 && wordIndex > 0) {
      const vObj = allVerses.find((x) => x.n === verse);
      ar = vObj ? verseWordsList(vObj).find((w) => w.i === wordIndex)?.ar ?? "" : "";
    }
    const gloss = String(row.gloss ?? "").trim();
    const meaningFa = String(row.meaningFa ?? gloss).trim();
    if (!ar || !gloss) continue;

    const morph = morphology?.[rawId];
    const entry: WordEntry = {
      wordId: rawId,
      unitId: String(row.unitId ?? ""),
      verse,
      wordIndex,
      ar,
      arNorm: normalizeArabic(ar),
      gloss,
      meaningFa,
      hard: Boolean(row.hard),
      pos: morph?.pos ?? "",
      trapFa:
        typeof row.trapFa === "string" && !["-", "ندارد", "ندارد.", "هیچ"].includes(row.trapFa.trim())
          ? row.trapFa.trim()
          : undefined,
      tipFa: typeof row.tipFa === "string" && row.tipFa !== "-" ? row.tipFa.trim() : undefined,
      distractorsFa: Array.isArray(row.distractorsFa)
        ? row.distractorsFa.map((x) => String(x).trim()).filter(Boolean)
        : undefined,
    };
    allEntries.push(entry);
    byWordId.set(rawId, entry);
  }

  return { allEntries, byWordId };
}

function getVerseChunks(v: BaseVerse, chunkRowsByVerse: Map<number, ChunkRow>): GoldenChunkItem[] {
  const row = chunkRowsByVerse.get(v.n);
  const raw = (row as { chunks?: GoldenChunkItem[] } | undefined)?.chunks;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.filter((c) => c && typeof c.from === "number" && typeof c.to === "number" && c.fa?.trim());
  }
  return [];
}

function mergeChunksToCap(
  chunks: readonly GoldenChunkItem[],
  words: readonly { i: number; ar: string }[],
  maxCount = 6,
): Array<{ ar: string; fa: string; wordIdx: number[] }> {
  const items = chunks.map((c) => {
    const segWords = words.filter((w) => w.i >= c.from && w.i <= c.to);
    return {
      ar: segWords.map((w) => w.ar).join(" ").trim(),
      fa: c.fa.trim(),
      wordIdx: segWords.map((w) => w.i),
    };
  }).filter((x) => x.ar && x.fa);

  while (items.length > maxCount) {
    let minIdx = 0;
    let minLen = Infinity;
    for (let i = 0; i < items.length - 1; i++) {
      const len = items[i].wordIdx.length + items[i + 1].wordIdx.length;
      if (len < minLen) {
        minLen = len;
        minIdx = i;
      }
    }
    const merged = {
      ar: `${items[minIdx].ar} ${items[minIdx + 1].ar}`.trim(),
      fa: `${items[minIdx].fa} ${items[minIdx + 1].fa}`.trim(),
      wordIdx: [...items[minIdx].wordIdx, ...items[minIdx + 1].wordIdx],
    };
    items.splice(minIdx, 2, merged);
  }
  return items;
}

function relatedVersesFromSimilarity(
  verseNum: number,
  surah: number,
  similarity: SimilarityMap | null | undefined,
): number[] {
  if (!similarity) return [];
  const key = `v${surah}_${String(verseNum).padStart(3, "0")}`;
  const entry = similarity[key] ?? similarity[String(verseNum)];
  if (!entry) return [];
  const out: number[] = [];
  for (const r of [...(entry.sameStart ?? []), ...(entry.sameEnd ?? [])]) {
    const m = /(\d+)$/.exec(String(r));
    if (m) out.push(Number(m[1]));
  }
  for (const sp of entry.sharedPhrases ?? []) {
    for (const r of sp.verses ?? []) {
      const m = /(\d+)$/.exec(String(r));
      if (m) out.push(Number(m[1]));
    }
  }
  return [...new Set(out)].filter((n) => n !== verseNum);
}

export function genWordArToFa(
  target: WordEntry,
  unitEntries: readonly WordEntry[],
  allEntries: readonly WordEntry[],
  opts: SemanticGenOpts,
): QuestionRow | null {
  if (!target.ar || !target.gloss) return null;
  const rand = rng((opts.seed ?? 1) + target.verse * 131 + target.wordIndex * 17);
  const usedNorm = new Set<string>([normalizeFa(target.gloss)]);
  const usedBase = new Set<string>([normalizeFaBase(target.gloss)]);

  const distractors: Array<{ fa: string; tag: string }> = [];
  for (const d of target.distractorsFa ?? []) {
    const norm = normalizeFa(d);
    const base = normalizeFaBase(d);
    if (norm && base && !usedNorm.has(norm) && !usedBase.has(base)) {
      usedNorm.add(norm);
      usedBase.add(base);
      distractors.push({ fa: d, tag: "near_miss" });
    }
  }
  if (distractors.length < 3 && target.trapFa && target.trapFa.length <= 65) {
    const norm = normalizeFa(target.trapFa);
    const base = normalizeFaBase(target.trapFa);
    if (norm && base && !usedNorm.has(norm) && !usedBase.has(base)) {
      usedNorm.add(norm);
      usedBase.add(base);
      distractors.push({ fa: target.trapFa, tag: "false_friend" });
    }
  }

  const samePosUnit = shuffle(
    unitEntries.filter((e) => e.wordId !== target.wordId && (!target.pos || e.pos === target.pos)),
    rand,
  );
  const samePosAll = shuffle(
    allEntries.filter((e) => e.wordId !== target.wordId && (!target.pos || e.pos === target.pos)),
    rand,
  );
  const fallbackAll = shuffle(
    allEntries.filter((e) => e.wordId !== target.wordId),
    rand,
  );

  for (const cand of [...samePosUnit, ...samePosAll, ...fallbackAll]) {
    if (distractors.length >= 3) break;
    const norm = normalizeFa(cand.gloss);
    const base = normalizeFaBase(cand.gloss);
    if (!norm || !base || usedNorm.has(norm) || usedBase.has(base)) continue;
    usedNorm.add(norm);
    usedBase.add(base);
    distractors.push({
      fa: cand.gloss,
      tag: cand.unitId === target.unitId ? "neighbor_word" : "neighbor_verse",
    });
  }
  if (distractors.length < 3) return null;

  const rawOpts = shuffle(
    [{ fa: target.gloss, isCorrect: true, tag: "" }, ...distractors.slice(0, 3).map((d) => ({ ...d, isCorrect: false }))],
    rand,
  );
  let answer = "o1";
  const distractorTags: Record<string, string> = {};
  const options = rawOpts.map((o, idx) => {
    const id = `o${idx + 1}`;
    if (o.isCorrect) answer = id;
    else if (o.tag) distractorTags[id] = o.tag;
    return { id, fa: o.fa };
  });

  const ctx = resolveWordContext(target, allEntries, opts);
  const stem: Record<string, unknown> = {
    wordId: target.wordId,
    ar: target.ar,
    verse: target.verse,
  };
  if (ctx) {
    if (ctx.beforeAr) stem.contextBefore = ctx.beforeAr;
    if (ctx.afterAr) stem.contextAfter = ctx.afterAr;
    if (ctx.hasMoreBefore) stem.contextHasMoreBefore = true;
    if (ctx.hasMoreAfter) stem.contextHasMoreAfter = true;
  }

  const tip = target.tipFa ? ` ${target.tipFa}` : "";
  return {
    id: `sem_s${opts.surah}_${opts.unitId}_st${opts.stage}_WAF_${target.wordId}`,
    unitId: opts.unitId,
    stage: opts.stage,
    skill: "word",
    type: "WORD_AR_TO_FA",
    shape: "choice",
    difficulty: target.hard ? 2 : 1,
    targets: [formatSurahCardKey("w", target.wordId, opts.surah)],
    promptFa: `معنای «${target.ar}» در آیه ${toFarsi(target.verse)} چیست؟`,
    stem,
    options,
    answer,
    distractorTags,
    explanationFa: `«${target.ar}» در آیه ${toFarsi(target.verse)} به معنای «${target.meaningFa}» است.${tip}`,
  };
}

export function genWordFaToAr(
  target: WordEntry,
  unitEntries: readonly WordEntry[],
  allEntries: readonly WordEntry[],
  opts: SemanticGenOpts,
): QuestionRow | null {
  if (!target.ar || !target.gloss) return null;
  const rand = rng((opts.seed ?? 1) + target.verse * 139 + target.wordIndex * 19);
  const usedAr = new Set<string>([target.arNorm]);

  const samePosUnit = shuffle(
    unitEntries.filter((e) => e.wordId !== target.wordId && (!target.pos || e.pos === target.pos)),
    rand,
  );
  const samePosAll = shuffle(
    allEntries.filter((e) => e.wordId !== target.wordId && (!target.pos || e.pos === target.pos)),
    rand,
  );
  const fallbackAll = shuffle(
    allEntries.filter((e) => e.wordId !== target.wordId),
    rand,
  );

  const targetFaNorm = normalizeFa(target.gloss);
  const targetFaBase = normalizeFaBase(target.gloss);
  const distractors: Array<{ ar: string; tag: string }> = [];
  for (const cand of [...samePosUnit, ...samePosAll, ...fallbackAll]) {
    if (distractors.length >= 3) break;
    if (!cand.arNorm || usedAr.has(cand.arNorm)) continue;
    if (normalizeFa(cand.gloss) === targetFaNorm || normalizeFaBase(cand.gloss) === targetFaBase) continue;
    usedAr.add(cand.arNorm);
    distractors.push({
      ar: cand.ar,
      tag: cand.unitId === target.unitId ? "neighbor_word" : "neighbor_verse",
    });
  }
  if (distractors.length < 3) return null;

  const rawOpts = shuffle(
    [{ ar: target.ar, isCorrect: true, tag: "" }, ...distractors.slice(0, 3).map((d) => ({ ...d, isCorrect: false }))],
    rand,
  );
  let answer = "o1";
  const distractorTags: Record<string, string> = {};
  const options = rawOpts.map((o, idx) => {
    const id = `o${idx + 1}`;
    if (o.isCorrect) answer = id;
    else if (o.tag) distractorTags[id] = o.tag;
    return { id, ar: o.ar };
  });

  const ctx = resolveWordContext(target, allEntries, opts);
  const stem: Record<string, unknown> = {
    wordId: target.wordId,
    fa: target.gloss,
    verse: target.verse,
  };
  if (ctx) {
    if (ctx.beforeAr) stem.contextBefore = ctx.beforeAr;
    if (ctx.afterAr) stem.contextAfter = ctx.afterAr;
    if (ctx.hasMoreBefore) stem.contextHasMoreBefore = true;
    if (ctx.hasMoreAfter) stem.contextHasMoreAfter = true;
  }

  return {
    id: `sem_s${opts.surah}_${opts.unitId}_st${opts.stage}_WFA_${target.wordId}`,
    unitId: opts.unitId,
    stage: opts.stage,
    skill: "word",
    type: "WORD_FA_TO_AR",
    shape: "choice",
    difficulty: target.hard ? 2 : 1,
    targets: [formatSurahCardKey("w", target.wordId, opts.surah)],
    promptFa: `کدام کلمه در آیه ${toFarsi(target.verse)} به معنای «${target.gloss}» است؟`,
    stem,
    options,
    answer,
    distractorTags,
    explanationFa: `واژهٔ «${target.ar}» در آیه ${toFarsi(target.verse)} به معنای «${target.meaningFa}» است.`,
  };
}

export function genMatchWords(
  unitEntries: readonly WordEntry[],
  allEntries: readonly WordEntry[],
  opts: SemanticGenOpts & { groupIndex?: number },
): QuestionRow | null {
  const rand = rng((opts.seed ?? 1) + (opts.groupIndex ?? 0) * 97 + 41);
  const glossVariants = opts.glossVariantsByArNorm ?? countGlossVariantsByArNorm(allEntries);
  const isCtx = (e: WordEntry) =>
    isContextDependentWord(e.ar, {
      pos: e.pos,
      glossVariantCount: glossVariants.get(e.arNorm) ?? 1,
    });
  const ordered = [
    ...unitEntries.filter((e) => !isCtx(e) && e.hard),
    ...unitEntries.filter((e) => !isCtx(e) && !e.hard),
    ...unitEntries.filter((e) => isCtx(e) && e.hard),
    ...unitEntries.filter((e) => isCtx(e) && !e.hard),
  ];

  const unique: WordEntry[] = [];
  const usedAr = new Set<string>();
  const usedFa = new Set<string>();
  const usedFaBase = new Set<string>();
  for (const e of ordered) {
    const faNorm = normalizeFa(e.gloss);
    const faBase = normalizeFaBase(e.gloss);
    if (!e.arNorm || !faNorm || !faBase || usedAr.has(e.arNorm) || usedFa.has(faNorm) || usedFaBase.has(faBase)) continue;
    usedAr.add(e.arNorm);
    usedFa.add(faNorm);
    usedFaBase.add(faBase);
    unique.push(e);
  }

  const offset = (opts.groupIndex ?? 0) * 5;
  let picked = unique.slice(offset, offset + 5);
  if (picked.length < 4 && unique.length >= 4) {
    picked = unique.slice(0, Math.min(5, unique.length));
  }
  if (picked.length < 3) return null;

  const extra = shuffle(
    allEntries.filter((e) => !usedFa.has(normalizeFa(e.gloss)) && !usedFaBase.has(normalizeFaBase(e.gloss))),
    rand,
  )[0];

  const left = picked.map((p, idx) => {
    const ctx = isCtx(p) ? resolveWordContext(p, allEntries, opts) : null;
    const item: { id: string; ar: string; contextBefore?: string; contextAfter?: string } = {
      id: `l${idx + 1}`,
      ar: p.ar,
    };
    if (ctx?.beforeAr) item.contextBefore = ctx.beforeAr;
    if (ctx?.afterAr) item.contextAfter = ctx.afterAr;
    return item;
  });
  const rightPool = [
    ...picked.map((p, idx) => ({ origIdx: idx, fa: p.gloss, isDistractor: false })),
    ...(extra ? [{ origIdx: -1, fa: extra.gloss, isDistractor: true }] : []),
  ];
  const shuffledRight = shuffle(rightPool, rand);
  const right = shuffledRight.map((r, idx) => ({ id: `r${idx + 1}`, fa: r.fa }));
  const rightIdByOrig = new Map<number, string>();
  const distractorTags: Record<string, string> = {};
  shuffledRight.forEach((r, idx) => {
    const rid = `r${idx + 1}`;
    if (r.isDistractor) distractorTags[rid] = "neighbor_verse";
    else rightIdByOrig.set(r.origIdx, rid);
  });

  const pairs: [string, string][] = picked.map((_, idx) => [`l${idx + 1}`, rightIdByOrig.get(idx)!]);
  return {
    id: `sem_s${opts.surah}_${opts.unitId}_st${opts.stage}_MW_${opts.groupIndex ?? 0}`,
    unitId: opts.unitId,
    stage: opts.stage,
    skill: "word",
    type: "MATCH_WORDS",
    shape: "match",
    difficulty: 2,
    targets: picked.map((p) => formatSurahCardKey("w", p.wordId, opts.surah)),
    promptFa: "هر کلمه را به معنای درستش وصل کنید:",
    stem: { mode: "WORD_AR_FA" },
    left,
    right,
    pairs,
    distractorTags,
    explanationFa: "تطبیق واژگان قرآنی این بخش بر اساس ترجمهٔ دقیق آیات.",
  };
}

export function genMatchPhrases(
  unitVerses: readonly BaseVerse[],
  chunkMap: Map<number, ChunkRow>,
  allChunks: readonly ChunkRow[],
  opts: SemanticGenOpts & { groupIndex?: number },
): QuestionRow | null {
  const rand = rng((opts.seed ?? 1) + (opts.groupIndex ?? 0) * 89 + 53);
  const pairsPool: Array<{ verse: number; ar: string; fa: string }> = [];
  const usedAr = new Set<string>();
  const usedFa = new Set<string>();

  for (const v of unitVerses) {
    const words = verseWordsList(v);
    const chunks = getVerseChunks(v, chunkMap);
    for (const c of chunks) {
      const ar = words.filter((w) => w.i >= c.from && w.i <= c.to).map((w) => w.ar).join(" ").trim();
      const fa = c.fa.trim();
      const na = normalizeArabic(ar);
      const nf = normalizeFa(fa);
      if (!na || !nf || usedAr.has(na) || usedFa.has(nf)) continue;
      usedAr.add(na);
      usedFa.add(nf);
      pairsPool.push({ verse: v.n, ar, fa });
    }
  }

  const offset = (opts.groupIndex ?? 0) * 4;
  let picked = pairsPool.slice(offset, offset + 4);
  if (picked.length < 3 && pairsPool.length >= 3) {
    picked = pairsPool.slice(0, Math.min(4, pairsPool.length));
  }
  if (picked.length < 3) return null;

  const extraCand = shuffle(
    allChunks.flatMap((c) => ((c as { chunks?: GoldenChunkItem[] }).chunks ?? []).map((x) => x.fa?.trim() ?? "")),
    rand,
  ).find((fa) => fa && !usedFa.has(normalizeFa(fa)));

  const left = picked.map((p, idx) => ({ id: `l${idx + 1}`, ar: p.ar }));
  const rightPool = [
    ...picked.map((_, idx) => ({ origIdx: idx, fa: picked[idx].fa, isDistractor: false })),
    ...(extraCand ? [{ origIdx: -1, fa: extraCand, isDistractor: true }] : []),
  ];
  const shuffledRight = shuffle(rightPool, rand);
  const right = shuffledRight.map((r, idx) => ({ id: `r${idx + 1}`, fa: r.fa }));
  const rightIdByOrig = new Map<number, string>();
  const distractorTags: Record<string, string> = {};
  shuffledRight.forEach((r, idx) => {
    const rid = `r${idx + 1}`;
    if (r.isDistractor) distractorTags[rid] = "neighbor_verse";
    else rightIdByOrig.set(r.origIdx, rid);
  });

  const pairs: [string, string][] = picked.map((_, idx) => [`l${idx + 1}`, rightIdByOrig.get(idx)!]);
  const targetVerses = [...new Set(picked.map((p) => p.verse))];
  return {
    id: `sem_s${opts.surah}_${opts.unitId}_st${opts.stage}_MP_${opts.groupIndex ?? 0}`,
    unitId: opts.unitId,
    stage: opts.stage,
    skill: "translation",
    type: "MATCH_PHRASES",
    shape: "match",
    difficulty: 2,
    targets: targetVerses.map((vn) => formatSurahCardKey("vt", vn, opts.surah)),
    promptFa: "هر عبارت عربی را به ترجمهٔ درست آن وصل کنید:",
    stem: { mode: "PHRASE_AR_FA" },
    left,
    right,
    pairs,
    distractorTags,
    explanationFa: `تطبیق عبارات آیات ${targetVerses.map(toFarsi).join(" و ")}.`,
  };
}

export function genVerseToTranslation(
  verse: BaseVerse,
  unitVerses: readonly BaseVerse[],
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: SemanticGenOpts,
): QuestionRow | null {
  const fa = String(verse.fa ?? "").trim();
  if (!verse.arText || !fa) return null;
  const rand = rng((opts.seed ?? 1) + verse.n * 173);
  const usedFa = new Set<string>([normalizeFa(fa)]);
  const distractors: Array<{ fa: string; tag: string }> = [];

  const customD = (verse as { distractorsFa?: string[] }).distractorsFa ?? [];
  for (const d of customD) {
    const norm = normalizeFa(d);
    if (norm && !usedFa.has(norm)) {
      usedFa.add(norm);
      distractors.push({ fa: d.trim(), tag: "near_miss" });
    }
  }

  const simNums = new Set(relatedVersesFromSimilarity(verse.n, opts.surah, similarity));
  const simVerses = shuffle(allVerses.filter((v) => simNums.has(v.n)), rand);
  const sameUnit = shuffle(unitVerses.filter((v) => v.n !== verse.n), rand);
  const otherVerses = shuffle(allVerses.filter((v) => v.n !== verse.n), rand);

  for (const v of [...simVerses, ...sameUnit, ...otherVerses]) {
    if (distractors.length >= 3) break;
    const candFa = String(v.fa ?? "").trim();
    const norm = normalizeFa(candFa);
    if (!norm || usedFa.has(norm)) continue;
    usedFa.add(norm);
    distractors.push({
      fa: candFa,
      tag: simNums.has(v.n) ? "similar_verse" : "neighbor_verse",
    });
  }
  if (distractors.length < 3) return null;

  const rawOpts = shuffle(
    [{ fa, isCorrect: true, tag: "" }, ...distractors.slice(0, 3).map((d) => ({ ...d, isCorrect: false }))],
    rand,
  );
  let answer = "o1";
  const distractorTags: Record<string, string> = {};
  const options = rawOpts.map((o, idx) => {
    const id = `o${idx + 1}`;
    if (o.isCorrect) answer = id;
    else if (o.tag) distractorTags[id] = o.tag;
    return { id, fa: o.fa };
  });

  return {
    id: `sem_s${opts.surah}_${opts.unitId}_st${opts.stage}_VTT_${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage,
    skill: "translation",
    type: "VERSE_TO_TRANSLATION",
    shape: "choice",
    difficulty: 1,
    targets: [formatSurahCardKey("vt", verse.n, opts.surah)],
    promptFa: `ترجمهٔ درست آیه ${toFarsi(verse.n)} کدام است؟`,
    stem: { verse: verse.n, ar: verse.arText },
    options,
    answer,
    distractorTags,
    explanationFa: `ترجمهٔ دقیق آیه ${toFarsi(verse.n)}: «${fa}»`,
  };
}

export function genTranslationToVerse(
  verse: BaseVerse,
  unitVerses: readonly BaseVerse[],
  allVerses: readonly BaseVerse[],
  similarity: SimilarityMap | null | undefined,
  opts: SemanticGenOpts,
): QuestionRow | null {
  const fa = String(verse.fa ?? "").trim();
  if (!verse.arText || !fa) return null;
  const rand = rng((opts.seed ?? 1) + verse.n * 179);
  const usedAr = new Set<string>([normalizeArabic(verse.arText)]);
  const distractors: Array<{ ar: string; tag: string }> = [];

  const simNums = new Set(relatedVersesFromSimilarity(verse.n, opts.surah, similarity));
  const simVerses = shuffle(allVerses.filter((v) => simNums.has(v.n)), rand);
  const sameUnit = shuffle(unitVerses.filter((v) => v.n !== verse.n), rand);
  const otherVerses = shuffle(allVerses.filter((v) => v.n !== verse.n), rand);

  for (const v of [...simVerses, ...sameUnit, ...otherVerses]) {
    if (distractors.length >= 3) break;
    const norm = normalizeArabic(v.arText ?? "");
    if (!norm || usedAr.has(norm)) continue;
    usedAr.add(norm);
    distractors.push({
      ar: v.arText,
      tag: simNums.has(v.n) ? "similar_verse" : "neighbor_verse",
    });
  }
  if (distractors.length < 3) return null;

  const rawOpts = shuffle(
    [{ ar: verse.arText, isCorrect: true, tag: "" }, ...distractors.slice(0, 3).map((d) => ({ ...d, isCorrect: false }))],
    rand,
  );
  let answer = "o1";
  const distractorTags: Record<string, string> = {};
  const options = rawOpts.map((o, idx) => {
    const id = `o${idx + 1}`;
    if (o.isCorrect) answer = id;
    else if (o.tag) distractorTags[id] = o.tag;
    return { id, ar: o.ar };
  });

  return {
    id: `sem_s${opts.surah}_${opts.unitId}_st${opts.stage}_TTV_${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage,
    skill: "translation",
    type: "TRANSLATION_TO_VERSE",
    shape: "choice",
    difficulty: 2,
    targets: [formatSurahCardKey("vt", verse.n, opts.surah)],
    promptFa: `این ترجمه مربوط به کدام آیه است؟`,
    stem: { verse: verse.n, fa },
    options,
    answer,
    distractorTags,
    explanationFa: `این ترجمه مربوط به آیه ${toFarsi(verse.n)} است: «${verse.arText}».`,
  };
}

export function genOrderTranslationChunks(
  verse: BaseVerse,
  chunkMap: Map<number, ChunkRow>,
  opts: SemanticGenOpts,
): QuestionRow | null {
  const chunks = getVerseChunks(verse, chunkMap);
  if (chunks.length < 2) return null;
  const merged = mergeChunksToCap(chunks, verseWordsList(verse), 6);
  if (merged.length < 2) return null;

  const rand = rng((opts.seed ?? 1) + verse.n * 191);
  const items = merged.map((m, idx) => ({ id: `b${idx + 1}`, fa: m.fa }));
  const answer = items.map((x) => x.id);
  const bank = shuffle(items, rand);

  return {
    id: `sem_s${opts.surah}_${opts.unitId}_st${opts.stage}_OTC_${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage,
    skill: "translation",
    type: "ORDER_TRANSLATION_CHUNKS",
    shape: "order",
    difficulty: 1,
    targets: [formatSurahCardKey("vt", verse.n, opts.surah)],
    promptFa: `قطعات ترجمهٔ آیه ${toFarsi(verse.n)} را به ترتیب درست بچینید:`,
    stem: { verse: verse.n, ar: verse.arText },
    bank,
    answer,
    explanationFa: `ترجمهٔ کامل آیه ${toFarsi(verse.n)}: «${verse.fa}»`,
  };
}

export function genClozeFa(
  verse: BaseVerse,
  chunkMap: Map<number, ChunkRow>,
  allChunks: readonly ChunkRow[],
  opts: SemanticGenOpts,
): QuestionRow | null {
  const chunks = getVerseChunks(verse, chunkMap);
  if (chunks.length < 2) return null;
  const rand = rng((opts.seed ?? 1) + verse.n * 197);

  const nonTrivialIndices = chunks
    .map((c, idx) => ({ idx, fa: c.fa.trim() }))
    .filter((x) => x.fa.length >= 3);
  if (nonTrivialIndices.length < 2) return null;

  const pickedIdx = shuffle(nonTrivialIndices, rand)
    .slice(0, 2)
    .map((x) => x.idx)
    .sort((a, b) => a - b);

  const fa1 = chunks[pickedIdx[0]].fa.trim();
  const fa2 = chunks[pickedIdx[1]].fa.trim();
  if (normalizeFa(fa1) === normalizeFa(fa2)) return null;

  const faTemplate = chunks
    .map((c, idx) => (idx === pickedIdx[0] || idx === pickedIdx[1] ? "___" : c.fa.trim()))
    .join(" ");

  const usedFa = new Set<string>([normalizeFa(fa1), normalizeFa(fa2)]);
  const extraPool = shuffle(
    allChunks.flatMap((r) => ((r as { chunks?: GoldenChunkItem[] }).chunks ?? []).map((x) => x.fa?.trim() ?? "")),
    rand,
  );
  const extras: string[] = [];
  for (const cand of extraPool) {
    if (extras.length >= 2) break;
    const nf = normalizeFa(cand);
    if (!nf || cand.length < 3 || usedFa.has(nf)) continue;
    usedFa.add(nf);
    extras.push(cand);
  }
  if (extras.length < 2) return null;

  const bank = shuffle(
    [
      { id: "b1", fa: fa1 },
      { id: "b2", fa: fa2 },
      { id: "b3", fa: extras[0] },
      { id: "b4", fa: extras[1] },
    ],
    rand,
  );
  const q: QuestionRow = {
    id: `sem_s${opts.surah}_${opts.unitId}_st${opts.stage}_CFA_${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage,
    skill: "translation",
    type: "CLOZE_FA",
    shape: "cloze",
    difficulty: 2,
    targets: [formatSurahCardKey("vt", verse.n, opts.surah)],
    promptFa: `جاهای خالی ترجمهٔ آیه ${toFarsi(verse.n)} را کامل کنید:`,
    stem: { verse: verse.n, ar: verse.arText, faTemplate, hiddenIdx: [1, 2] },
    bank,
    answer: { "1": "b1", "2": "b2" },
    distractorTags: { b3: "neighbor_verse", b4: "neighbor_verse" },
    explanationFa: `متن کامل ترجمهٔ آیه ${toFarsi(verse.n)}: «${verse.fa}»`,
  };

  return faClozeServable(q as unknown as FaClozeQuestion, verse.fa) ? q : null;
}

export function genBuildFromTranslation(
  verse: BaseVerse,
  chunkMap: Map<number, ChunkRow>,
  opts: SemanticGenOpts,
): QuestionRow | null {
  const chunks = getVerseChunks(verse, chunkMap);
  if (chunks.length < 2 || !verse.fa) return null;
  const merged = mergeChunksToCap(chunks, verseWordsList(verse), 6);
  if (merged.length < 2) return null;

  const rand = rng((opts.seed ?? 1) + verse.n * 211);
  const items = merged.map((m, idx) => ({ id: `b${idx + 1}`, ar: m.ar, wordIdx: m.wordIdx }));
  const answer = items.map((x) => x.id);
  const bank = shuffle(items, rand);

  return {
    id: `sem_s${opts.surah}_${opts.unitId}_st${opts.stage}_BFT_${verse.n}`,
    unitId: opts.unitId,
    stage: opts.stage,
    skill: "recall",
    type: "BUILD_FROM_TRANSLATION",
    shape: "order",
    difficulty: 2,
    targets: [
      formatSurahCardKey("vr", verse.n, opts.surah),
      formatSurahCardKey("vt", verse.n, opts.surah),
    ],
    promptFa: `بر اساس ترجمه، قطعات عربی آیه ${toFarsi(verse.n)} را به ترتیب صحیح بچینید:`,
    stem: { verse: verse.n, level: "chunk", fa: verse.fa },
    bank,
    answer,
    distractorTags: {},
    explanationFa: `متن آیه ${toFarsi(verse.n)}: «${verse.arText}»`,
  };
}

export function generateSemanticStageQuestions(input: {
  surah: number;
  unitId: string;
  stage: 1 | 2;
  unitVerses: readonly BaseVerse[];
  allVerses: readonly BaseVerse[];
  unitLexicon: readonly LexiconRow[];
  allLexicon: readonly LexiconRow[];
  unitChunks: readonly ChunkRow[];
  allChunks: readonly ChunkRow[];
  morphology?: Record<string, QulMorphologyEntry> | null;
  similarity?: SimilarityMap | null;
  globalVocabMastery?: Record<string, GlobalVocabRecord> | null;
  seed?: number;
}): QuestionRow[] {
  const {
    surah,
    unitId,
    stage,
    unitVerses,
    allVerses,
    unitLexicon,
    allLexicon,
    unitChunks,
    allChunks,
    morphology,
    similarity,
    globalVocabMastery,
    seed = 1,
  } = input;

  const sortedVerses = unitVerses.slice().sort((a, b) => a.n - b.n);
  if (sortedVerses.length === 0) return [];

  const { allEntries } = buildWordIndexMap(allVerses, allLexicon, morphology);
  const unitEntrySet = new Set(unitLexicon.map((l) => String(l.wordId ?? "")));
  const unitEntries = allEntries.filter((e) => e.unitId === unitId || unitEntrySet.has(e.wordId));

  const chunkMap = new Map<number, ChunkRow>();
  for (const c of unitChunks) chunkMap.set(Number(c.verse), c);
  for (const c of allChunks) {
    if (!chunkMap.has(Number(c.verse))) chunkMap.set(Number(c.verse), c);
  }

  const out: QuestionRow[] = [];
  const push = (q: QuestionRow | null) => {
    if (q) out.push(q);
  };
  const verseWordsByVerse = new Map<number, readonly { i: number; ar: string }[]>(
    allVerses.map((v) => [v.n, verseWordsList(v)]),
  );
  const glossVariantsByArNorm = countGlossVariantsByArNorm(allEntries);
  const opts: SemanticGenOpts = {
    surah,
    unitId,
    stage,
    seed,
    verseWordsByVerse,
    glossVariantsByArNorm,
  };

  if (stage === 1) {
    const uniqueWords: WordEntry[] = [];
    const seenSense = new Set<string>();
    const nowMs = Date.now();
    const scorePriority = (e: WordEntry) => {
      const mastered = isGloballyMastered(globalVocabMastery?.[normalizeVocabKey(e.ar)], nowMs);
      if (!mastered && e.hard) return 0;
      if (!mastered) return 1;
      return 2;
    };
    const prioritized = unitEntries.slice().sort((a, b) => scorePriority(a) - scorePriority(b));
    for (const e of prioritized) {
      const senseKey = `${e.arNorm}::${normalizeFa(e.gloss)}`;
      if (seenSense.has(senseKey)) continue;
      seenSense.add(senseKey);
      uniqueWords.push(e);
    }

    for (const w of uniqueWords.slice(0, 24)) {
      push(genWordArToFa(w, unitEntries, allEntries, opts));
      if (w.hard || uniqueWords.length <= 12) {
        push(genWordFaToAr(w, unitEntries, allEntries, opts));
      }
    }
    const groups = Math.max(1, Math.min(3, Math.floor(uniqueWords.length / 5)));
    for (let g = 0; g < groups; g++) {
      push(genMatchWords(unitEntries, allEntries, { ...opts, groupIndex: g }));
    }
  } else {
    for (const v of sortedVerses) {
      push(genVerseToTranslation(v, sortedVerses, allVerses, similarity, opts));
      push(genTranslationToVerse(v, sortedVerses, allVerses, similarity, opts));
      push(genOrderTranslationChunks(v, chunkMap, opts));
      push(genClozeFa(v, chunkMap, allChunks, opts));
      push(genBuildFromTranslation(v, chunkMap, opts));
    }
    push(genMatchPhrases(sortedVerses, chunkMap, allChunks, { ...opts, groupIndex: 0 }));
    if (sortedVerses.length >= 3) {
      push(genMatchPhrases(sortedVerses, chunkMap, allChunks, { ...opts, groupIndex: 1 }));
    }
  }

  const seen = new Set<string>();
  return out.filter((q) => {
    if (seen.has(q.id)) return false;
    seen.add(q.id);
    return true;
  });
}

export function generateSemanticUnitQuestions(input: {
  surah: number;
  unitId: string;
  unitVerses: readonly BaseVerse[];
  allVerses: readonly BaseVerse[];
  unitLexicon: readonly LexiconRow[];
  allLexicon: readonly LexiconRow[];
  unitChunks: readonly ChunkRow[];
  allChunks: readonly ChunkRow[];
  morphology?: Record<string, QulMorphologyEntry> | null;
  similarity?: SimilarityMap | null;
  globalVocabMastery?: Record<string, GlobalVocabRecord> | null;
  seed?: number;
}): QuestionRow[] {
  const seen = new Set<string>();
  const out: QuestionRow[] = [];
  for (const stage of [1, 2] as const) {
    for (const q of generateSemanticStageQuestions({ ...input, stage })) {
      if (!seen.has(q.id)) {
        seen.add(q.id);
        out.push(q);
      }
    }
  }
  return out;
}

export function generateSemanticReviewQuestionForCard(input: {
  cardKey: string;
  surah: number;
  allVerses: readonly BaseVerse[];
  units: readonly UnitPlan[];
  allLexicon: readonly LexiconRow[];
  allChunks: readonly ChunkRow[];
  morphology?: Record<string, QulMorphologyEntry> | null;
  similarity?: SimilarityMap | null;
  seed?: number;
}): QuestionRow | null {
  const parsed = parseSurahCardKey(input.cardKey);
  if (!parsed || parsed.surahNumber !== input.surah) return null;

  const chunkMap = new Map<number, ChunkRow>();
  for (const c of input.allChunks) chunkMap.set(Number(c.verse), c);

  if (parsed.kind === "w") {
    const { allEntries, byWordId } = buildWordIndexMap(input.allVerses, input.allLexicon, input.morphology);
    const entry = byWordId.get(parsed.targetId) ?? byWordId.get(`s${input.surah}_${parsed.targetId}`);
    if (!entry) return null;
    const unitEntries = allEntries.filter((e) => e.unitId === entry.unitId);
    const verseWordsByVerse = new Map<number, readonly { i: number; ar: string }[]>(
      input.allVerses.map((v) => [v.n, verseWordsList(v)]),
    );
    const glossVariantsByArNorm = countGlossVariantsByArNorm(allEntries);
    const opts: SemanticGenOpts = {
      surah: input.surah,
      unitId: entry.unitId,
      stage: 1,
      seed: input.seed,
      verseWordsByVerse,
      glossVariantsByArNorm,
    };
    return (
      genWordArToFa(entry, unitEntries, allEntries, opts) ??
      genWordFaToAr(entry, unitEntries, allEntries, opts)
    );
  }

  if (parsed.kind === "vt") {
    const verseNum = Number(parsed.targetId);
    if (!Number.isInteger(verseNum) || verseNum <= 0) return null;
    const verse = input.allVerses.find((v) => v.n === verseNum);
    if (!verse) return null;
    const unit =
      input.units.find((u) => verseNum >= u.verseFrom && verseNum <= u.verseTo) ??
      input.units[0];
    const unitId = unit?.id ?? `s${input.surah}_u_all`;
    const unitVerses = unit
      ? input.allVerses.filter((v) => v.n >= unit.verseFrom && v.n <= unit.verseTo)
      : [verse];
    const opts: SemanticGenOpts = { surah: input.surah, unitId, stage: 2, seed: input.seed };
    return (
      genVerseToTranslation(verse, unitVerses, input.allVerses, input.similarity, opts) ??
      genClozeFa(verse, chunkMap, input.allChunks, opts) ??
      genTranslationToVerse(verse, unitVerses, input.allVerses, input.similarity, opts)
    );
  }

  return null;
}
