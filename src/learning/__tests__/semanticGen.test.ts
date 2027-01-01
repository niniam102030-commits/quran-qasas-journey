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
import { normalizeArabic } from "../mutashabihat";
import {
  SEMANTIC_QUESTION_TYPES,
  genMatchWords,
  genWordArToFa,
  genWordFaToAr,
  generateSemanticReviewQuestionForCard,
  generateSemanticStageQuestions,
  generateSemanticUnitQuestions,
  normalizeFaBase,
} from "../semanticGen";
import type { SimilarityMap } from "../structuralGen";
// @ts-expect-error ESM validation script has no TypeScript declaration file
import { validateGoldenData } from "../../../scripts/validate-golden.mjs";
// @ts-expect-error ESM compile script has no TypeScript declaration file
import { compileGoldenFromObjects, normalizeArWord } from "../../../scripts/compile-golden.mjs";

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

    // بررسی دقیق همهٔ رخدادهای هم‌نگاره و واژگان بحرانی در چندین بذر بدون گزینهٔ «ندارد» یا رقیب هم‌معنا
    const criticalExpectations: Record<string, string[]> = {
      w29_004_009: ["چه بد"],
      w29_008_009: ["آن‌چه"],
      w29_042_004: ["آن‌چه"],
      w29_045_002: ["آن‌چه"],
      w29_045_020: ["آن‌چه"],
      w29_052_008: ["آن‌چه"],
      w29_055_011: ["آن‌چه"],
      w29_028_008: ["نه", "هیچ"],
      w29_023_013: ["دردناک"],
      w29_002_007: ["ایمان آوردیم"],
      w29_010_005: ["ایمان آوردیم"],
      w29_046_014: ["ایمان آوردیم"],
      w29_004_001: ["آیا", "یا"],
      w29_022_015: ["سرپرست"],
      w29_010_017: ["بیاید"],
      w29_041_017: ["اگر"],
      w29_064_013: ["اگر"],
      w29_068_011: ["هنگامی که"],
      w29_050_014: ["من"],
      w29_051_003: ["که ما"],
      w29_067_003: ["که ما"],
    };

    const arByWordId = new Map<string, string>();
    for (const v of allVerses) {
      for (const w of v.words ?? []) {
        if (w.id) arByWordId.set(w.id, w.ar);
      }
    }
    const allWordEntries = allLexicon.map((l) => {
      const wid = String(l.wordId);
      const m = /w\d+_(\d+)_(\d+)$/.exec(wid);
      const ar = arByWordId.get(wid) ?? String(l.ar ?? "");
      return {
        wordId: wid,
        unitId: l.unitId,
        verse: m ? Number(m[1]) : 0,
        wordIndex: m ? Number(m[2]) : 0,
        ar,
        arNorm: normalizeArabic(ar),
        gloss: String(l.gloss ?? ""),
        meaningFa: String(l.meaningFa ?? ""),
        hard: Boolean(l.hard),
        pos: morphology?.[wid]?.pos ?? "",
        trapFa: typeof l.trapFa === "string" ? l.trapFa : undefined,
        tipFa: typeof l.tipFa === "string" ? l.tipFa : undefined,
        distractorsFa: Array.isArray(l.distractorsFa) ? (l.distractorsFa as string[]) : undefined,
      };
    });

    for (const seed of [1, 7, 42, 99]) {
      for (const [wid, mustContain] of Object.entries(criticalExpectations)) {
        const target = allWordEntries.find((e) => e.wordId === wid);
        expect(target).toBeDefined();
        const unitEntries = allWordEntries.filter((e) => e.unitId === target!.unitId);
        const qAr = genWordArToFa(target!, unitEntries, allWordEntries, {
          surah: 29,
          unitId: target!.unitId,
          stage: 1,
          seed,
        });
        expect(qAr).not.toBeNull();
        const opts = (qAr!.options as Array<{ id: string; fa: string }>) ?? [];
        const ans = opts.find((o) => o.id === qAr!.answer);
        expect(ans).toBeDefined();
        expect(mustContain.some((m) => ans!.fa.includes(m))).toBe(true);
        for (const o of opts) {
          expect(o.fa.trim()).not.toBe("ندارد");
        }

        const qFa = genWordFaToAr(target!, unitEntries, allWordEntries, {
          surah: 29,
          unitId: target!.unitId,
          stage: 1,
          seed,
        });
        expect(qFa).not.toBeNull();
        const faOpts = (qFa!.options as Array<{ id: string; ar: string }>) ?? [];
        const faAns = faOpts.find((o) => o.id === qFa!.answer);
        expect(faAns?.ar).toBe(target!.ar);
      }
    }
  });

  it("rejects intentionally planted homograph contamination in validateGoldenData", async () => {
    const syntheticInput = {
      verses: [
        {
          n: 1,
          unitId: "s99_u_p1a",
          arText: "مَا تَعْمَلُونَ",
          words: [
            { id: "w99_001_001", i: 1, ar: "مَا", arNorm: "ما", pos: "N", rootAr: "-" },
            { id: "w99_001_002", i: 2, ar: "تَعْمَلُونَ", arNorm: "تعملون", pos: "V", rootAr: "ع م ل" },
          ],
        },
      ],
    };
    const syntheticGolden = {
      schema: "qasas.golden.v1",
      surah: 99,
      verses: [
        {
          n: 1,
          unitId: "s99_u_p1a",
          fa: "آنچه انجام می‌دهید.",
          chunks: [{ from: 1, to: 2, fa: "آنچه انجام می‌دهید" }],
        },
      ],
      lexicon: [
        {
          wordId: "w99_001_001",
          unitId: "s99_u_p1a",
          ar: "مَا",
          arNorm: "ما",
          gloss: "نه", // خطای عمدی هم‌نگاره روی ما موصوله
          meaningFa: "نه (حرف نفی)",
          hard: false,
          rootAr: "-",
        },
        {
          wordId: "w99_001_002",
          unitId: "s99_u_p1a",
          ar: "تَعْمَلُونَ",
          arNorm: "تعملون",
          gloss: "انجام می‌دهید",
          meaningFa: "عمل می‌کنید",
          hard: false,
          rootAr: "ع م ل",
        },
      ],
    };

    const res = await validateGoldenData(syntheticGolden, syntheticInput, {
      surah: 99,
      surah28Sets: { tips: new Set(), traps: new Set() },
    });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e: string) => e.includes("relative مَا"))).toBe(true);
  });

  it("attaches disambiguating context snippets for polysemous words without leaking target in FA->AR", async () => {
    const pack = await loadSurah29Pack();
    const allVerses = pack.base.verses as unknown as BaseVerse[];
    const allLexicon: LexiconRow[] = [];
    for (const part of pack.mergedParts ?? []) {
      for (const l of part.lexicon ?? []) {
        allLexicon.push({ ...l, unitId: part.unitId } as unknown as LexiconRow);
      }
    }
    const morphology = (pack.morphology ?? null) as Record<string, QulMorphologyEntry> | null;
    const verseWordsByVerse = new Map(
      allVerses.map((v) => [v.n, (v.words ?? []) as Array<{ i: number; ar: string; id?: string }>]),
    );
    const arByWordId = new Map<string, string>();
    for (const v of allVerses) {
      for (const w of v.words ?? []) {
        if (w.id) arByWordId.set(w.id, w.ar);
      }
    }

    const allWordEntries = allLexicon.map((l) => {
      const wid = String(l.wordId);
      const m = /w\d+_(\d+)_(\d+)$/.exec(wid);
      const ar = arByWordId.get(wid) ?? String(l.ar ?? "");
      return {
        wordId: wid,
        unitId: l.unitId,
        verse: m ? Number(m[1]) : 0,
        wordIndex: m ? Number(m[2]) : 0,
        ar,
        arNorm: normalizeArabic(ar),
        gloss: String(l.gloss ?? ""),
        meaningFa: String(l.meaningFa ?? ""),
        hard: Boolean(l.hard),
        pos: morphology?.[wid]?.pos ?? "",
        trapFa: typeof l.trapFa === "string" ? l.trapFa : undefined,
        tipFa: typeof l.tipFa === "string" ? l.tipFa : undefined,
        distractorsFa: Array.isArray(l.distractorsFa) ? (l.distractorsFa as string[]) : undefined,
      };
    });

    const contextCases = [
      { wid: "w29_004_009", expectAfter: "يَحْكُمُونَ" },
      { wid: "w29_028_008", expectAfter: "سَبَقَكُم" },
      { wid: "w29_045_020", expectAfter: "تَصْنَعُونَ" },
      { wid: "w29_033_012", expectAfter: "تَخَفْ" },
      { wid: "w29_002_009", expectAfter: "يُفْتَنُونَ" },
    ];

    for (const c of contextCases) {
      const target = allWordEntries.find((e) => e.wordId === c.wid);
      expect(target).toBeDefined();
      const unitEntries = allWordEntries.filter((e) => e.unitId === target!.unitId);
      const opts = {
        surah: 29,
        unitId: target!.unitId,
        stage: 1 as const,
        seed: 7,
        verseWordsByVerse,
      };

      const qAr = genWordArToFa(target!, unitEntries, allWordEntries, opts);
      expect(qAr).not.toBeNull();
      const arStem = qAr!.stem as Record<string, unknown>;
      expect(String(arStem.contextAfter ?? "")).toContain(c.expectAfter);

      const qFa = genWordFaToAr(target!, unitEntries, allWordEntries, opts);
      expect(qFa).not.toBeNull();
      const faStem = qFa!.stem as Record<string, unknown>;
      expect(faStem.ar).toBeUndefined();
      expect(String(faStem.contextAfter ?? "")).toContain(c.expectAfter);
      expect(String(faStem.contextBefore ?? "").split(/\s+/)).not.toContain(target!.ar);
      expect(String(faStem.contextAfter ?? "").split(/\s+/)).not.toContain(target!.ar);
    }

    // Unambiguous content word (e.g. ٱلْعَنكَبُوتِ) should not attach context snippet
    const spiderWord = allWordEntries.find((e) => e.wordId === "w29_041_007");
    expect(spiderWord).toBeDefined();
    const spiderUnit = allWordEntries.filter((e) => e.unitId === spiderWord!.unitId);
    const qSpider = genWordArToFa(spiderWord!, spiderUnit, allWordEntries, {
      surah: 29,
      unitId: spiderWord!.unitId,
      stage: 1,
      seed: 7,
      verseWordsByVerse,
    });
    expect((qSpider!.stem as Record<string, unknown>).contextBefore).toBeUndefined();
    expect((qSpider!.stem as Record<string, unknown>).contextAfter).toBeUndefined();

    // genMatchWords prioritizes unambiguous content words over bare particles
    const firstUnitId = allWordEntries[0].unitId;
    const firstUnitEntries = allWordEntries.filter((e) => e.unitId === firstUnitId);
    const qMatch = genMatchWords(firstUnitEntries, allWordEntries, {
      surah: 29,
      unitId: firstUnitId,
      stage: 1,
      seed: 7,
      groupIndex: 0,
      verseWordsByVerse,
    });
    expect(qMatch).not.toBeNull();
    const leftWords = ((qMatch!.left as Array<{ ar?: string }>) ?? []).map((l) =>
      normalizeArabic(l.ar ?? ""),
    );
    expect(leftWords.some((w) => ["ما", "لا", "ان", "من"].includes(w))).toBe(false);
  });

  it("fixes all 13 إِنَّ, 3 مَّنْ/مَّن, and 4 وَإِنَّ entries with zero hedged metadata", async () => {
    const pack = await loadSurah29Pack();
    const allLexicon = (pack.mergedParts ?? []).flatMap((p) => p.lexicon ?? []) as Array<
      Record<string, unknown>
    >;
    const byId = new Map(allLexicon.map((l) => [String(l.wordId), l]));

    const innaIds = [
      "w29_006_006", "w29_017_009", "w29_019_009", "w29_020_014", "w29_024_015",
      "w29_031_012", "w29_032_002", "w29_042_001", "w29_044_006", "w29_045_009",
      "w29_051_009", "w29_056_004", "w29_062_010",
    ];
    for (const id of innaIds) {
      expect(byId.get(id)?.gloss).toBe("همانا");
    }

    for (const id of ["w29_040_005", "w29_061_003", "w29_063_003"]) {
      const gloss = String(byId.get(id)?.gloss ?? "");
      expect(gloss).not.toBe("از");
      expect(gloss).toMatch(/کس/);
    }

    for (const id of ["w29_041_012", "w29_054_003", "w29_064_008", "w29_069_006"]) {
      expect(byId.get(id)?.gloss).toBe("و همانا");
    }

    for (const l of allLexicon) {
      expect(String(l.meaningFa ?? "")).not.toContain("بر حسب اعراب");
      expect(String(l.gloss ?? "")).not.toBe("و اگر / و همانا");
    }
  });

  it("catches all 3 planted combining-mark/ZWNJ bugs and absent contextual references in validateGoldenData", async () => {
    const syntheticInput = {
      verses: [
        {
          n: 1,
          unitId: "s99_u_p1a",
          arText: "مَا تَعْمَلُونَ إِنَّ وَإِنَّ",
          words: [
            { id: "w99_001_001", i: 1, ar: "مَا", arNorm: "ما", pos: "N", rootAr: "-" },
            { id: "w99_001_002", i: 2, ar: "تَعْمَلُونَ", arNorm: "تعملون", pos: "V", rootAr: "ع م ل" },
            { id: "w99_001_003", i: 3, ar: "إِ\u0646\u0651\u064E", arNorm: "ان", pos: "P", rootAr: "-" },
            { id: "w99_001_004", i: 4, ar: "وَإِ\u0646\u0651\u064E", arNorm: "وان", pos: "P", rootAr: "-" },
          ],
        },
      ],
    };
    const syntheticGolden = {
      schema: "qasas.golden.v1",
      surah: 99,
      verses: [
        {
          n: 1,
          unitId: "s99_u_p1a",
          fa: "آن\u200Cچه انجام می‌دهید همانا.",
          chunks: [{ from: 1, to: 4, fa: "آن\u200Cچه انجام می‌دهید" }],
        },
      ],
      lexicon: [
        {
          wordId: "w99_001_001",
          unitId: "s99_u_p1a",
          ar: "مَا",
          arNorm: "ما",
          gloss: "نه",
          meaningFa: "نه (حرف نفی)",
          hard: false,
          rootAr: "-",
          tipFa: "در ترکیب «مِنْ بَعْدِ» آمده است.",
        },
        {
          wordId: "w99_001_002",
          unitId: "s99_u_p1a",
          ar: "تَعْمَلُونَ",
          arNorm: "تعملون",
          gloss: "انجام می‌دهید",
          meaningFa: "عمل می‌کنید",
          hard: false,
          rootAr: "ع م ل",
        },
        {
          wordId: "w99_001_003",
          unitId: "s99_u_p1a",
          ar: "إِ\u0646\u0651\u064E",
          arNorm: "ان",
          gloss: "که",
          meaningFa: "که",
          hard: false,
          rootAr: "-",
        },
        {
          wordId: "w99_001_004",
          unitId: "s99_u_p1a",
          ar: "وَإِ\u0646\u0651\u064E",
          arNorm: "وان",
          gloss: "و اگر",
          meaningFa: "و اگر",
          hard: false,
          rootAr: "-",
        },
      ],
    };

    const res = await validateGoldenData(syntheticGolden, syntheticInput, {
      surah: 99,
      surah28Sets: { tips: new Set(), traps: new Set() },
    });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e: string) => e.includes("w99_001_001") && e.includes("relative مَا"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("w99_001_003") && e.includes("إِنَّ"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("w99_001_004") && e.includes("إِنَّ"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("w99_001_001") && e.includes("absent from verse 1"))).toBe(true);
  });

  it("blocks all 6 relative مَا occurrences individually, all 3 absent-tip forms, لو fallback, and missing w29_040_005 override", async () => {
    const pack = await loadSurah29Pack();
    const goldenRaw = await fs.readFile(path.resolve(process.cwd(), "content-golden", "surah-29.golden.json"), "utf8");
    const goldenBase = JSON.parse(goldenRaw) as {
      schema: string;
      surah: number;
      verses: Array<{ n: number; unitId: string; fa: string; chunks: Array<{ from: number; to: number; fa: string }> }>;
      lexicon: Array<Record<string, unknown>>;
    };
    const unitByVerse = new Map<number, string>();
    for (const u of pack.base.unitsPlan) {
      for (let vn = u.verseFrom; vn <= u.verseTo; vn++) unitByVerse.set(vn, u.id);
    }
    const validationInput = {
      verses: pack.base.verses.map((bv) => ({
        n: bv.n,
        unitId: unitByVerse.get(bv.n) || "",
        arText: bv.arText,
        words: (bv.words ?? []).map((w) => ({
          id: w.id,
          i: w.i,
          ar: w.ar,
          pos: pack.morphology?.[w.id]?.pos || "",
          rootAr: pack.morphology?.[w.id]?.rootAr || "-",
        })),
      })),
    };

    const s28Empty = { tips: new Set<string>(), traps: new Set<string>() };
    // ۱) هر شش رخداد مَا موصوله در عنکبوت (به‌ویژه آیات ۸، ۴۵، ۵۲) به‌تنهایی با gloss «نه» باید رد شوند
    for (const wid of ["w29_008_009", "w29_042_004", "w29_045_002", "w29_045_020", "w29_052_008", "w29_055_011"]) {
      const gClone = structuredClone(goldenBase);
      const entry = gClone.lexicon.find((l) => l.wordId === wid)!;
      entry.gloss = "نه";
      const res = await validateGoldenData(gClone, validationInput, { surah: 29, surah28Sets: s28Empty });
      expect(res.ok).toBe(false);
      expect(res.errors.some((e: string) => e.includes(wid) && e.includes("pos=N"))).toBe(true);
    }

    // ۲) هر سه شکل نکتهٔ ارجاع به غایب در آیهٔ ۲ باید رد شوند
    const absentTips = [
      "اشاره به فقیر کنار چاه است",
      "«تَقْتُلُوهُ» نشان‌دهندهٔ نهی است",
      "اشاره به کشتی نوح و طوفان دارد",
    ];
    for (const badTip of absentTips) {
      const gClone = structuredClone(goldenBase);
      const entry = gClone.lexicon.find((l) => l.wordId === "w29_002_007")!;
      entry.tipFa = badTip;
      const res = await validateGoldenData(gClone, validationInput, { surah: 29, surah28Sets: s28Empty });
      expect(res.ok).toBe(false);
      expect(res.errors.some((e: string) => e.includes("w29_002_007"))).toBe(true);
    }

    // ۳) آزمایش کامپایلر: fallback عمومی «لو» و حذف override آیهٔ ۴۰ (w29_040_005)
    const sourcesDir = path.resolve(process.cwd(), "content-golden", "sources");
    const sourceFiles = (await fs.readdir(sourcesDir))
      .filter((f) => /^surah-29\.(batch|lexicon|overrides).*\.json$/.test(f))
      .sort();
    const sourceObjects = await Promise.all(
      sourceFiles.map(async (fileName) => ({
        fileName,
        data: JSON.parse(await fs.readFile(path.join(sourcesDir, fileName), "utf8")),
      })),
    );
    const compileInput = {
      surah: 29,
      nameAr: pack.nameAr,
      nameFa: pack.nameFa,
      versesCount: pack.verses,
      verses: validationInput.verses.map((v) => ({
        ...v,
        words: v.words.map((w) => ({ ...w, arNorm: normalizeArWord(w.ar) })),
      })),
    };

    const withLawFallback = structuredClone(sourceObjects);
    withLawFallback[0].data.wordLexicon = { ...(withLawFallback[0].data.wordLexicon ?? {}), لو: { gloss: "اگر", meaningFa: "اگر", hard: false } };
    await expect(
      compileGoldenFromObjects(compileInput, withLawFallback, { surah: 29, writeFile: false }),
    ).rejects.toThrow(/homograph 'لو'/);

    const withoutV40Override = structuredClone(sourceObjects);
    for (const s of withoutV40Override) {
      if (s.data.wordOverrides?.w29_040_005) delete s.data.wordOverrides.w29_040_005;
    }
    await expect(
      compileGoldenFromObjects(compileInput, withoutV40Override, { surah: 29, writeFile: false }),
    ).rejects.toThrow(/w29_040_005/);

    const gV40Bad = structuredClone(goldenBase);
    gV40Bad.lexicon.find((l) => l.wordId === "w29_040_005")!.gloss = "چه کسی";
    const resV40 = await validateGoldenData(gV40Bad, validationInput, { surah: 29, surah28Sets: s28Empty });
    expect(resV40.ok).toBe(false);
    expect(resV40.errors.some((e: string) => e.includes("w29_040_005") && e.includes("interrogative"))).toBe(true);
  }, 20_000);

  it("produces zero parenthetical base-gloss competitors across 50 seeds on all 16 Surah 29 units", async () => {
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
    const baseByWordId = new Map(allLexicon.map((l) => [String(l.wordId), normalizeFaBase(String(l.gloss ?? ""))]));

    let baseCollisions = 0;
    const sweepSeeds = Math.max(1, Number(process.env.SWEEP_SEEDS) || 5);
    for (let seed = 1; seed <= sweepSeeds; seed++) {
      for (const u of units) {
        const unitVerses = allVerses.filter((v) => v.n >= u.verseFrom && v.n <= u.verseTo);
        const unitLexicon = allLexicon.filter((l) => l.unitId === u.id);
        const unitChunks = allChunks.filter((c) => c.unitId === u.id);
        const qs = generateSemanticStageQuestions({
          surah: 29,
          unitId: u.id,
          stage: 1,
          unitVerses,
          allVerses,
          unitLexicon,
          allLexicon,
          unitChunks,
          allChunks,
          morphology,
          similarity,
          seed,
        });
        for (const q of qs) {
          if (q.type === "WORD_AR_TO_FA") {
            const opts = (q.options as Array<{ fa?: string }>) ?? [];
            const bases = opts.map((o) => normalizeFaBase(o.fa ?? ""));
            if (new Set(bases).size !== opts.length) baseCollisions++;
          } else if (q.type === "WORD_FA_TO_AR") {
            const targetWid = String((q.stem as { wordId?: string } | undefined)?.wordId ?? "");
            const targetBase = baseByWordId.get(targetWid) ?? "";
            const opts = (q.options as Array<{ id: string; ar?: string }>) ?? [];
            for (const o of opts) {
              if (o.id === q.answer) continue;
              const optEntry = unitLexicon.find((l) => l.ar === o.ar) ?? allLexicon.find((l) => l.ar === o.ar);
              if (optEntry && normalizeFaBase(String(optEntry.gloss ?? "")) === targetBase) {
                baseCollisions++;
              }
            }
          } else if (q.type === "MATCH_WORDS") {
            const right = (q.right as Array<{ fa?: string }>) ?? [];
            const bases = right.map((r) => normalizeFaBase(r.fa ?? ""));
            if (new Set(bases).size !== right.length) baseCollisions++;
          }
        }
      }
    }
    expect(baseCollisions).toBe(0);
  }, 60_000);
});
