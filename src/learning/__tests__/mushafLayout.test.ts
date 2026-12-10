import { describe, expect, it } from "vitest";
import {
  buildMushafPageLayout,
  computeFittedMushafFontSize,
  getJuzForPage,
  getPageSide,
  type MushafVerse,
} from "../mushafLayout";

describe("mushafLayout", () => {
  it("computes odd pages as right and even pages as left", () => {
    expect(getPageSide(385)).toBe("right");
    expect(getPageSide(386)).toBe("left");
    expect(getPageSide(395)).toBe("right");
    expect(getPageSide(396)).toBe("left");
  });

  it("maps Surah Al-Qasas pages 385-396 to Juz 20", () => {
    for (let p = 385; p <= 396; p++) {
      expect(getJuzForPage(p)).toBe(20);
    }
    expect(getJuzForPage(1)).toBe(1);
    expect(getJuzForPage(604)).toBe(30);
  });

  it("groups words by line number and places ayahEnd on endLine", () => {
    const verses: MushafVerse[] = [
      {
        n: 1,
        arText: "طسٓمٓ",
        fa: "طسم.",
        page: 385,
        endPage: 385,
        endLine: 10,
        words: [{ id: "w28_001_001", i: 1, ar: "طسٓمٓ", page: 385, line: 10 }],
      },
      {
        n: 2,
        arText: "تِلْكَ ءَايَٰتُ ٱلْكِتَٰبِ ٱلْمُبِينِ",
        fa: "آن آیات کتاب روشنگر است.",
        page: 385,
        endPage: 385,
        endLine: 10,
        words: [
          { id: "w28_002_001", i: 1, ar: "تِلْكَ", page: 385, line: 10 },
          { id: "w28_002_002", i: 2, ar: "ءَايَٰتُ", page: 385, line: 10 },
          { id: "w28_002_003", i: 3, ar: "ٱلْكِتَٰبِ", page: 385, line: 10 },
          { id: "w28_002_004", i: 4, ar: "ٱلْمُبِينِ", page: 385, line: 10 },
        ],
      },
      {
        n: 3,
        arText: "نَتْلُوا عَلَيْكَ مِن نَّبَإِ",
        fa: "...",
        page: 385,
        endPage: 385,
        endLine: 11,
        words: [
          { id: "w28_003_001", i: 1, ar: "نَتْلُوا", page: 385, line: 10 },
          { id: "w28_003_002", i: 2, ar: "عَلَيْكَ", page: 385, line: 10 },
          { id: "w28_003_003", i: 3, ar: "مِن", page: 385, line: 11 },
          { id: "w28_003_004", i: 4, ar: "نَّبَإِ", page: 385, line: 11 },
          { id: "w28_003_005", i: 5, ar: "مُوسَىٰ", page: 385, line: 11 },
          { id: "w28_003_006", i: 6, ar: "وَفِرْعَوْنَ", page: 385, line: 11 },
        ],
      },
    ];

    const layout = buildMushafPageLayout({
      verses,
      activeVerseNums: new Set([1, 2, 3]),
      targetPage: 385,
      half: "b",
      isFullPage: false,
      isSurahStart: true,
    });

    expect(layout.hasLineMetadata).toBe(true);
    expect(layout.pageNumber).toBe(385);
    expect(layout.pageSide).toBe("right");
    expect(layout.juzNumber).toBe(20);
    expect(layout.showSurahHeaderAboveLine).toBe(10);
    expect(layout.lines).toHaveLength(2);
    expect(layout.lines[0].lineNumber).toBe(10);
    expect(layout.lines[0].alignment).toBe("justify");
    expect(layout.lines[0].tokens.filter((t) => t.kind === "ayahEnd")).toHaveLength(2);
    expect(layout.lines[1].lineNumber).toBe(11);
    expect(layout.lines[1].tokens.some((t) => t.kind === "ayahEnd" && t.verse.n === 3)).toBe(true);
  });

  it("aligns boundary split lines in half-page mode", () => {
    const versesA: MushafVerse[] = [
      {
        n: 9,
        arText: "وَقَالَتِ ٱمْرَأَتُ فِرْعَوْنَ",
        fa: "...",
        page: 386,
        endPage: 386,
        endLine: 8,
        words: [
          { id: "w1", i: 1, ar: "وَقَالَتِ", page: 386, line: 7 },
          { id: "w2", i: 2, ar: "ٱمْرَأَتُ", page: 386, line: 7 },
          { id: "w3", i: 3, ar: "فِرْعَوْنَ", page: 386, line: 7 },
          { id: "w4", i: 4, ar: "قُرَّتُ", page: 386, line: 7 },
          { id: "w5", i: 5, ar: "عَيْنٍ", page: 386, line: 7 },
          { id: "w6", i: 6, ar: "لِّى", page: 386, line: 7 },
          { id: "w7", i: 7, ar: "وَلَكَ", page: 386, line: 8 },
        ],
      },
    ];
    const layoutA = buildMushafPageLayout({
      verses: versesA,
      activeVerseNums: new Set([9]),
      targetPage: 386,
      half: "a",
      isFullPage: false,
      isSurahStart: false,
    });
    expect(layoutA.lines[0].alignment).toBe("justify");
    expect(layoutA.lines[1].alignment).toBe("start");

    const versesB: MushafVerse[] = [
      {
        n: 10,
        arText: "وَأَصْبَحَ فُؤَادُ أُمِّ مُوسَىٰ",
        fa: "...",
        page: 386,
        endPage: 386,
        endLine: 9,
        words: [
          { id: "w10_1", i: 1, ar: "وَأَصْبَحَ", page: 386, line: 8 },
          { id: "w10_2", i: 2, ar: "فُؤَادُ", page: 386, line: 8 },
          { id: "w10_3", i: 3, ar: "أُمِّ", page: 386, line: 9 },
          { id: "w10_4", i: 4, ar: "مُوسَىٰ", page: 386, line: 9 },
          { id: "w10_5", i: 5, ar: "فَارِغًا", page: 386, line: 9 },
          { id: "w10_6", i: 6, ar: "إِن", page: 386, line: 9 },
          { id: "w10_7", i: 7, ar: "كَادَتْ", page: 386, line: 9 },
        ],
      },
    ];
    const layoutB = buildMushafPageLayout({
      verses: versesB,
      activeVerseNums: new Set([10]),
      targetPage: 386,
      half: "b",
      isFullPage: false,
      isSurahStart: false,
    });
    expect(layoutB.lines[0].alignment).toBe("end");
    expect(layoutB.lines[1].alignment).toBe("justify");
  });

  it("falls back cleanly when line metadata is missing", () => {
    const verses: MushafVerse[] = [
      {
        n: 1,
        arText: "قُلْ هُوَ ٱللَّهُ أَحَدٌ",
        fa: "...",
        words: [
          { id: "w1", i: 1, ar: "قُلْ" },
          { id: "w2", i: 2, ar: "هُوَ" },
        ],
      },
    ];
    const layout = buildMushafPageLayout({
      verses,
      activeVerseNums: new Set([1]),
      isFullPage: false,
      isSurahStart: true,
    });
    expect(layout.hasLineMetadata).toBe(false);
    expect(layout.lines).toEqual([]);
  });

  it("computeFittedMushafFontSize fits lines without shrinking when they already fit", () => {
    expect(computeFittedMushafFontSize(26, 360, 340)).toBe(26);
    expect(computeFittedMushafFontSize(26, 360, 360.4)).toBe(26);
  });

  it("computeFittedMushafFontSize shrinks proportionally when widest line overflows and clamps to minFontSize", () => {
    const fitted = computeFittedMushafFontSize(28, 300, 420);
    expect(fitted).toBeLessThan(28);
    expect(fitted).toBeGreaterThanOrEqual(10);
    expect(fitted * 2).toBe(Math.floor(fitted * 2));

    expect(computeFittedMushafFontSize(28, 100, 1000, 10)).toBe(10);
    expect(computeFittedMushafFontSize(0, 300, 400, 10)).toBe(10);
    expect(computeFittedMushafFontSize(24, 0, 400, 10)).toBe(24);
  });
});
