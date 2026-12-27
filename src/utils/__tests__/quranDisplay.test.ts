import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  DISPLAY_STRIPPED_QURAN_MARKS_CODEPOINTS,
  KFGQPC_SUPPORTED_0600_CODEPOINTS,
  findUnsupportedQuranFontChars,
  formatQuranDisplay,
  isPersianLabelInArSlot,
} from "../quranDisplay";
// @ts-expect-error -- build-surah-pack.mjs is an ESM build script without a .d.ts file
import { DISPLAY_STRIPPED_QURAN_MARKS_CODEPOINTS as BUILD_STRIPPED, KFGQPC_SUPPORTED_0600_CODEPOINTS as BUILD_SUPPORTED, assertSupportedQuranGlyphs } from "../../../scripts/build-surah-pack.mjs";

const ROOT = path.resolve(__dirname, "../../..");

describe("quranDisplay", () => {
  it("strips U+06DF from Surah 29 ayah 2 words without altering letters or other diacritics", () => {
    expect(formatQuranDisplay("يُتْرَكُوٓا۟")).toBe("يُتْرَكُوٓا");
    expect(formatQuranDisplay("يَقُولُوٓا۟")).toBe("يَقُولُوٓا");
    expect(
      formatQuranDisplay("أَحَسِبَ ٱلنَّاسُ أَن يُتْرَكُوٓا۟ أَن يَقُولُوٓا۟ ءَامَنَّا وَهُمْ لَا يُفْتَنُونَ"),
    ).toBe("أَحَسِبَ ٱلنَّاسُ أَن يُتْرَكُوٓا أَن يَقُولُوٓا ءَامَنَّا وَهُمْ لَا يُفْتَنُونَ");
  });

  it("preserves supported Quranic marks such as U+0653, U+0654, U+06E0, U+06E2, U+06ED", () => {
    expect(formatQuranDisplay("أَنَا۠")).toBe("أَنَا۠");
    expect(formatQuranDisplay("لَـَٔاتٍۢ")).toBe("لَـَٔاتٍۢ");
    expect(formatQuranDisplay("حُسْنًۭا")).toBe("حُسْنًۭا");
    expect(formatQuranDisplay("ٱلسَّيِّـَٔاتِ")).toBe("ٱلسَّيِّـَٔاتِ");
  });

  it("strips future-surah unsupported Quranic marks U+06E3, U+06EB, U+0615-U+061A", () => {
    expect(formatQuranDisplay("وَيَبْصُۣطُ")).toBe("وَيَبْصُطُ");
    expect(formatQuranDisplay("تَأْمَ۫نَّا")).toBe("تَأْمَنَّا");
    expect(formatQuranDisplay("قُلْ\u0615")).toBe("قُلْ");
  });

  it("converts Persian digits inside mixed Arabic strings to supported Arabic-Indic digits", () => {
    expect(formatQuranDisplay("...وَلَٰكِنَّ أَكْثَرَهُمْ لَا يَعْلَمُونَ (۱۳)")).toBe(
      "...وَلَٰكِنَّ أَكْثَرَهُمْ لَا يَعْلَمُونَ (١٣)",
    );
  });

  it("detects Persian-only labels accidentally placed in ar slots", () => {
    expect(isPersianLabelInArSlot("آیه ۲۵")).toBe(true);
    expect(isPersianLabelInArSlot("۵۳")).toBe(true);
    expect(isPersianLabelInArSlot("يُتْرَكُوٓا۟")).toBe(false);
    expect(isPersianLabelInArSlot("...وَلَٰكِنَّ أَكْثَرَهُمْ (۱۳)")).toBe(false);
  });

  it("keeps build-surah-pack glyph sets strictly synced with quranDisplay", () => {
    expect([...BUILD_SUPPORTED].sort((a, b) => a - b)).toEqual(
      [...KFGQPC_SUPPORTED_0600_CODEPOINTS].sort((a, b) => a - b),
    );
    expect([...BUILD_STRIPPED].sort((a, b) => a - b)).toEqual(
      [...DISPLAY_STRIPPED_QURAN_MARKS_CODEPOINTS].sort((a, b) => a - b),
    );
  });

  it("guarantees zero unsupported KFGQPC-Hafs glyphs after formatQuranDisplay across Surahs 1, 28, and 29", () => {
    const qasasBase = JSON.parse(
      fs.readFileSync(path.join(ROOT, "public/content/base/qasas.base.json"), "utf8"),
    ) as Array<{ n: number; arText: string; words: Array<{ id: string; ar: string }> }>;
    for (const v of qasasBase) {
      expect(findUnsupportedQuranFontChars(v.arText), `s28 v${v.n}`).toEqual([]);
      for (const w of v.words) {
        expect(findUnsupportedQuranFontChars(w.ar), `s28 ${w.id}`).toEqual([]);
      }
    }

    const pack29 = JSON.parse(
      gunzipSync(fs.readFileSync(path.join(ROOT, "release/packs/surah-29.pack.json.gz"))).toString("utf8"),
    );
    for (const v of pack29.base.verses) {
      expect(findUnsupportedQuranFontChars(v.arText), `s29 v${v.n}`).toEqual([]);
      for (const w of v.words) {
        expect(findUnsupportedQuranFontChars(w.ar), `s29 ${w.id}`).toEqual([]);
      }
    }
    const report29 = assertSupportedQuranGlyphs(pack29);
    expect(report29.sanitizedMarks["U+06DF"]).toBeGreaterThan(0);

    const pack1 = JSON.parse(
      fs.readFileSync(path.join(ROOT, "release/packs/surah-1.pack.json"), "utf8"),
    );
    expect(assertSupportedQuranGlyphs(pack1).sanitizedMarks).toEqual({});
  });

  it("assertSupportedQuranGlyphs rejects an unknown unsupported glyph in a future surah pack", () => {
    const badPack = {
      base: {
        verses: [{ n: 1, arText: "قُلْ\u0658", words: [{ id: "w30_001_001", ar: "قُلْ\u0658" }] }],
      },
      mergedParts: [],
    };
    expect(() => assertSupportedQuranGlyphs(badPack)).toThrow(/U\+0658/);

    const badForeignMarkPack = {
      base: {
        verses: [{ n: 1, arText: "ن\u0a41تَخَطَّفْ", words: [{ id: "w30_001_001", ar: "ن\u0a41تَخَطَّفْ" }] }],
      },
      mergedParts: [],
    };
    expect(() => assertSupportedQuranGlyphs(badForeignMarkPack)).toThrow(/U\+0A41/);
  });
});
