// src/learning/mushafLayout.ts
// موتور صفحه‌بندی ۱۵ سطری مصحف مدینه (چیدمان دقیق کلمه‌به‌کلمه و سطربه‌سطر برای حافظهٔ تصویری)

export interface MushafWord {
  id: string;
  i: number;
  ar: string;
  page?: number;
  line?: number;
}

export interface MushafVerse {
  n: number;
  arText: string;
  fa: string;
  page?: number;
  endPage?: number;
  endLine?: number;
  words: MushafWord[];
}

export type MushafToken =
  | {
      kind: "word";
      verse: MushafVerse;
      word: MushafWord;
      wordIdxInVerse: number;
      inActiveUnit: boolean;
    }
  | {
      kind: "ayahEnd";
      verse: MushafVerse;
      inActiveUnit: boolean;
    };

export type MushafLineAlignment = "justify" | "start" | "end" | "center";

export interface MushafLine {
  lineNumber: number;
  tokens: MushafToken[];
  alignment: MushafLineAlignment;
}

export interface MushafPageLayout {
  hasLineMetadata: boolean;
  pageNumber: number | null;
  pageSide: "right" | "left" | null;
  juzNumber: number | null;
  lines: MushafLine[];
  showSurahHeaderAboveLine: number | null;
}

const JUZ_START_PAGES: readonly number[] = [
  1, 22, 42, 62, 82, 102, 121, 142, 162, 182,
  201, 222, 242, 262, 282, 302, 322, 342, 362, 382,
  402, 422, 442, 462, 482, 502, 522, 542, 562, 582,
];

export function getPageSide(page: number): "right" | "left" {
  return page % 2 === 1 ? "right" : "left";
}

export function getJuzForPage(page: number): number {
  let juz = 1;
  for (let i = 0; i < JUZ_START_PAGES.length; i++) {
    if (page >= JUZ_START_PAGES[i]) juz = i + 1;
    else break;
  }
  return juz;
}

export function buildMushafPageLayout(params: {
  verses: MushafVerse[];
  activeVerseNums: Set<number>;
  targetPage?: number | null;
  half?: "a" | "b" | null;
  isFullPage: boolean;
  isSurahStart: boolean;
}): MushafPageLayout {
  const { verses, activeVerseNums, targetPage = null, half = null, isFullPage, isSurahStart } = params;
  const sortedVerses = [...verses].sort((a, b) => a.n - b.n);

  const firstWord = sortedVerses.flatMap((v) => v.words).find((w) => typeof w.line === "number");
  const resolvedPage =
    targetPage ??
    (typeof firstWord?.page === "number" ? firstWord.page : null) ??
    (typeof sortedVerses[0]?.page === "number" ? sortedVerses[0].page : null);

  if (!firstWord) {
    return {
      hasLineMetadata: false,
      pageNumber: resolvedPage,
      pageSide: resolvedPage ? getPageSide(resolvedPage) : null,
      juzNumber: resolvedPage ? getJuzForPage(resolvedPage) : null,
      lines: [],
      showSurahHeaderAboveLine: null,
    };
  }

  const lineMap = new Map<number, MushafToken[]>();
  const pushToken = (lineNum: number, token: MushafToken) => {
    const arr = lineMap.get(lineNum);
    if (arr) arr.push(token);
    else lineMap.set(lineNum, [token]);
  };

  for (const verse of sortedVerses) {
    const inActiveUnit = activeVerseNums.has(verse.n);
    let lastLineOnPage: number | null = null;

    for (let idx = 0; idx < verse.words.length; idx++) {
      const w = verse.words[idx];
      if (typeof w.line !== "number") continue;
      if (resolvedPage !== null && typeof w.page === "number" && w.page !== resolvedPage) {
        continue;
      }
      pushToken(w.line, {
        kind: "word",
        verse,
        word: w,
        wordIdxInVerse: idx,
        inActiveUnit,
      });
      lastLineOnPage = w.line;
    }

    if (lastLineOnPage !== null) {
      const ayahEndsOnThisPage =
        resolvedPage === null || typeof verse.endPage !== "number" || verse.endPage === resolvedPage;
      if (ayahEndsOnThisPage) {
        const endLine = typeof verse.endLine === "number" ? verse.endLine : lastLineOnPage;
        pushToken(endLine, {
          kind: "ayahEnd",
          verse,
          inActiveUnit,
        });
      }
    }
  }

  const sortedLineNums = [...lineMap.keys()].sort((a, b) => a - b);
  const lines: MushafLine[] = sortedLineNums.map((lineNumber, idx) => {
    const tokens = lineMap.get(lineNumber) ?? [];
    const isFirst = idx === 0;
    const isLast = idx === sortedLineNums.length - 1;

    let alignment: MushafLineAlignment = "justify";
    if (!isFullPage && half === "b" && isFirst && tokens.length <= 5) {
      alignment = "end";
    } else if (!isFullPage && half === "a" && isLast && tokens.length <= 5) {
      alignment = "start";
    } else if (tokens.length <= 3) {
      alignment = "start";
    }

    return { lineNumber, tokens, alignment };
  });

  const showSurahHeaderAboveLine =
    isSurahStart && lines.length > 0 ? lines[0].lineNumber : null;

  return {
    hasLineMetadata: lines.length > 0,
    pageNumber: resolvedPage,
    pageSide: resolvedPage ? getPageSide(resolvedPage) : null,
    juzNumber: resolvedPage ? getJuzForPage(resolvedPage) : null,
    lines,
    showSurahHeaderAboveLine,
  };
}

/**
 * محاسبهٔ اندازهٔ فونت متناسب با عرض واقعی کادر مصحف در یک گام قطعی (بدون حلقهٔ رندر).
 * اگر عریض‌ترین سطر در کادر جا شود، همان اندازهٔ انتخابی کاربر برگردانده می‌شود.
 */
export function computeFittedMushafFontSize(
  baseFontSize: number,
  clientWidth: number,
  maxLineWidth: number,
  minFontSize = 10,
): number {
  if (!Number.isFinite(baseFontSize) || baseFontSize <= 0) return minFontSize;
  if (!Number.isFinite(clientWidth) || clientWidth <= 0) return baseFontSize;
  if (!Number.isFinite(maxLineWidth) || maxLineWidth <= clientWidth + 0.5) return baseFontSize;
  const raw = (clientWidth / maxLineWidth) * baseFontSize * 0.96;
  const roundedHalf = Math.floor(raw * 2) / 2;
  return Math.max(minFontSize, Math.min(baseFontSize, roundedHalf));
}
