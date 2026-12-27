import { describe, expect, it } from "vitest";
import { resolveMatchHintPair, resolveMatchPick } from "../matchSelection";

const pairs: [string, string][] = [
  ["l1", "r1"],
  ["l2", "r2"],
  ["l3", "r3"],
];

describe("resolveMatchPick bidirectional matching", () => {
  it("completes a full round starting from the first (right-on-screen RTL) column including a wrong pair", () => {
    const usedL = new Set<string>();
    const usedR = new Set<string>();

    const p1 = resolveMatchPick({
      side: "left",
      id: "l1",
      pending: null,
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(p1).toEqual({ pending: { side: "left", id: "l1" }, sfx: "snap-click" });

    // جفت غلط: انتخاب اول فعال می‌ماند و قالب ثبت همیشه leftId>rightId است
    const wrong = resolveMatchPick({
      side: "right",
      id: "r2",
      pending: p1!.pending,
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(wrong).toEqual({
      pending: { side: "left", id: "l1" },
      wrongPair: { leftId: "l1", rightId: "r2" },
      wrongPairKey: "l1>r2",
      sfx: "error-thud",
      changed: true,
    });

    const ok = resolveMatchPick({
      side: "right",
      id: "r1",
      pending: wrong!.pending,
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(ok).toEqual({
      pending: null,
      matchedPair: ["l1", "r1"],
      targetFlash: { side: "right", id: "r1" },
      sfx: "snap-click",
    });
  });

  it("completes a full round starting from the second (left-on-screen RTL) column including a wrong pair", () => {
    const usedL = new Set<string>();
    const usedR = new Set<string>();

    const p1 = resolveMatchPick({
      side: "right",
      id: "r2",
      pending: null,
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(p1).toEqual({ pending: { side: "right", id: "r2" }, sfx: "snap-click" });

    // جفت غلط در حالت چپ‌اول: انتخاب چپ فعال می‌ماند و جفت غلط همچنان leftId>rightId ثبت می‌شود
    const wrong = resolveMatchPick({
      side: "left",
      id: "l1",
      pending: p1!.pending,
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(wrong).toEqual({
      pending: { side: "right", id: "r2" },
      wrongPair: { leftId: "l1", rightId: "r2" },
      wrongPairKey: "l1>r2",
      sfx: "error-thud",
      changed: true,
    });

    const ok = resolveMatchPick({
      side: "left",
      id: "l2",
      pending: wrong!.pending,
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(ok).toEqual({
      pending: null,
      matchedPair: ["l2", "r2"],
      targetFlash: { side: "left", id: "l2" },
      sfx: "snap-click",
    });
  });

  it("moves selection to another item in the same column and cancels on tapping the same item again", () => {
    const usedL = new Set<string>();
    const usedR = new Set<string>();

    const switchLeft = resolveMatchPick({
      side: "left",
      id: "l2",
      pending: { side: "left", id: "l1" },
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(switchLeft?.pending).toEqual({ side: "left", id: "l2" });

    const cancelLeft = resolveMatchPick({
      side: "left",
      id: "l2",
      pending: switchLeft!.pending,
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(cancelLeft?.pending).toBeNull();

    const switchRight = resolveMatchPick({
      side: "right",
      id: "r3",
      pending: { side: "right", id: "r1" },
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(switchRight?.pending).toEqual({ side: "right", id: "r3" });

    const cancelRight = resolveMatchPick({
      side: "right",
      id: "r3",
      pending: switchRight!.pending,
      expectedPairs: pairs,
      usedLeft: usedL,
      usedRight: usedR,
      locked: false,
    });
    expect(cancelRight?.pending).toBeNull();
  });

  it("ignores clicks when locked or on already matched items", () => {
    expect(
      resolveMatchPick({
        side: "right",
        id: "r1",
        pending: null,
        expectedPairs: pairs,
        usedLeft: new Set(),
        usedRight: new Set(),
        locked: true,
      }),
    ).toBeNull();

    expect(
      resolveMatchPick({
        side: "right",
        id: "r1",
        pending: null,
        expectedPairs: pairs,
        usedLeft: new Set(["l1"]),
        usedRight: new Set(["r1"]),
        locked: false,
      }),
    ).toBeNull();
  });
});

describe("resolveMatchHintPair", () => {
  it("highlights the match for whichever side has a pending selection, or falls back to the first unmatched item", () => {
    expect(
      resolveMatchHintPair({
        hintActive: true,
        expectedPairs: pairs,
        pending: { side: "right", id: "r3" },
        leftIds: ["l1", "l2", "l3"],
        usedLeft: new Set(["l1"]),
        usedRight: new Set(["r1"]),
      }),
    ).toEqual({ leftId: "l3", rightId: "r3" });

    expect(
      resolveMatchHintPair({
        hintActive: true,
        expectedPairs: pairs,
        pending: { side: "left", id: "l2" },
        leftIds: ["l1", "l2", "l3"],
        usedLeft: new Set(["l1"]),
        usedRight: new Set(["r1"]),
      }),
    ).toEqual({ leftId: "l2", rightId: "r2" });

    expect(
      resolveMatchHintPair({
        hintActive: true,
        expectedPairs: pairs,
        pending: null,
        leftIds: ["l1", "l2", "l3"],
        usedLeft: new Set(["l1"]),
        usedRight: new Set(["r1"]),
      }),
    ).toEqual({ leftId: "l2", rightId: "r2" });
  });
});
