import { describe, expect, it } from "vitest";
import { getReciteWordChipClass, shouldRevealSegmentEndWord } from "../ReciteItemView";

describe("ReciteItemView helpers", () => {
  describe("shouldRevealSegmentEndWord", () => {
    const singleSeg = [{ start: 0, end: 4 }];
    const multiSeg = [
      { start: 0, end: 3 },
      { start: 4, end: 7 },
    ];

    it("returns false for single-segment (short) ayahs", () => {
      expect(shouldRevealSegmentEndWord(4, singleSeg, 0, false)).toBe(false);
    });

    it("returns true only for the end word of the active segment in multi-segment ayahs", () => {
      expect(shouldRevealSegmentEndWord(0, multiSeg, 0, false)).toBe(false);
      expect(shouldRevealSegmentEndWord(3, multiSeg, 0, false)).toBe(true);
      expect(shouldRevealSegmentEndWord(7, multiSeg, 0, false)).toBe(false);
    });

    it("updates to the next segment end word when activeSegIdx advances", () => {
      expect(shouldRevealSegmentEndWord(3, multiSeg, 1, false)).toBe(false);
      expect(shouldRevealSegmentEndWord(7, multiSeg, 1, false)).toBe(true);
    });

    it("returns false once attemptDone is true", () => {
      expect(shouldRevealSegmentEndWord(3, multiSeg, 0, true)).toBe(false);
      expect(shouldRevealSegmentEndWord(7, multiSeg, 1, true)).toBe(false);
    });
  });

  describe("getReciteWordChipClass", () => {
    it("uses neutral gray (not red) for unevaluated words outside the active segment", () => {
      const cls = getReciteWordChipClass({
        word: { state: "uncertain", evaluated: false, userConfirmed: false },
        mode: "blind",
        inActiveSeg: false,
        isFutureSeg: true,
        isHolding: false,
        isStopWord: false,
      });
      expect(cls).toContain("border-slate-300");
      expect(cls).not.toContain("rose");
    });

    it("uses amber/yellow (not red) for unevaluated words inside the active segment while waiting", () => {
      const cls = getReciteWordChipClass({
        word: { state: "uncertain", evaluated: false, userConfirmed: false },
        mode: "follow",
        inActiveSeg: true,
        isFutureSeg: false,
        isHolding: false,
        isStopWord: false,
      });
      expect(cls).toContain("border-amber-400");
      expect(cls).not.toContain("rose");
    });

    it("uses teal highlight inside the active segment while holding the mic button", () => {
      const cls = getReciteWordChipClass({
        word: { state: "uncertain", evaluated: false, userConfirmed: false },
        mode: "follow",
        inActiveSeg: true,
        isFutureSeg: false,
        isHolding: true,
        isStopWord: true,
      });
      expect(cls).toContain("border-teal-500");
      expect(cls).toContain("border-dashed");
    });

    it("uses green for matched or user-confirmed words", () => {
      const matchedCls = getReciteWordChipClass({
        word: { state: "matched", evaluated: true, userConfirmed: false },
        mode: "blind",
        inActiveSeg: false,
        isFutureSeg: false,
        isHolding: false,
        isStopWord: false,
      });
      const confirmedCls = getReciteWordChipClass({
        word: { state: "missed", evaluated: true, userConfirmed: true },
        mode: "blind",
        inActiveSeg: false,
        isFutureSeg: false,
        isHolding: false,
        isStopWord: false,
      });
      expect(matchedCls).toContain("border-emerald-500");
      expect(confirmedCls).toContain("border-emerald-500");
    });

    it("uses red (not yellow) for both substituted and missed evaluated words", () => {
      const subCls = getReciteWordChipClass({
        word: { state: "substituted", evaluated: true, userConfirmed: false },
        mode: "blind",
        inActiveSeg: false,
        isFutureSeg: false,
        isHolding: false,
        isStopWord: false,
      });
      const missedCls = getReciteWordChipClass({
        word: { state: "missed", evaluated: true, userConfirmed: false },
        mode: "blind",
        inActiveSeg: false,
        isFutureSeg: false,
        isHolding: false,
        isStopWord: false,
      });
      expect(subCls).toContain("border-rose-500");
      expect(subCls).not.toContain("amber");
      expect(missedCls).toContain("border-rose-500");
      expect(missedCls).not.toContain("amber");
    });
  });
});
