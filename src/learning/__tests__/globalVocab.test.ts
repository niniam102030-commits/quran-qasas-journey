import { describe, expect, it } from "vitest";
import type { StoredCard } from "../../learning/cardScheduler";
import {
  isGloballyMastered,
  normalizeVocabKey,
  prioritizeUnmasteredStage1Questions,
  seedGlobalVocabKnown,
  updateGlobalVocabRecord,
  type GlobalVocabRecord,
} from "../globalVocab";
import { selectPrescreenWords, type PrescreenWord } from "../vocabPrescreen";

describe("globalVocab (cross-surah vocabulary mastery)", () => {
  it("accumulates mastery across surahs for shared normalized words", () => {
    const key = normalizeVocabKey("ٱلَّذِينَ");
    expect(key).toBe(normalizeVocabKey("الذين"));

    const t1 = new Date("2026-12-01T10:00:00Z");
    let rec = updateGlobalVocabRecord(undefined, {
      arNorm: key,
      correct: true,
      surah: 28,
      now: t1,
      cardStability: 3,
    });
    expect(rec.surahsSeen).toEqual([28]);
    expect(isGloballyMastered(rec, t1.getTime())).toBe(false);

    const t2 = new Date("2026-12-02T10:00:00Z");
    rec = updateGlobalVocabRecord(rec, {
      arNorm: key,
      correct: true,
      surah: 29,
      now: t2,
      cardStability: 6,
    });
    expect(rec.surahsSeen).toEqual([28, 29]);
    expect(rec.reps).toBe(2);
    expect(rec.correct).toBe(2);
    expect(rec.stability).toBeGreaterThanOrEqual(5);
    expect(isGloballyMastered(rec, t2.getTime())).toBe(true);
  });

  it("prioritizes unmastered Stage 1 questions and falls back cleanly if all are mastered", () => {
    const now = Date.now();
    const masteredKey = normalizeVocabKey("ٱلَّذِينَ");
    const globalMap: Record<string, GlobalVocabRecord> = {
      [masteredKey]: seedGlobalVocabKnown(undefined, { arNorm: masteredKey, surah: 28 }),
    };

    const qs = [
      { id: "q_mastered", targets: ["w:29:w29_001_001"], stem: { wordId: "w29_001_001", ar: "ٱلَّذِينَ" } },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `q_new_${i}`,
        targets: [`w:29:w29_002_00${i + 1}`],
        stem: { wordId: `w29_002_00${i + 1}`, ar: `كَلِمَة${i}` },
      })),
    ];

    const filtered = prioritizeUnmasteredStage1Questions(qs, globalMap, new Map(), now, 6);
    expect(filtered.map((q) => q.id)).not.toContain("q_mastered");
    expect(filtered.length).toBe(6);

    // وقتی تعداد سؤالات تسلط‌نیافته کمتر از minKeep باشد، با سؤالات تسلط‌یافته تکمیل می‌شود
    const small = prioritizeUnmasteredStage1Questions(qs.slice(0, 3), globalMap, new Map(), now, 4);
    expect(small.length).toBe(3);
  });

  it("skips globally mastered words in VocabPrescreen across surahs", () => {
    const masteredKey = normalizeVocabKey("ٱلَّذِينَ");
    const globalMap: Record<string, GlobalVocabRecord> = {
      [masteredKey]: seedGlobalVocabKnown(undefined, { arNorm: masteredKey, surah: 28 }),
    };
    const words: PrescreenWord[] = [
      { wordId: "w29_003_003", ar: "ٱلَّذِينَ", gloss: "کسانی که", meaningFa: "کسانی که", hard: false, verse: 3 },
      { wordId: "w29_002_010", ar: "يُفْتَنُونَ", gloss: "آزمایش می‌شوند", meaningFa: "آزمایش می‌شوند", hard: true, verse: 2 },
    ];
    const selected = selectPrescreenWords(words, new Map<string, StoredCard>(), 24, 29, globalMap);
    expect(selected.map((w) => w.wordId)).toEqual(["w29_002_010"]);
  });
});
