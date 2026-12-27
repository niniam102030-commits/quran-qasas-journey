import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { ChunkRow, LexiconRow } from "../../db/learningDb";
import type { QulMorphologyEntry } from "../../services/qulReferenceService";
import type { SurahPackFile } from "../../services/surahPackService";
import { gradeQuestion } from "../../services/grading";
import type { BaseVerse, Question } from "../../types/learning";
import { faClozeServable, type FaClozeQuestion } from "../faCloze";
import {
  SEMANTIC_QUESTION_TYPES,
  generateSemanticReviewQuestionForCard,
  generateSemanticStageQuestions,
  generateSemanticUnitQuestions,
} from "../semanticGen";
import type { SimilarityMap } from "../structuralGen";

async function loadSurah29Pack(): Promise<SurahPackFile> {
  const gz = await fs.readFile(path.resolve(process.cwd(), "release", "packs", "surah-29.pack.json.gz"));
  return JSON.parse(gunzipSync(gz).toString("utf8")) as SurahPackFile;
}

function buildCorrectResponse(q: Record<string, unknown>): unknown {
  if (q.shape === "choice") return q.answer;
  if (q.shape === "order") return q.answer;
  if (q.shape === "cloze") return q.answer;
  if (q.shape === "match") return q.pairs;
  return null;
}

describe("semanticGen (Golden Data Stage 1-2 generator)", () => {
  it("generates all 9 semantic question types on Surah 29 and passes 100% self-grading", async () => {
    const pack = await loadSurah29Pack();
    const allVerses = pack.base.verses as unknown as BaseVerse[];
    const units = pack.base.unitsPlan;
    const similarity = pack.base.similarity as SimilarityMap;
    const morphology = pack.morphology as Record<string, QulMorphologyEntry>;

    const allLexicon: LexiconRow[] = [];
    const allChunks: ChunkRow[] = [];
    for (const part of pack.mergedParts ?? []) {
      for (const l of part.lexicon ?? []) {
        allLexicon.push({ ...l, unitId: part.unitId } as unknown as LexiconRow);
      }
      for (const c of part.chunks ?? []) {
        allChunks.push({ ...c, id: `${part.unitId}:${c.verse}`, unitId: part.unitId } as unknown as ChunkRow);
      }
    }

    const seenTypes = new Set<string>();
    let totalQuestions = 0;

    for (const u of units) {
      const unitVerses = allVerses.filter((v) => v.n >= u.verseFrom && v.n <= u.verseTo);
      const unitLexicon = allLexicon.filter((l) => l.unitId === u.id);
      const unitChunks = allChunks.filter((c) => c.unitId === u.id);

      for (const stage of [1, 2] as const) {
        const qs = generateSemanticStageQuestions({
          surah: 29,
          unitId: u.id,
          stage,
          unitVerses,
          allVerses,
          unitLexicon,
          allLexicon,
          unitChunks,
          allChunks,
          morphology,
          similarity,
          seed: 42,
        });
        expect(qs.length).toBeGreaterThanOrEqual(4);
        totalQuestions += qs.length;

        for (const q of qs) {
          seenTypes.add(q.type);
          if (q.type === "CLOZE_FA") {
            const v = allVerses.find((x) => x.n === (q.stem as { verse?: number })?.verse);
            expect(faClozeServable(q as unknown as FaClozeQuestion, v?.fa ?? null)).toBe(true);
          }
          const res = gradeQuestion(q as unknown as Question, buildCorrectResponse(q));
          expect(res.correct).toBe(true);
          expect(res.score).toBe(1);
        }
      }
    }

    for (const t of SEMANTIC_QUESTION_TYPES) {
      expect(seenTypes.has(t)).toBe(true);
    }
    expect(totalQuestions).toBeGreaterThan(400);

    // بررسی استفاده از trapFa / near_miss در واژگان سخت
    const u1 = units[0];
    const u1Qs = generateSemanticUnitQuestions({
      surah: 29,
      unitId: u1.id,
      unitVerses: allVerses.filter((v) => v.n >= u1.verseFrom && v.n <= u1.verseTo),
      allVerses,
      unitLexicon: allLexicon.filter((l) => l.unitId === u1.id),
      allLexicon,
      unitChunks: allChunks.filter((c) => c.unitId === u1.id),
      allChunks,
      morphology,
      similarity,
      seed: 42,
    });
    const hasHardTags = u1Qs.some((q) => {
      const tags = Object.values((q.distractorTags as Record<string, string>) ?? {});
      return tags.includes("near_miss") || tags.includes("false_friend");
    });
    expect(hasHardTags).toBe(true);

    // بررسی تولید سؤال مرور روزانه برای کارت‌های w: و vt:
    const wCardQ = generateSemanticReviewQuestionForCard({
      cardKey: "w:29:w29_002_004",
      surah: 29,
      allVerses,
      units,
      allLexicon,
      allChunks,
      morphology,
      similarity,
      seed: 7,
    });
    expect(wCardQ).not.toBeNull();
    expect(wCardQ?.targets).toContain("w:29:w29_002_004");

    const vtCardQ = generateSemanticReviewQuestionForCard({
      cardKey: "vt:29:41",
      surah: 29,
      allVerses,
      units,
      allLexicon,
      allChunks,
      morphology,
      similarity,
      seed: 7,
    });
    expect(vtCardQ).not.toBeNull();
    expect(vtCardQ?.targets).toContain("vt:29:41");
  });
});
