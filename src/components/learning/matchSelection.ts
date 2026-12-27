// src/components/learning/matchSelection.ts
// منطق خالص انتخاب دوطرفه، جفت‌سازی، لغو انتخاب و راهنمای هوشمند برای MatchView

export type MatchSide = "left" | "right";

export interface MatchPending {
  side: MatchSide;
  id: string;
}

export interface MatchPairFlash {
  leftId: string;
  rightId: string;
}

export interface MatchTargetFlash {
  side: MatchSide;
  id: string;
}

export interface MatchPickOutcome {
  pending: MatchPending | null;
  matchedPair?: [string, string];
  wrongPair?: MatchPairFlash;
  wrongPairKey?: string;
  targetFlash?: MatchTargetFlash;
  sfx: "snap-click" | "error-thud";
  changed?: boolean;
}

/**
 * پردازش انتخاب روی هر یک از دو ستون تطبیق:
 * - بدون انتخاب فعال: مورد انتخاب‌شده در همان ستون فعال می‌شود.
 * - انتخاب روی همان ستون: زدن روی همان مورد انتخاب را لغو می‌کند؛ مورد دیگر انتخاب را منتقل می‌کند.
 * - انتخاب روی ستون مقابل: جفت را بررسی می‌کند؛ جفت غلط انتخاب اول را فعال نگه می‌دارد و همیشه با قالب leftId>rightId ثبت می‌شود.
 */
export function resolveMatchPick(params: {
  side: MatchSide;
  id: string;
  pending: MatchPending | null;
  expectedPairs?: [string, string][];
  usedLeft: ReadonlySet<string>;
  usedRight: ReadonlySet<string>;
  locked: boolean;
}): MatchPickOutcome | null {
  const { side, id, pending, expectedPairs, usedLeft, usedRight, locked } = params;
  if (locked) return null;
  if (side === "left" && usedLeft.has(id)) return null;
  if (side === "right" && usedRight.has(id)) return null;

  if (!pending) {
    return { pending: { side, id }, sfx: "snap-click" };
  }

  if (pending.side === side) {
    return {
      pending: pending.id === id ? null : { side, id },
      sfx: "snap-click",
    };
  }

  const leftId = side === "left" ? id : pending.id;
  const rightId = side === "right" ? id : pending.id;

  const isWrong = (() => {
    if (!expectedPairs?.length) return false;
    if (pending.side === "left") {
      const expectedRight = expectedPairs.find(([l]) => l === leftId)?.[1];
      return expectedRight !== undefined && expectedRight !== rightId;
    }
    const expectedLeft = expectedPairs.find(([, r]) => r === rightId)?.[0];
    return expectedLeft !== undefined && expectedLeft !== leftId;
  })();

  if (isWrong) {
    return {
      pending,
      wrongPair: { leftId, rightId },
      wrongPairKey: `${leftId}>${rightId}`,
      sfx: "error-thud",
      changed: true,
    };
  }

  return {
    pending: null,
    matchedPair: [leftId, rightId],
    targetFlash: { side, id },
    sfx: "snap-click",
  };
}

/**
 * یافتن جفت پیشنهادی برای راهنمای هوشمند بر اساس انتخاب فعال (در هر یک از دو ستون)
 * یا اولین مورد جفت‌نشده.
 */
export function resolveMatchHintPair(params: {
  hintActive: boolean;
  expectedPairs?: [string, string][];
  pending: MatchPending | null;
  leftIds: readonly string[];
  usedLeft: ReadonlySet<string>;
  usedRight: ReadonlySet<string>;
}): MatchPairFlash | null {
  const { hintActive, expectedPairs, pending, leftIds, usedLeft, usedRight } = params;
  if (!hintActive || !expectedPairs?.length) return null;

  if (pending?.side === "left" && !usedLeft.has(pending.id)) {
    const match = expectedPairs.find(([l]) => l === pending.id);
    if (match) return { leftId: match[0], rightId: match[1] };
  }

  if (pending?.side === "right" && !usedRight.has(pending.id)) {
    const match = expectedPairs.find(([, r]) => r === pending.id);
    if (match) return { leftId: match[0], rightId: match[1] };
  }

  const fallbackLeft = leftIds.find((id) => !usedLeft.has(id));
  if (!fallbackLeft) return null;
  const match = expectedPairs.find(([l]) => l === fallbackLeft);
  return match ? { leftId: match[0], rightId: match[1] } : null;
}
