// src/learning/__tests__/structuralGen.test.ts
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BaseVerse, Question, UnitPlan } from "../../types/learning";
import { gradeQuestion } from "../../services/grading";
import { normalizeArabic } from "../mutashabihat";
import {
  STRUCTURAL_QUESTION_TYPES,
  generateStructuralReviewQuestionForCard,
  generateStructuralStageQuestions,
  type SimilarityMap,
} from "../structuralGen";

const basePath = path.resolve(process.cwd(), "public/content/base/qasas.base.json");
const planPath = path.resolve(process.cwd(), "public/content/base/units-plan.json");
const simPath = path.resolve(process.cwd(), "public/content/base/similarity.json");
const surah1Path = path.resolve(process.cwd(), "release/packs/surah-1.pack.json");

const qasasVerses = JSON.parse(fs.readFileSync(basePath, "utf8")) as BaseVerse[];
const unitsPlan = JSON.parse(fs.readFileSync(planPath, "utf8")) as UnitPlan[];
const similarity = JSON.parse(fs.readFileSync(simPath, "utf8")) as SimilarityMap;
const surah1Pack = JSON.parse(fs.readFileSync(surah1Path, "utf8")) as {
  surah: number;
  base: { verses: BaseVerse[]; unitsPlan: UnitPlan[]; similarity?: SimilarityMap };
};

describe("structuralGen (deterministic zero-risk structural question generator)", () => {
  it("generates valid, self-grading questions across all 12 structural types on Al-Qasas", () => {
    const verseByNum = new Map(qasasVerses.map((v) => [v.n, v]));
    const seenTypes = new Set<string>();
    let totalGenerated = 0;

    for (const unit of unitsPlan) {
      const unitVerses = qasasVerses.filter((v) => v.n >= unit.verseFrom && v.n <= unit.verseTo);
      for (const stage of [3, 4, 5, 6, 7, 8] as const) {
        const qs = generateStructuralStageQuestions({
          surah: 28,
          unitId: unit.id,
          stage,
          unitVerses,
          allVerses: qasasVerses,
          similarity,
          seed: 20261227,
        });
        expect(qs.length).toBeGreaterThan(0);

        for (const rawQ of qs) {
          const q = rawQ as unknown as Question;
          totalGenerated++;
          seenTypes.add(q.type);
          expect(STRUCTURAL_QUESTION_TYPES.has(q.type)).toBe(true);

          // تأیید یکتایی گزینه‌ها در سؤال‌های انتخابی
          if (q.shape === "choice") {
            expect(q.options.length).toBe(4);
            const labels = q.options.map((o) =>
              o.ar !== undefined ? normalizeArabic(o.ar) : String(o.num ?? ""),
            );
            expect(new Set(labels).size).toBe(4);
          }

          // تأیید تطابق کلیدهای جای‌خالی با اندیس‌های واقعی آیه
          if (q.shape === "cloze" && typeof q.verse === "number") {
            const v = verseByNum.get(q.verse)!;
            const validIdx = new Set(v.words.map((w) => String(w.i)));
            for (const key of Object.keys(q.answer)) {
              expect(validIdx.has(key)).toBe(true);
            }
          }

          // تصحیح قطعی با پاسخ خودش باید ۱۰۰٪ درست باشد
          const response = q.shape === "match" ? q.pairs : q.answer;
          const graded = gradeQuestion(q, response);
          expect(graded.correct).toBe(true);
          expect(graded.score).toBe(1);
        }
      }
    }

    expect(totalGenerated).toBeGreaterThan(400);
    expect(seenTypes.size).toBe(STRUCTURAL_QUESTION_TYPES.size);
  });

  it("prioritizes similarity.json verses as distractors with similar_verse tag", () => {
    // آیه ۱۶ و ۳۳ سوره قصص در similarity.json دارای sameStart هستند (قَالَ رَبِّ إِنِّى ...)
    const unit = unitsPlan.find((u) => u.verseFrom <= 16 && u.verseTo >= 16)!;
    const unitVerses = qasasVerses.filter((v) => v.n >= unit.verseFrom && v.n <= unit.verseTo);
    const qs = generateStructuralStageQuestions({
      surah: 28,
      unitId: unit.id,
      stage: 6,
      unitVerses,
      allVerses: qasasVerses,
      similarity,
      seed: 101,
    });
    const startV16 = qs.find((q) => q.type === "NUMBER_TO_VERSE_START" && q.verse === 16);
    expect(startV16).toBeDefined();
    expect(Object.values(startV16!.distractorTags ?? {})).toContain("similar_verse");
  });

  it("works seamlessly for other surahs (Surah 1) with surah-scoped card keys", () => {
    const verses1 = surah1Pack.base.verses;
    const units1 = surah1Pack.base.unitsPlan;
    const sim1 = surah1Pack.base.similarity ?? null;

    for (const stage of [3, 4, 5, 6, 7, 8] as const) {
      const qs = generateStructuralStageQuestions({
        surah: 1,
        unitId: units1[0].id,
        stage,
        unitVerses: verses1,
        allVerses: verses1,
        similarity: sim1,
        seed: 77,
      });
      expect(qs.length).toBeGreaterThan(0);
      for (const rawQ of qs) {
        const q = rawQ as unknown as Question;
        expect(q.targets.every((t) => /^(vr|sq|vn):1:/.test(t))).toBe(true);
        const graded = gradeQuestion(q, q.shape === "match" ? q.pairs : q.answer);
        expect(graded.correct).toBe(true);
      }
    }

    // بررسی ساخت سؤال مرور برای کارت‌های vr / sq / vn سوره ۱
    for (const key of ["vr:1:3", "sq:1:2", "vn:1:4"]) {
      const revQ = generateStructuralReviewQuestionForCard({
        cardKey: key,
        surah: 1,
        allVerses: verses1,
        units: units1,
        similarity: sim1,
        seed: 55,
      });
      expect(revQ).not.toBeNull();
      const q = revQ as unknown as Question;
      expect(q.targets).toContain(key);
      expect(gradeQuestion(q, q.shape === "match" ? q.pairs : q.answer).correct).toBe(true);
    }
  });
});
