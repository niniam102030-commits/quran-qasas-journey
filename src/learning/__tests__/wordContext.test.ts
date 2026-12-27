import { describe, expect, it } from "vitest";
import {
  buildWordContextSnippet,
  extractWordIdRef,
  isContextDependentWord,
} from "../wordContext";

describe("wordContext", () => {
  it("detects polysemous particles, homographs, POS=P, and multi-gloss words", () => {
    for (const w of [
      "مَا",
      "وَمَا",
      "لَا",
      "فَلَا",
      "مَن",
      "مِنْ",
      "إِنَّ",
      "أَن",
      "إِن",
      "لَوْ",
      "لَمَّا",
      "أَمْ",
      "فِى",
      "عَلَىٰ",
    ]) {
      expect(isContextDependentWord(w)).toBe(true);
    }

    expect(isContextDependentWord("صَبْرًا", { pos: "P" })).toBe(true);
    expect(isContextDependentWord("خَلْقٍ", { glossVariantCount: 2 })).toBe(true);

    expect(isContextDependentWord("ٱلْمُبِينِ")).toBe(false);
    expect(isContextDependentWord("ٱلْعَنكَبُوتِ")).toBe(false);
    expect(isContextDependentWord("")).toBe(false);
  });

  it("builds verse-29:28 negative ما snippet with surrounding words", () => {
    const words28 = [
      { i: 1, ar: "وَلُوطًا" },
      { i: 2, ar: "إِذْ" },
      { i: 3, ar: "قَالَ" },
      { i: 4, ar: "لِقَوْمِهِۦٓ" },
      { i: 5, ar: "إِنَّكُمْ" },
      { i: 6, ar: "لَتَأْتُونَ" },
      { i: 7, ar: "ٱلْفَـٰحِشَةَ" },
      { i: 8, ar: "مَا" },
      { i: 9, ar: "سَبَقَكُم" },
      { i: 10, ar: "بِهَا" },
    ];
    const snip = buildWordContextSnippet(words28, 8);
    expect(snip).not.toBeNull();
    expect(snip!.beforeAr).toContain("ٱلْفَـٰحِشَةَ");
    expect(snip!.targetAr).toBe("مَا");
    expect(snip!.afterAr).toContain("سَبَقَكُم");
    expect(snip!.hasMoreBefore).toBe(true);
  });

  it("builds verse-29:4 exclamatory ما snippet at end of verse", () => {
    const words4 = [
      { i: 7, ar: "يَسْبِقُونَا" },
      { i: 8, ar: "سَآءَ" },
      { i: 9, ar: "مَا" },
      { i: 10, ar: "يَحْكُمُونَ" },
    ];
    const snip = buildWordContextSnippet(words4, 9);
    expect(snip).not.toBeNull();
    expect(snip!.beforeAr).toContain("سَآءَ");
    expect(snip!.targetAr).toBe("مَا");
    expect(snip!.afterAr).toBe("يَحْكُمُونَ");
    expect(snip!.hasMoreAfter).toBe(false);
  });

  it("expands window at verse start, verse end, and across short following particles", () => {
    const startWords = [
      { i: 1, ar: "مَا" },
      { i: 2, ar: "سَبَقَكُم" },
      { i: 3, ar: "بِهَا" },
    ];
    const startSnip = buildWordContextSnippet(startWords, 1);
    expect(startSnip).toEqual({
      beforeAr: "",
      targetAr: "مَا",
      afterAr: "سَبَقَكُم بِهَا",
      hasMoreBefore: false,
      hasMoreAfter: false,
    });

    const endWords = [
      { i: 1, ar: "يَعْلَمُ" },
      { i: 2, ar: "مَا" },
      { i: 3, ar: "تَصْنَعُونَ" },
    ];
    const endSnip = buildWordContextSnippet(endWords, 3);
    expect(endSnip).toEqual({
      beforeAr: "يَعْلَمُ مَا",
      targetAr: "تَصْنَعُونَ",
      afterAr: "",
      hasMoreBefore: false,
      hasMoreAfter: false,
    });

    const prepWords = [
      { i: 1, ar: "يَعْلَمُ" },
      { i: 2, ar: "مَا" },
      { i: 3, ar: "فِى" },
      { i: 4, ar: "ٱلسَّمَـٰوَٰتِ" },
    ];
    const prepSnip = buildWordContextSnippet(prepWords, 2);
    expect(prepSnip?.afterAr).toBe("فِى ٱلسَّمَـٰوَٰتِ");
    expect(prepSnip?.hasMoreAfter).toBe(false);

    expect(buildWordContextSnippet([{ i: 1, ar: "الٓمٓ" }], 1)).toBeNull();
  });

  it("extracts verse and wordIndex from wordId or targets", () => {
    expect(extractWordIdRef("w29_028_008")).toEqual({ verse: 28, wordIndex: 8 });
    expect(extractWordIdRef(undefined, ["s29:w:w29_028_008"])).toEqual({
      verse: 28,
      wordIndex: 8,
    });
    expect(extractWordIdRef(undefined, ["w:w28_004_002"])).toEqual({
      verse: 4,
      wordIndex: 2,
    });
    expect(extractWordIdRef("vt:29")).toBeNull();
  });
});
