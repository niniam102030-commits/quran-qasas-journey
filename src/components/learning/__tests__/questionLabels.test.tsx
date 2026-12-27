import { describe, expect, it } from "vitest";
import { labelOption } from "../questionOptionLabel";
import {
  adaptPromptForNoVerseNumber,
  extractEndingPrefixFromWords,
  formatOpeningPrefix,
} from "../QuestionRenderer";
import { buildClearQuestionPrompt, humanizeExplanationFa } from "../questionPrompt";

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
      "پایان درست این آیه کدام است؟",
    );
    expect(adaptPromptForNoVerseNumber("معنای دقیق واژه «ٱلْمُبِينِ» در آیه ۲ چیست؟", "WORD_AR_TO_FA", false)).toBe(
      "معنای دقیق واژه «ٱلْمُبِينِ» در این آیه چیست؟",
    );
  });

  it("buildClearQuestionPrompt produces short, natural Persian prompts across question types", () => {
    expect(
      buildClearQuestionPrompt({
        id: "q1",
        type: "CLOZE_AR",
        shape: "cloze",
        promptFa: "کلمه جاافتاده در آیه ۲ را از بانک کلمات انتخاب کنید (پوشش محو ۲۵٪):",
        gapCount: 1,
        verseNumberEnabled: true,
      }),
    ).toBe("کلمهٔ جاافتادهٔ این آیه را انتخاب کن");

    expect(
      buildClearQuestionPrompt({
        id: "q2",
        type: "MUTASHABIH_SPOT",
        shape: "choice",
        promptFa: "کدام گزینه متن کاملاً صحیح و منطبق با مصحف برای آیه ۲ سوره قصص است؟",
        verseNumberEnabled: true,
      }),
    ).toBe("کدام گزینه دقیقاً مطابق متن قرآن است؟");

    expect(
      buildClearQuestionPrompt({
        id: "q3",
        type: "WORD_AR_TO_FA",
        shape: "choice",
        promptFa: "معنای دقیق واژه «ٱلْمُبِينِ» در آیه ۲ بر اساس ترجمه دقیق کدام است؟",
        framedAr: "ٱلْمُبِينِ",
        verseNumberEnabled: true,
      }),
    ).toBe("معنای این کلمه چیست؟");

    expect(
      buildClearQuestionPrompt({
        id: "q4",
        type: "WORD_FA_TO_AR",
        shape: "choice",
        promptFa: "کدام فعل مضارع در آیه ۴ به معنای «ناتوان و زبون گرفت» به کار رفته است؟",
        hasFramedFa: true,
        verseNumberEnabled: true,
      }),
    ).toBe("کدام کلمهٔ قرآنی این معنا را دارد؟");

    expect(
      buildClearQuestionPrompt({
        id: "q5",
        type: "NUMBER_TO_VERSE_START",
        shape: "choice",
        promptFa: "مطلع (آغاز) آیه ۳ سوره قصص کدام گزینه است؟",
        stem: { verse: 3 },
        verseNumberEnabled: true,
      }),
    ).toBe("آیهٔ ۳ چگونه آغاز می‌شود؟");

    expect(
      buildClearQuestionPrompt({
        id: "exam:irab:28:4:2",
        type: "ENDING_CHOICE",
        shape: "choice",
        verseNumberEnabled: true,
      }),
    ).toBe("حرکت آخر کلمهٔ داخل « » هنگام خواندن پیوسته کدام است؟");

    expect(
      buildClearQuestionPrompt({
        id: "q_ctx_ar",
        type: "WORD_AR_TO_FA",
        shape: "choice",
        framedAr: "مَا",
        hasWordContext: true,
        verseNumberEnabled: true,
      }),
    ).toBe("معنای کلمهٔ مشخص‌شده در عبارت زیر چیست؟");

    expect(
      buildClearQuestionPrompt({
        id: "q_ctx_fa",
        type: "WORD_FA_TO_AR",
        shape: "choice",
        hasFramedFa: true,
        hasWordContext: true,
        verseNumberEnabled: true,
      }),
    ).toBe("کدام کلمه در جای خالیِ عبارت زیر این معنا را دارد؟");
  });

  it("humanizeExplanationFa cleans awkward find-and-replace translation artifacts", () => {
    expect(
      humanizeExplanationFa("در ترجمه دقیق، «ٱلْكِتَٰبِ ٱلْمُبِينِ» به «کتاب روشنگر است.» ترجمه شده است."),
    ).toBe("در ترجمه، «ٱلْكِتَٰبِ ٱلْمُبِينِ» به «کتاب روشنگر است.» ترجمه شده است.");
    expect(
      humanizeExplanationFa("«عَلَا» فعل ماضی است و ترجمه دقیق آن را «سرکشی کرد» ترجمه کرده‌اند."),
    ).toBe("«عَلَا» فعل ماضی است و به معنای «سرکشی کرد» ترجمه شده است.");
  });
});
