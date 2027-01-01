import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { gradeQuestion } from "../../services/grading";
import type { ClozeQuestion, OrderQuestion } from "../../types/learning";
import {
  alignQuestionResponse,
  alignSequence,
  arePiecesEquivalent,
  normalizePieceText,
  type SequenceItem,
} from "../sequenceAlignment";

function makeItems(labels: string[]): SequenceItem[] {
  return labels.map((text, idx) => ({
    id: `i${idx + 1}`,
    key: `txt:${normalizePieceText(text)}`,
    text,
    isArabic: true,
  }));
}

describe("Part A: identical-text piece interchangeability", () => {
  it("two cloze blanks with identical 'وَمَا' swapped -> correct: true, score: 1", () => {
    const q: ClozeQuestion = {
      id: "cloze_wama",
      unitId: "u_p392b",
      part: "B",
      type: "CLOZE_AR",
      shape: "cloze",
      stage: 2,
      difficulty: 3,
      skill: "recall",
      targets: ["vr:59"],
      promptFa: "جاهای خالی را پر کن",
      stem: { verse: 59 },
      bank: [
        { id: "b1", ar: "وَمَا" },
        { id: "b2", ar: "كَانَ" },
        { id: "b9", ar: "وَمَا" },
      ],
      answer: { "1": "b1", "2": "b2", "14": "b9" },
      explanationFa: "آیه ۵۹.",
    };

    const res = gradeQuestion(q, { "1": "b9", "2": "b2", "14": "b1" });
    expect(res.correct).toBe(true);
    expect(res.score).toBe(1);
    expect(res.perTarget["vr:59"]).toBe(true);
    expect(res.wrongOptionIds).toEqual([]);
  });

  it("real Surah 28 v59 question (q_u_p392b_B_0143) accepts both 'وَمَا' orders", () => {
    const filePath = path.resolve(process.cwd(), "public/content/merged/u_p392b.partB.json");
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
      questions: ClozeQuestion[];
    };
    const q59 = parsed.questions.find((q) => q.id === "q_u_p392b_B_0143")!;
    expect(q59).toBeDefined();

    const canonicalRes = gradeQuestion(q59, { ...q59.answer });
    expect(canonicalRes.correct).toBe(true);

    const swappedAnswer = { ...q59.answer, "1": q59.answer["14"], "14": q59.answer["1"] };
    const swappedRes = gradeQuestion(q59, swappedAnswer);
    expect(swappedRes.correct).toBe(true);
    expect(swappedRes.score).toBe(1);
    expect(swappedRes.wrongOptionIds).toEqual([]);
  });

  it("three identical pieces in all 6 permutations -> all correct: true", () => {
    const q: ClozeQuestion = {
      id: "cloze_3",
      unitId: "u1",
      part: "A",
      type: "CLOZE_AR",
      shape: "cloze",
      stage: 1,
      difficulty: 1,
      skill: "recall",
      targets: ["vr:1"],
      promptFa: "تست",
      stem: {},
      bank: [
        { id: "b1", ar: "فِى" },
        { id: "b2", ar: "فِى" },
        { id: "b3", ar: "فِى" },
      ],
      answer: { "1": "b1", "4": "b2", "9": "b3" },
      explanationFa: "تست",
    };

    const perms = [
      ["b1", "b2", "b3"],
      ["b1", "b3", "b2"],
      ["b2", "b1", "b3"],
      ["b2", "b3", "b1"],
      ["b3", "b1", "b2"],
      ["b3", "b2", "b1"],
    ];
    for (const [a, b, c] of perms) {
      const res = gradeQuestion(q, { "1": a, "4": b, "9": c });
      expect(res.correct).toBe(true);
      expect(res.score).toBe(1);
    }
  });

  it("swapped identical pieces in an order question -> correct: true and all green in alignment", () => {
    const q: OrderQuestion = {
      id: "ord_dup",
      unitId: "u1",
      part: "B",
      type: "BUILD_FROM_TRANSLATION",
      shape: "order",
      stage: 3,
      difficulty: 2,
      skill: "translation",
      targets: ["vt:1"],
      promptFa: "بچین",
      stem: {},
      bank: [
        { id: "b1", ar: "مِن" },
        { id: "b2", ar: "رَبِّكَ" },
        { id: "b3", ar: "مِن" },
        { id: "b4", ar: "قَبْلُ" },
      ],
      answer: ["b1", "b2", "b3", "b4"],
      explanationFa: "توضیح",
    };

    const res = gradeQuestion(q, ["b3", "b2", "b1", "b4"]);
    expect(res.correct).toBe(true);
    expect(res.score).toBe(1);
    expect(res.wrongOptionIds).toEqual([]);

    const alignment = alignQuestionResponse(q, ["b3", "b2", "b1", "b4"])!;
    expect(alignment.isExact).toBe(true);
    expect(alignment.actualStatusByIndex).toEqual(["matched", "matched", "matched", "matched"]);
    expect(alignment.summaryFa).toBe("");
  });

  it("ignores waqf/marginal marks and alif wasla differences, but rejects harakat or letter differences", () => {
    const byId = new Map([
      ["a1", { id: "a1", ar: "وَمَا" }],
      ["a2", { id: "a2", ar: "وَمَا ۗ" }],
      ["a3", { id: "a3", ar: "۞ وَلَقَدْ" }],
      ["a4", { id: "a4", ar: "وَلَقَدْ" }],
      ["a5", { id: "a5", ar: "قَالُوا۟" }],
      ["a6", { id: "a6", ar: "قَالُوا" }],
      ["a7", { id: "a7", ar: "إِنَّهُ ٱلْحَقُّ" }],
      ["a8", { id: "a8", ar: "إِنَّهُ الْحَقُّ" }],
      ["n1", { id: "n1", ar: "مَن" }],
      ["n2", { id: "n2", ar: "مِن" }],
      ["n3", { id: "n3", ar: "مُهْلِكَ" }],
      ["n4", { id: "n4", ar: "مُهْلِكِى" }],
      ["n5", { id: "n5", ar: "رَبُّكَ" }],
      ["n6", { id: "n6", ar: "رَبِّكَ" }],
      ["n7", { id: "n7", ar: "مِن قَبْلِهِۦ" }],
      ["n8", { id: "n8", ar: "مِن قَبْلِهِم" }],
    ]);

    expect(arePiecesEquivalent(byId, "a1", "a2")).toBe(true);
    expect(arePiecesEquivalent(byId, "a3", "a4")).toBe(true);
    expect(arePiecesEquivalent(byId, "a5", "a6")).toBe(true);
    expect(arePiecesEquivalent(byId, "a7", "a8")).toBe(true);

    expect(arePiecesEquivalent(byId, "n1", "n2")).toBe(false);
    expect(arePiecesEquivalent(byId, "n3", "n4")).toBe(false);
    expect(arePiecesEquivalent(byId, "n5", "n6")).toBe(false);
    expect(arePiecesEquivalent(byId, "n7", "n8")).toBe(false);

    const qDiff: ClozeQuestion = {
      id: "cloze_diff",
      unitId: "u1",
      part: "B",
      type: "CLOZE_AR",
      shape: "cloze",
      stage: 3,
      difficulty: 3,
      skill: "recall",
      targets: ["vr:59"],
      promptFa: "تست",
      stem: {},
      bank: [
        { id: "n3", ar: "مُهْلِكَ" },
        { id: "n4", ar: "مُهْلِكِى" },
      ],
      answer: { "4": "n3", "16": "n4" },
      explanationFa: "تست",
    };
    const diffRes = gradeQuestion(qDiff, { "4": "n4", "16": "n3" });
    expect(diffRes.correct).toBe(false);
    expect(diffRes.score).toBe(0);
    expect(diffRes.wrongOptionIds).toEqual(["4:n4", "16:n3"]);
  });

  it("one identical piece right and rest wrong -> only wrong part is marked wrong", () => {
    const q: ClozeQuestion = {
      id: "cloze_partial",
      unitId: "u1",
      part: "B",
      type: "CLOZE_AR",
      shape: "cloze",
      stage: 3,
      difficulty: 3,
      skill: "recall",
      targets: ["vr:59"],
      promptFa: "تست",
      stem: {},
      bank: [
        { id: "b1", ar: "وَمَا" },
        { id: "b2", ar: "وَمَا" },
        { id: "b3", ar: "مُهْلِكَ" },
        { id: "d1", ar: "يَهْدِى", decoy: true },
      ],
      answer: { "1": "b1", "4": "b3", "14": "b2" },
      explanationFa: "تست",
    };
    const res = gradeQuestion(q, { "1": "b2", "4": "d1", "14": "b1" });
    expect(res.correct).toBe(false);
    expect(res.score).toBeCloseTo(2 / 3);
    expect(res.wrongOptionIds).toEqual(["4:d1"]);
  });
});

describe("Part B: LCS sequence alignment & dynamic explanation", () => {
  it("all correct -> all matched, zero missing/extra, empty summary", () => {
    const exp = makeItems(["أ", "ب", "ج", "د"]);
    const act = makeItems(["أ", "ب", "ج", "د"]);
    const res = alignSequence(exp, act);
    expect(res.isExact).toBe(true);
    expect(res.actualStatusByIndex).toEqual(["matched", "matched", "matched", "matched"]);
    expect(res.missingItems).toHaveLength(0);
    expect(res.extraItems).toHaveLength(0);
    expect(res.summaryFa).toBe("");
  });

  it("adjacent 2-piece swap (A B C D vs A C B D) -> only 1 misplaced red, others green", () => {
    const exp = makeItems(["أ", "ب", "ج", "د"]);
    const act = makeItems(["أ", "ج", "ب", "د"]);
    const res = alignSequence(exp, act);
    expect(res.isExact).toBe(false);
    expect(res.actualStatusByIndex).toEqual(["matched", "misplaced", "matched", "matched"]);
    expect(res.missingItems).toHaveLength(0);
    expect(res.extraItems).toHaveLength(0);
    expect(res.summaryFa).toBe("فقط جای «ب» و «ج» عوض شده بود.");
  });

  it("single piece moved early causing shift (A B C D vs B A C D / C A B D / D A B C) -> ONLY that 1 piece red", () => {
    const exp = makeItems(["أ", "ب", "ج", "د"]);

    const r1 = alignSequence(exp, makeItems(["ب", "أ", "ج", "د"]));
    expect(r1.actualStatusByIndex).toEqual(["misplaced", "matched", "matched", "matched"]);

    const r2 = alignSequence(exp, makeItems(["ج", "أ", "ب", "د"]));
    expect(r2.actualStatusByIndex).toEqual(["misplaced", "matched", "matched", "matched"]);
    expect(r2.summaryFa).toContain("زودتر گذاشتی");
    expect(r2.summaryFa).toContain("بعد از «ب»");

    const r3 = alignSequence(exp, makeItems(["د", "أ", "ب", "ج"]));
    expect(r3.actualStatusByIndex).toEqual(["misplaced", "matched", "matched", "matched"]);
    expect(r3.summaryFa).toContain("در پایان است");
  });

  it("omitted piece (A B C D vs A B D) -> ghost missing slot at correct position", () => {
    const exp = makeItems(["أ", "ب", "ج", "د"]);
    const act = makeItems(["أ", "ب", "د"]);
    const res = alignSequence(exp, act);
    expect(res.actualStatusByIndex).toEqual(["matched", "matched", "matched"]);
    expect(res.alignedUserSlots.map((s) => `${s.kind}:${s.item.text}`)).toEqual([
      "matched:أ",
      "matched:ب",
      "missing:ج",
      "matched:د",
    ]);
    expect(res.summaryFa).toBe("قطعهٔ «ج» را جا انداختی.");
  });

  it("extra piece and decoy substitution -> extra marked red, missing marked when substituted", () => {
    const exp = makeItems(["أ", "ب", "ج"]);

    const extraRes = alignSequence(exp, makeItems(["أ", "ب", "خ", "ج"]));
    expect(extraRes.actualStatusByIndex).toEqual(["matched", "matched", "extra", "matched"]);
    expect(extraRes.summaryFa).toBe("قطعهٔ «خ» اضافه بود و جزو پاسخ نیست.");

    const subRes = alignSequence(exp, makeItems(["أ", "خ", "ج"]));
    expect(subRes.actualStatusByIndex).toEqual(["matched", "extra", "matched"]);
    expect(subRes.missingItems.map((m) => m.item.text)).toEqual(["ب"]);
    expect(subRes.summaryFa).toBe("به‌جای «ب»، قطعهٔ نادرست «خ» را گذاشتی.");
  });

  it("duplicate identical-text pieces with one swapped copy and one error", () => {
    const exp = makeItems(["وَمَا", "كَانَ", "وَمَا", "كُنَّا"]);
    const act = makeItems(["وَمَا", "وَمَا", "كَانَ", "كُنَّا"]);
    const res = alignSequence(exp, act);
    expect(res.actualStatusByIndex).toEqual(["matched", "misplaced", "matched", "matched"]);
    expect(res.summaryFa).toBe("فقط جای «كَانَ» و «وَمَا» عوض شده بود.");
  });

  it("real Surah 28 v53 CLOZE_COMPLETE_REST (q_u_p392a_B_0608) with b2/b4 swapped", () => {
    const filePath = path.resolve(process.cwd(), "public/content/merged/u_p392a.partB.json");
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
      questions: ClozeQuestion[];
    };
    const q53 = parsed.questions.find((q) => q.id === "q_u_p392a_B_0608")!;
    expect(q53).toBeDefined();

    // کاربر جای b2 («إِنَّهُ ٱلْحَقُّ») و b4 («إِنَّا كُنَّا») را عوض کرده است
    const userResp: Record<string, string> = {
      "5": "b1",
      "7": "b4",
      "9": "b3",
      "11": "b2",
      "13": "b5",
    };

    const grade = gradeQuestion(q53, userResp);
    expect(grade.correct).toBe(false);

    const alignment = alignQuestionResponse(q53, userResp)!;
    expect(alignment).not.toBeNull();
    expect(alignment.expected.map((e) => e.id)).toEqual(["b1", "b2", "b3", "b4", "b5"]);
    expect(alignment.actual.map((a) => a.id)).toEqual(["b1", "b4", "b3", "b2", "b5"]);
    expect(alignment.actualStatusByIndex).toEqual([
      "matched",
      "misplaced",
      "matched",
      "misplaced",
      "matched",
    ]);
    expect(alignment.alignedUserSlots.map((s) => `${s.kind}:${s.item.id}`)).toEqual([
      "matched:b1",
      "misplaced:b4",
      "matched:b3",
      "misplaced:b2",
      "matched:b5",
    ]);
    expect(alignment.summaryFa).toBe("فقط جای «إِنَّهُ ٱلْحَقُّ» و «إِنَّا كُنَّا» عوض شده بود.");
  });
});
