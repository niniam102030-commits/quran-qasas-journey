import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { ChunkRow, LexiconRow } from "../../db/learningDb";
import type { QulMorphologyEntry } from "../../services/qulReferenceService";
import type { SurahPackFile } from "../../services/surahPackService";
import type { BaseVerse } from "../../types/learning";
import { normalizeArabic } from "../mutashabihat";
import { generateSemanticUnitQuestions } from "../semanticGen";
import type { SimilarityMap } from "../structuralGen";

async function loadSurahPack(surah: number): Promise<SurahPackFile> {
  const gz = await fs.readFile(path.resolve(process.cwd(), "release", "packs", `surah-${surah}.pack.json.gz`));
  return JSON.parse(gunzipSync(gz).toString("utf8")) as SurahPackFile;
}

function extractPackData(pack: SurahPackFile) {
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
  return { allVerses, units, similarity, morphology, allLexicon, allChunks };
}

describe("Surahs 30, 31, 32 lexicon regression checks", () => {
  it("matches golden JSON lexicon strictly inside all three rebuilt packs and passes regression checks", async () => {
    const p30 = await loadSurahPack(30);
    const p31 = await loadSurahPack(31);
    const p32 = await loadSurahPack(32);

    const lexMap = (pack: SurahPackFile) => {
      const m = new Map<string, { gloss: string; meaningFa: string }>();
      for (const part of pack.mergedParts ?? []) {
        for (const l of part.lexicon ?? []) {
          m.set(String(l.wordId), { gloss: String(l.gloss ?? ""), meaningFa: String(l.meaningFa ?? "") });
        }
      }
      return m;
    };

    const m30 = lexMap(p30);
    expect(m30.get("w30_022_003")?.gloss).toBe("آفرینشِ");
    expect(m30.get("w30_025_009")?.gloss).toBe("هنگامی که");
    expect(m30.get("w30_052_009")?.gloss).toBe("هنگامی که");
    expect(m30.get("w30_025_016")?.gloss).toBe("بیرون می‌آیید");
    expect(m30.get("w30_048_016")?.gloss).toBe("بیرون می‌آید");
    expect(m30.get("w30_048_024")?.gloss).toBe("از میانِ");
    expect(m30.get("w30_056_020")?.gloss).toBe("می‌دانستید");
    expect(m30.get("w30_010_006")?.gloss).toBe("بدترین");
    expect(m30.get("w30_008_009")?.gloss).toBe("و زمین را");
    for (const id of ["w30_018_005", "w30_022_005", "w30_025_006", "w30_026_005", "w30_027_015"]) {
      expect(m30.get(id)?.gloss).toBe("و زمین");
    }

    const m31 = lexMap(p31);
    expect(m31.get("w31_001_001")?.gloss).toBe("الف، لام، میم");
    expect(m31.get("w31_021_016")?.gloss).toBe("باشد");
    expect(m31.get("w31_006_008")?.gloss).toBe("از");
    expect(m31.get("w31_017_007")?.gloss).toBe("از");
    expect(m31.get("w31_033_010")?.gloss).toBe("از طرف");
    expect(m31.get("w31_033_016")?.gloss).toBe("از طرف");
    expect(m31.get("w31_011_002")?.gloss).toBe("آفرینش");
    expect(m31.get("w31_029_024")?.gloss).toBe("انجام می‌دهید");
    expect(m31.get("w31_021_013")?.gloss).toBe("بر آن");
    expect(m31.get("w31_014_016")?.gloss).toBe("به سوی من");
    expect(m31.get("w31_015_022")?.gloss).toBe("به سوی من");
    expect(m31.get("w31_015_024")?.gloss).toBe("به سوی من");
    expect(m31.get("w31_028_007")?.gloss).toBe("یک");
    expect(m31.get("w31_029_012")?.gloss).toBe("شب");
    expect(m31.get("w31_029_002")?.gloss).toBe("دیده‌ای");
    expect(m31.get("w31_031_002")?.gloss).toBe("دیده‌ای");
    expect(m31.get("w31_018_002")?.gloss).toBe("رخ برتاب");

    const m32 = lexMap(p32);
    expect(m32.get("w32_012_001")?.gloss).toBe("و کاش");
    expect(m32.get("w32_013_001")?.gloss).toBe("و اگر");
    expect(m32.get("w32_002_003")?.gloss).toBe("هیچ نیست");
    expect(m32.get("w32_015_014")?.gloss).toBe("نه");
    expect(m32.get("w32_029_004")?.gloss).toBe("نه");
    expect(m32.get("w32_016_003")?.gloss).toBe("از");
    expect(m32.get("w32_020_018")?.gloss).toBe("آن‌که");
    expect(m32.get("w32_027_016")?.gloss).toBe("آیا پس نه");
    for (const id of [
      "w32_003_015",
      "w32_005_003",
      "w32_013_013",
      "w32_022_011",
      "w32_008_006",
      "w32_017_007",
      "w32_023_009",
      "w32_021_002",
      "w32_026_008",
    ]) {
      expect(m32.get(id)?.gloss).toBe("از");
    }

    // بررسی کلید پاسخ صحیح در پرسش‌های تولیدی برای الٓمٓ لقمان، وَلَوْ سجده آیهٔ ۱۳ و مِنِ اصلاح‌شدهٔ سجده
    const checkSample = (pack: SurahPackFile, surah: number, wordId: string, expectedFa: string) => {
      const { allVerses, units, similarity, morphology, allLexicon, allChunks } = extractPackData(pack);
      const entry = allLexicon.find((l) => l.wordId === wordId)!;
      const unit = units.find((u) => u.id === entry.unitId)!;
      const qs = generateSemanticUnitQuestions({
        surah,
        unitId: unit.id,
        unitVerses: allVerses.filter((v) => v.n >= unit.verseFrom && v.n <= unit.verseTo),
        allVerses,
        unitLexicon: allLexicon.filter((l) => l.unitId === unit.id),
        allLexicon,
        unitChunks: allChunks.filter((c) => c.unitId === unit.id),
        allChunks,
        morphology,
        similarity,
        seed: 1,
      });
      const waf = qs.find((q) => q.type === "WORD_AR_TO_FA" && (q as unknown as { stem?: { wordId?: string } }).stem?.wordId === wordId) as unknown as {
        promptFa: string;
        options: Array<{ id: string; fa: string }>;
        answer: string;
      } | undefined;
      if (waf) {
        expect(waf.options.find((o) => o.id === waf.answer)?.fa).toBe(expectedFa);
        return waf;
      }
      const arByWordId = new Map<string, string>();
      for (const v of allVerses) {
        for (const w of v.words ?? []) {
          if (w.id) arByWordId.set(w.id, w.ar);
        }
      }
      const targetArNorm = normalizeArabic(arByWordId.get(wordId) ?? "");
      expect(targetArNorm).not.toBe("");
      // در صورت یک‌تاشدن رخدادهای هم‌arNorm در واحد، یکی از رخدادهای همان صورت در همان واحد بررسی می‌شود
      const sameNormWaf = qs.find((q) => {
        if (q.type !== "WORD_AR_TO_FA") return false;
        const stemAr = (q as unknown as { stem?: { ar?: string } }).stem?.ar ?? "";
        return normalizeArabic(stemAr) === targetArNorm;
      }) as unknown as {
        promptFa: string;
        options: Array<{ id: string; fa: string }>;
        answer: string;
      } | undefined;
      expect(sameNormWaf, `Missing WORD_AR_TO_FA for ${wordId}`).toBeDefined();
      expect(sameNormWaf!.options.find((o) => o.id === sameNormWaf!.answer)?.fa).toBe(expectedFa);
      return sameNormWaf!;
    };

    checkSample(p31, 31, "w31_001_001", "الف، لام، میم");
    checkSample(p32, 32, "w32_013_001", "و اگر");
    checkSample(p32, 32, "w32_008_006", "از");
  });
});
