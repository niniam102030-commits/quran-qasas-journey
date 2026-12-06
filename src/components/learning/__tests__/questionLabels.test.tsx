import { describe, expect, it } from "vitest";
import { labelOption } from "../questionOptionLabel";
import {
  adaptPromptForNoVerseNumber,
  extractEndingPrefixFromWords,
  formatOpeningPrefix,
} from "../QuestionRenderer";

describe("question option labels", () => {
  it("renders word token text", () => {
    expect(labelOption({ id: "o1", words: ["موسى", "إلى", "المدين"] })).toBe("موسى إلى المدين");
  });

  it("renders a word range fallback with localized numbers", () => {
    expect(labelOption({ id: "o1", wordRange: { verse: 44, from: 9, to: 13 } })).toBe("آیه ۴۴، واژه‌های ۹ تا ۱۳");
  });

  it("uses resolved Arabic text when available", () => {
    expect(labelOption({ id: "o1", wordRange: { verse: 44, from: 9, to: 13 } }, { o1: "ٱلْأَمْرَ وَمَا" })).toBe("ٱلْأَمْرَ وَمَا");
  });

  it("falls back to fa when ar is an empty string", () => {
    expect(labelOption({ id: "r1", ar: "", fa: "آن سرزمین" })).toBe("آن سرزمین");
    expect(labelOption({ id: "r2", ar: "   ", fa: "پیشوایان مردم" })).toBe("پیشوایان مردم");
  });

  it("renders localized verse numbers from n field when num is absent", () => {
    expect(labelOption({ id: "l1", n: 24 })).toBe("۲۴");
  });

  it("renders wordsAr array as space-joined Arabic text", () => {
    expect(labelOption({ id: "o1", wordsAr: ["فَأَخَذْنَـٰهُ", "وَجُنُودَهُۥ"] })).toBe("فَأَخَذْنَـٰهُ وَجُنُودَهُۥ");
  });
});

describe("QuestionRenderer helpers for ayah opening & verseNumber goal", () => {
  const sampleWords = [
    { i: 1, ar: "تِلْكَ" },
    { i: 2, ar: "ءَايَـٰتُ" },
    { i: 3, ar: "ٱلْكِتَـٰبِ" },
    { i: 4, ar: "ٱلْمُبِينِ" },
  ];

  it("formatOpeningPrefix appends ellipsis once without duplicating", () => {
    expect(formatOpeningPrefix("تِلْكَ ءَايَـٰتُ")).toBe("تِلْكَ ءَايَـٰتُ …");
    expect(formatOpeningPrefix("تِلْكَ ءَايَـٰتُ …")).toBe("تِلْكَ ءَايَـٰتُ …");
    expect(formatOpeningPrefix("تِلْكَ ءَايَـٰتُ...")).toBe("تِلْكَ ءَايَـٰتُ...");
  });

  it("extractEndingPrefixFromWords slices opening words for hideLastWords", () => {
    expect(
      extractEndingPrefixFromWords(sampleWords, {
        stem: { hideLastWords: 2 },
        options: [],
        answer: "o1",
      }),
    ).toBe("تِلْكَ ءَايَـٰتُ …");
    expect(
      extractEndingPrefixFromWords(sampleWords, {
        stem: { hideLastWords: 4 },
        options: [],
        answer: "o1",
      }),
    ).toBeUndefined();
  });

  it("extractEndingPrefixFromWords falls back to wordRange or answer text", () => {
    expect(
      extractEndingPrefixFromWords(sampleWords, {
        stem: {},
        options: [{ id: "o1", wordRange: { verse: 2, from: 3, to: 4 } }],
        answer: "o1",
      }),
    ).toBe("تِلْكَ ءَايَـٰتُ …");
    expect(
      extractEndingPrefixFromWords(sampleWords, {
        stem: {},
        options: [{ id: "o1", ar: "ٱلْكِتَـٰبِ ٱلْمُبِينِ" }],
        answer: "o1",
      }),
    ).toBe("تِلْكَ ءَايَـٰتُ …");
  });

  it("adaptPromptForNoVerseNumber removes ayah numbers cleanly", () => {
    expect(adaptPromptForNoVerseNumber("پایان درست آیه ۷ سوره قصص کدام گزینه است؟", "ENDING_CHOICE", true)).toBe(
      "بخش پایانی این آیه کدام است؟",
    );
    expect(adaptPromptForNoVerseNumber("معنای دقیق واژه «ٱلْمُبِينِ» در آیه ۲ چیست؟", "WORD_AR_TO_FA", false)).toBe(
      "معنای دقیق واژه «ٱلْمُبِينِ» در این آیه چیست؟",
    );
  });
});
