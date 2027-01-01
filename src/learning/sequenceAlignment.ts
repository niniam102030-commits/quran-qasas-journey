import { formatQuranDisplay } from "../utils/quranDisplay";

export interface TextPieceLike {
  id: string;
  ar?: string;
  fa?: string;
  num?: number;
  n?: number;
  words?: string[];
  wordsAr?: string[];
  wordIdx?: number[];
  wordRange?: { verse: number; from: number; to: number };
}

export interface SequenceItem {
  id: string;
  key: string;
  text: string;
  isArabic: boolean;
}

export type ActualSlotStatus = "matched" | "misplaced" | "extra";

export type AlignedUserSlot =
  | {
      kind: "matched";
      actualIndex: number;
      expectedIndex: number;
      item: SequenceItem;
    }
  | {
      kind: "misplaced";
      actualIndex: number;
      expectedIndex: number;
      item: SequenceItem;
    }
  | {
      kind: "extra";
      actualIndex: number;
      item: SequenceItem;
    }
  | {
      kind: "missing";
      expectedIndex: number;
      item: SequenceItem;
    };

export interface SequenceAlignmentResult {
  expected: SequenceItem[];
  actual: SequenceItem[];
  isExact: boolean;
  actualStatusByIndex: ActualSlotStatus[];
  alignedUserSlots: AlignedUserSlot[];
  misplacedItems: Array<{ actualIndex: number; expectedIndex: number; item: SequenceItem }>;
  missingItems: Array<{ expectedIndex: number; item: SequenceItem }>;
  extraItems: Array<{ actualIndex: number; item: SequenceItem }>;
  summaryFa: string;
}

const FARSI_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
function toFarsi(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => FARSI_DIGITS[Number(d)]);
}

const ARABIC_CHAR_RE = /[\u0621-\u064A\u0671\u064B-\u065F\u0670]/;

/**
 * نرمال‌سازی متن قطعه برای مقایسهٔ یکسانی کامل:
 * نشانه‌های وقف، علائم حاشیه‌ای، حروف کنترل جهت و تطویل را حذف می‌کند،
 * هم‌ارزی الف وصل و کاف/یای عربی و فارسی را اعمال می‌کند،
 * اما تمام اعراب‌ها، همزه‌ها و الف خنجری (ـٰ) را حفظ می‌کند تا تفاوت‌های معنادار پابرجا بمانند.
 */
export function normalizePieceText(text: string): string {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[\u0615-\u061A\u0640\u06D6-\u06ED\u06DE\u200E\u200F]/g, "")
    .replace(/\u0671/g, "\u0627")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/\s+/g, " ")
    .trim();
}

export function getPieceRawText(
  item?: TextPieceLike | null,
  resolvedLabels?: Record<string, string>,
): string {
  if (!item) return "";
  const ar = item.ar?.trim();
  if (ar) return ar;
  const fa = item.fa?.trim();
  if (fa) return fa;
  if (item.wordsAr?.length) return item.wordsAr.join(" ").trim();
  const resolved = resolvedLabels?.[item.id]?.trim();
  if (resolved) return resolved;
  const numVal = item.num ?? item.n;
  if (numVal !== undefined) return String(numVal);
  return "";
}

export function getPieceKey(
  item?: TextPieceLike | null,
  resolvedLabels?: Record<string, string>,
): string {
  if (!item) return "";
  const norm = normalizePieceText(getPieceRawText(item, resolvedLabels));
  return norm ? `txt:${norm}` : `id:${item.id}`;
}

export function arePiecesEquivalent(
  byId: Map<string, TextPieceLike>,
  idA?: string | null,
  idB?: string | null,
  resolvedLabels?: Record<string, string>,
): boolean {
  if (!idA || !idB) return false;
  if (idA === idB) return true;
  const itemA = byId.get(idA);
  const itemB = byId.get(idB);
  if (!itemA || !itemB) return false;
  return getPieceKey(itemA, resolvedLabels) === getPieceKey(itemB, resolvedLabels);
}

/**
 * استخراج کلیدهای کانونی جای‌خالی‌ها به ترتیب صعودی شمارهٔ واژه در آیه.
 * تکهٔ چندکلمه‌ای که با یک شناسهٔ بانک پر می‌شود یک جای خالی واحد محسوب می‌شود،
 * اما دو تکهٔ مجزا با شناسه‌های متفاوت هرگز ادغام نمی‌شوند.
 */
export function extractClozeCanonicalGaps(
  answerMap: Record<string, string>,
  byId: Map<string, TextPieceLike>,
): string[] {
  const sortedGaps = Object.keys(answerMap).sort((a, b) => Number(a) - Number(b));
  const gapOfWord = new Map<string, string>();

  for (const g of sortedGaps) {
    const item = byId.get(answerMap[g]);
    const idxs = item?.wordIdx?.length ? item.wordIdx : [Number(g)];
    const start = String(Math.min(...idxs));
    for (const wi of idxs) {
      const key = String(wi);
      if (!gapOfWord.has(key)) gapOfWord.set(key, start);
    }
  }

  const canonical: string[] = [];
  let prevBankId: string | undefined;
  for (const g of sortedGaps) {
    if (gapOfWord.get(g) !== g) continue;
    const bankId = answerMap[g];
    if (bankId && bankId === prevBankId) continue;
    canonical.push(g);
    prevBankId = bankId;
  }
  return canonical;
}

function dispQuote(item: SequenceItem): string {
  return item.isArabic ? formatQuranDisplay(item.text) : item.text;
}

export function buildSequenceFeedbackSummary(params: {
  expected: SequenceItem[];
  actual: SequenceItem[];
  isExact: boolean;
  misplacedItems: Array<{ actualIndex: number; expectedIndex: number; item: SequenceItem }>;
  missingItems: Array<{ expectedIndex: number; item: SequenceItem }>;
  extraItems: Array<{ actualIndex: number; item: SequenceItem }>;
}): string {
  const { expected, actual, isExact, misplacedItems, missingItems, extraItems } = params;
  if (isExact) return "";

  if (actual.length === expected.length) {
    const diffIndices: number[] = [];
    for (let i = 0; i < expected.length; i++) {
      if (actual[i].key !== expected[i].key) diffIndices.push(i);
    }
    if (diffIndices.length === 2) {
      const [p, q] = diffIndices;
      if (actual[p].key === expected[q].key && actual[q].key === expected[p].key) {
        return `فقط جای «${dispQuote(expected[p])}» و «${dispQuote(expected[q])}» عوض شده بود.`;
      }
    }
  }

  if (misplacedItems.length === 1 && extraItems.length === 0 && missingItems.length === 0) {
    const { actualIndex: uIdx, expectedIndex: eIdx, item: moved } = misplacedItems[0];
    if (uIdx < eIdx) {
      if (eIdx === expected.length - 1) {
        return `قطعهٔ «${dispQuote(moved)}» را زودتر گذاشتی؛ جای درستش در پایان است.`;
      }
      return `قطعهٔ «${dispQuote(moved)}» را زودتر گذاشتی؛ باید بعد از «${dispQuote(expected[eIdx - 1])}» بیاید.`;
    }
    if (eIdx === 0) {
      return `قطعهٔ «${dispQuote(moved)}» را دیرتر گذاشتی؛ جای درستش در ابتدا است.`;
    }
    return `قطعهٔ «${dispQuote(moved)}» را دیرتر گذاشتی؛ باید قبل از «${dispQuote(expected[eIdx + 1])}» بیاید.`;
  }

  if (missingItems.length >= 1 && misplacedItems.length === 0 && extraItems.length === 0) {
    if (missingItems.length === 1) {
      return `قطعهٔ «${dispQuote(missingItems[0].item)}» را جا انداختی.`;
    }
    return `${toFarsi(missingItems.length)} قطعه را جا انداختی: ${missingItems
      .map((m) => `«${dispQuote(m.item)}»`)
      .join("، ")}.`;
  }

  if (extraItems.length >= 1 && misplacedItems.length === 0 && missingItems.length === 0) {
    if (extraItems.length === 1) {
      return `قطعهٔ «${dispQuote(extraItems[0].item)}» اضافه بود و جزو پاسخ نیست.`;
    }
    return `${toFarsi(extraItems.length)} قطعهٔ اضافه انتخاب کردی: ${extraItems
      .map((e) => `«${dispQuote(e.item)}»`)
      .join("، ")}.`;
  }

  if (extraItems.length === 1 && missingItems.length === 1 && misplacedItems.length === 0) {
    return `به‌جای «${dispQuote(missingItems[0].item)}»، قطعهٔ نادرست «${dispQuote(extraItems[0].item)}» را گذاشتی.`;
  }

  const clauses: string[] = [];
  if (misplacedItems.length > 0) {
    clauses.push(`جای ${toFarsi(misplacedItems.length)} قطعه در ترتیب نادرست بود`);
  }
  if (missingItems.length === 1) {
    clauses.push(`قطعهٔ «${dispQuote(missingItems[0].item)}» جا افتاده بود`);
  } else if (missingItems.length > 1) {
    clauses.push(`${toFarsi(missingItems.length)} قطعه جا افتاده بود`);
  }
  if (extraItems.length === 1) {
    clauses.push(`قطعهٔ «${dispQuote(extraItems[0].item)}» اضافه بود`);
  } else if (extraItems.length > 1) {
    clauses.push(`${toFarsi(extraItems.length)} قطعهٔ اضافه انتخاب شده بود`);
  }
  return clauses.length > 0 ? `${clauses.join("؛ ")}.` : "";
}

export function alignSequence(
  expected: SequenceItem[],
  actual: SequenceItem[],
): SequenceAlignmentResult {
  const n = actual.length;
  const m = expected.length;
  const isExact = n === m && expected.every((e, idx) => actual[idx].key === e.key);

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const dpExact: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (actual[i].key === expected[j].key) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
        dpExact[i][j] = (i === j ? 1 : 0) + dpExact[i + 1][j + 1];
      } else {
        const downLen = dp[i + 1][j];
        const rightLen = dp[i][j + 1];
        if (downLen > rightLen || (downLen === rightLen && dpExact[i + 1][j] >= dpExact[i][j + 1])) {
          dp[i][j] = downLen;
          dpExact[i][j] = dpExact[i + 1][j];
        } else {
          dp[i][j] = rightLen;
          dpExact[i][j] = dpExact[i][j + 1];
        }
      }
    }
  }

  const matchedPairs: Array<{ actualIndex: number; expectedIndex: number }> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (actual[i].key === expected[j].key) {
      matchedPairs.push({ actualIndex: i, expectedIndex: j });
      i++;
      j++;
    } else if (
      dp[i + 1][j] > dp[i][j + 1] ||
      (dp[i + 1][j] === dp[i][j + 1] && dpExact[i + 1][j] >= dpExact[i][j + 1])
    ) {
      i++;
    } else {
      j++;
    }
  }

  const matchedActualSet = new Set(matchedPairs.map((p) => p.actualIndex));
  const matchedExpectedSet = new Set(matchedPairs.map((p) => p.expectedIndex));

  const unmatchedActualByKey = new Map<string, number[]>();
  for (let ai = 0; ai < n; ai++) {
    if (matchedActualSet.has(ai)) continue;
    const key = actual[ai].key;
    const list = unmatchedActualByKey.get(key) ?? [];
    list.push(ai);
    unmatchedActualByKey.set(key, list);
  }

  const actualStatusByIndex: ActualSlotStatus[] = new Array<ActualSlotStatus>(n).fill("extra");
  for (const ai of matchedActualSet) {
    actualStatusByIndex[ai] = "matched";
  }

  const misplacedExpectedOfActual = new Map<number, number>();
  const misplacedItems: Array<{ actualIndex: number; expectedIndex: number; item: SequenceItem }> = [];
  const trulyMissingSet = new Set<number>();
  const missingItems: Array<{ expectedIndex: number; item: SequenceItem }> = [];

  for (let ej = 0; ej < m; ej++) {
    if (matchedExpectedSet.has(ej)) continue;
    const key = expected[ej].key;
    const candidates = unmatchedActualByKey.get(key);
    if (candidates && candidates.length > 0) {
      const ai = candidates.shift()!;
      actualStatusByIndex[ai] = "misplaced";
      misplacedExpectedOfActual.set(ai, ej);
      misplacedItems.push({ actualIndex: ai, expectedIndex: ej, item: actual[ai] });
    } else {
      trulyMissingSet.add(ej);
      missingItems.push({ expectedIndex: ej, item: expected[ej] });
    }
  }

  const extraItems: Array<{ actualIndex: number; item: SequenceItem }> = [];
  for (let ai = 0; ai < n; ai++) {
    if (actualStatusByIndex[ai] === "extra") {
      extraItems.push({ actualIndex: ai, item: actual[ai] });
    }
  }

  const alignedUserSlots: AlignedUserSlot[] = [];
  let prevI = 0;
  let prevJ = 0;
  const anchors = [...matchedPairs, { actualIndex: n, expectedIndex: m }];
  for (const anchor of anchors) {
    for (let ai = prevI; ai < anchor.actualIndex; ai++) {
      const st = actualStatusByIndex[ai];
      if (st === "misplaced") {
        alignedUserSlots.push({
          kind: "misplaced",
          actualIndex: ai,
          expectedIndex: misplacedExpectedOfActual.get(ai)!,
          item: actual[ai],
        });
      } else {
        alignedUserSlots.push({
          kind: "extra",
          actualIndex: ai,
          item: actual[ai],
        });
      }
    }
    for (let ej = prevJ; ej < anchor.expectedIndex; ej++) {
      if (trulyMissingSet.has(ej)) {
        alignedUserSlots.push({
          kind: "missing",
          expectedIndex: ej,
          item: expected[ej],
        });
      }
    }
    if (anchor.actualIndex < n && anchor.expectedIndex < m) {
      alignedUserSlots.push({
        kind: "matched",
        actualIndex: anchor.actualIndex,
        expectedIndex: anchor.expectedIndex,
        item: actual[anchor.actualIndex],
      });
    }
    prevI = anchor.actualIndex + 1;
    prevJ = anchor.expectedIndex + 1;
  }

  const summaryFa = buildSequenceFeedbackSummary({
    expected,
    actual,
    isExact,
    misplacedItems,
    missingItems,
    extraItems,
  });

  return {
    expected,
    actual,
    isExact,
    actualStatusByIndex,
    alignedUserSlots,
    misplacedItems,
    missingItems,
    extraItems,
    summaryFa,
  };
}

export function isSequenceQuestion(q: { shape?: string; type?: string }): boolean {
  return q.shape === "order" || q.type === "CLOZE_COMPLETE_REST";
}

function toSequenceItem(
  id: string,
  byId: Map<string, TextPieceLike>,
  resolvedLabels?: Record<string, string>,
): SequenceItem {
  const item = byId.get(id);
  const text = getPieceRawText(item, resolvedLabels) || id;
  const isArabic = Boolean(
    item &&
      (item.ar?.trim() || item.wordsAr?.length || item.wordRange || (item.words?.length && resolvedLabels?.[item.id])) &&
      ARABIC_CHAR_RE.test(text),
  );
  return {
    id,
    key: getPieceKey(item ?? { id }, resolvedLabels),
    text,
    isArabic,
  };
}

export function alignQuestionResponse(
  q: {
    shape?: string;
    type?: string;
    bank?: TextPieceLike[];
    answer?: unknown;
  },
  response: unknown,
  resolvedLabels?: Record<string, string>,
): SequenceAlignmentResult | null {
  if (!isSequenceQuestion(q)) return null;
  const byId = new Map((q.bank ?? []).map((b) => [b.id, b]));

  if (q.shape === "order" && Array.isArray(q.answer)) {
    const expectedIds = q.answer as string[];
    const actualIds = Array.isArray(response) ? (response as string[]) : [];
    const expected = expectedIds.map((id) => toSequenceItem(id, byId, resolvedLabels));
    const actual = actualIds.map((id) => toSequenceItem(id, byId, resolvedLabels));
    return alignSequence(expected, actual);
  }

  if (q.type === "CLOZE_COMPLETE_REST" && typeof q.answer === "object" && q.answer !== null) {
    const answerMap = q.answer as Record<string, string>;
    const userMap = (typeof response === "object" && response !== null ? response : {}) as Record<string, string>;
    const canonicalGaps = extractClozeCanonicalGaps(answerMap, byId);
    const expected = canonicalGaps.map((g) => toSequenceItem(answerMap[g], byId, resolvedLabels));
    const actual = canonicalGaps
      .map((g) => userMap[g])
      .filter((id): id is string => Boolean(id))
      .map((id) => toSequenceItem(id, byId, resolvedLabels));
    return alignSequence(expected, actual);
  }

  return null;
}
