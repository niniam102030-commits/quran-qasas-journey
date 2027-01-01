import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { ChunkRow, LexiconRow } from "../../db/learningDb";
import { gradeQuestion } from "../../services/grading";
import type { QulMorphologyEntry } from "../../services/qulReferenceService";
import type { SurahPackFile } from "../../services/surahPackService";
import type { BaseVerse, Question } from "../../types/learning";
import { findUnsupportedQuranFontChars, formatQuranDisplay } from "../../utils/quranDisplay";
import { normalizeArabic } from "../mutashabihat";
import {
  SEMANTIC_QUESTION_TYPES,
  generateSemanticUnitQuestions,
  normalizeFaBase,
} from "../semanticGen";
import {
  STRUCTURAL_QUESTION_TYPES,
  generateStructuralStageQuestions,
  type SimilarityMap,
} from "../structuralGen";
// @ts-expect-error ESM validation script has no TypeScript declaration file
import { validateGoldenData } from "../../../scripts/validate-golden.mjs";

const SWEEP_SEEDS = Math.max(1, Number(process.env.SWEEP_SEEDS) || 5);

function parseSurahFilter(raw: string | undefined): Set<number> | null {
  if (!raw || !raw.trim()) return null;
  const set = new Set<number>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const range = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      for (let s = Math.min(a, b); s <= Math.max(a, b); s++) set.add(s);
    } else {
      const n = Number(trimmed);
      if (Number.isFinite(n) && n > 0) set.add(n);
    }
  }
  return set.size > 0 ? set : null;
}

function discoverModularSurahs(): number[] {
  const catalogPath = path.resolve(process.cwd(), "release", "packs", "packs-catalog.json");
  const catalog = JSON.parse(fsSync.readFileSync(catalogPath, "utf8")) as Array<{
    surah: number;
    hasMergedContent?: boolean;
  }>;
  const filter = parseSurahFilter(process.env.SURAH_FILTER);
  return catalog
    .filter((entry) => entry.surah >= 30 && entry.hasMergedContent === true)
    .map((entry) => entry.surah)
    .filter((s) => !filter || filter.has(s))
    .sort((a, b) => a - b);
}

const MODULAR_SURAHS = discoverModularSurahs();

async function loadSurahPack(surah: number): Promise<SurahPackFile> {
  const gz = await fs.readFile(path.resolve(process.cwd(), "release", "packs", `surah-${surah}.pack.json.gz`));
  return JSON.parse(gunzipSync(gz).toString("utf8")) as SurahPackFile;
}

function buildCorrectResponse(q: Record<string, unknown>): unknown {
  if (q.shape === "choice") return q.answer;
  if (q.shape === "order") return q.answer;
  if (q.shape === "cloze") return q.answer;
  if (q.shape === "match") return q.pairs;
  return null;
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

describe(`Modular surah golden packs & question generation (SWEEP_SEEDS=${SWEEP_SEEDS})`, () => {
  for (const surah of MODULAR_SURAHS) {
    it(`Surah ${surah} passes validateGoldenData with strictBaseGloss: true (0 errors)`, async () => {
      const pack = await loadSurahPack(surah);
      const golden = JSON.parse(
        await fs.readFile(path.resolve(process.cwd(), "content-golden", `surah-${surah}.golden.json`), "utf8"),
      );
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
      const result = await validateGoldenData(golden, validationInput, { surah, strictBaseGloss: true });
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
    });

    it(`Surah ${surah} has zero unsupported KFGQPC-Hafs glyphs after formatQuranDisplay`, async () => {
      const pack = await loadSurahPack(surah);
      for (const v of pack.base.verses) {
        const display = formatQuranDisplay(v.arText);
        const unsupported = findUnsupportedQuranFontChars(display);
        expect(unsupported, `Surah ${surah} verse ${v.n}`).toEqual([]);
      }
    });

    it(`Surah ${surah} generates all 9 semantic + 12 structural types with 100% self-grading`, async () => {
      const pack = await loadSurahPack(surah);
      const { allVerses, units, similarity, morphology, allLexicon, allChunks } = extractPackData(pack);

      const seenSemantic = new Set<string>();
      const seenStructural = new Set<string>();

      for (const unit of units) {
        const unitVerses = allVerses.filter((v) => v.n >= unit.verseFrom && v.n <= unit.verseTo);
        const unitLexicon = allLexicon.filter((l) => l.unitId === unit.id);
        const unitChunks = allChunks.filter((c) => c.unitId === unit.id);

        const semQs = generateSemanticUnitQuestions({
          surah,
          unitId: unit.id,
          unitVerses,
          allVerses,
          unitLexicon,
          allLexicon,
          unitChunks,
          allChunks,
          morphology,
          similarity,
          seed: 20261228,
        });
        expect(semQs.length).toBeGreaterThan(0);

        for (const rawQ of semQs) {
          const q = rawQ as unknown as Question;
          seenSemantic.add(q.type);
          expect(SEMANTIC_QUESTION_TYPES.has(q.type)).toBe(true);
          const res = gradeQuestion(q, buildCorrectResponse(rawQ as unknown as Record<string, unknown>));
          expect(res.correct, `Surah ${surah} ${unit.id} ${q.type}`).toBe(true);
        }

        for (const stage of [3, 4, 5, 6, 7, 8] as const) {
          const strQs = generateStructuralStageQuestions({
            surah,
            unitId: unit.id,
            stage,
            unitVerses,
            allVerses,
            similarity,
            seed: 20261228,
          });
          expect(strQs.length).toBeGreaterThan(0);

          for (const rawQ of strQs) {
            const q = rawQ as unknown as Question;
            seenStructural.add(q.type);
            expect(STRUCTURAL_QUESTION_TYPES.has(q.type)).toBe(true);
            const res = gradeQuestion(q, buildCorrectResponse(rawQ as unknown as Record<string, unknown>));
            expect(res.correct, `Surah ${surah} ${unit.id} s${stage} ${q.type}`).toBe(true);
          }
        }
      }

      for (const t of SEMANTIC_QUESTION_TYPES) {
        expect(seenSemantic.has(t), `Surah ${surah} missing semantic type ${t}`).toBe(true);
      }
      for (const t of STRUCTURAL_QUESTION_TYPES) {
        expect(seenStructural.has(t), `Surah ${surah} missing structural type ${t}`).toBe(true);
      }
    }, 30_000);

    it(`Surah ${surah} ${SWEEP_SEEDS}-seed sweep has 0 base-gloss competitors and 0 same-opening rival endings`, async () => {
      const pack = await loadSurahPack(surah);
      const { allVerses, units, similarity, morphology, allLexicon, allChunks } = extractPackData(pack);

      const verseNorms = allVerses.map((v) => ({
        n: v.n,
        norm: normalizeArabic(v.arText),
      }));

      for (let seed = 1; seed <= SWEEP_SEEDS; seed++) {
        for (const unit of units) {
          const unitVerses = allVerses.filter((v) => v.n >= unit.verseFrom && v.n <= unit.verseTo);
          const unitLexicon = allLexicon.filter((l) => l.unitId === unit.id);
          const unitChunks = allChunks.filter((c) => c.unitId === unit.id);

          const semQs = generateSemanticUnitQuestions({
            surah,
            unitId: unit.id,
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

          for (const rawQ of semQs) {
            const q = rawQ as unknown as Record<string, unknown>;
            if (q.type === "WORD_AR_TO_FA" && Array.isArray(q.options)) {
              const bases = q.options.map((o: { fa?: string }) => normalizeFaBase(o.fa ?? ""));
              expect(new Set(bases).size, `Surah ${surah} seed=${seed} ${unit.id} WORD_AR_TO_FA base collision`).toBe(
                bases.length,
              );
            } else if (q.type === "WORD_FA_TO_AR" && Array.isArray(q.options)) {
              const ars = q.options.map((o: { ar?: string }) => normalizeArabic(o.ar ?? ""));
              expect(new Set(ars).size, `Surah ${surah} seed=${seed} ${unit.id} WORD_FA_TO_AR ar collision`).toBe(
                ars.length,
              );
            } else if (q.type === "MATCH_WORDS" && Array.isArray(q.right)) {
              const faBases = q.right.map((r: { fa?: string }) => normalizeFaBase(r.fa ?? ""));
              expect(new Set(faBases).size, `Surah ${surah} seed=${seed} ${unit.id} MATCH_WORDS base collision`).toBe(
                faBases.length,
              );
            }
          }

          for (const stage of [3, 4, 8] as const) {
            const strQs = generateStructuralStageQuestions({
              surah,
              unitId: unit.id,
              stage,
              unitVerses,
              allVerses,
              similarity,
              seed,
            });
            for (const rawQ of strQs) {
              const q = rawQ as unknown as Record<string, unknown>;
              if (q.type === "ENDING_CHOICE" && Array.isArray(q.options)) {
                const verseNum = Number(q.verse);
                const openingNorm = normalizeArabic(
                  ((q.stem as { openingAr?: string } | undefined)?.openingAr) ?? "",
                );
                if (!openingNorm) continue;
                const rivalVerses = verseNorms.filter(
                  (v) => v.n !== verseNum && (v.norm === openingNorm || v.norm.startsWith(openingNorm + " ")),
                );
                const answerId = String(q.answer ?? "");
                for (const rawOpt of q.options) {
                  const opt = rawOpt as { id?: string; ar?: string };
                  if (opt.id === answerId) continue;
                  const optAr = normalizeArabic(opt.ar ?? "");
                  const matchesRivalEnding = rivalVerses.some(
                    (v) => v.norm.endsWith(" " + optAr) || v.norm === optAr,
                  );
                  const formsOtherVerse = verseNorms.some(
                    (v) => v.n !== verseNum && v.norm === `${openingNorm} ${optAr}`,
                  );
                  expect(
                    matchesRivalEnding || formsOtherVerse,
                    `Surah ${surah} v${verseNum} seed=${seed} ENDING_CHOICE served rival ending '${optAr}'`,
                  ).toBe(false);
                }
              }
            }
          }
        }
      }
    }, 180_000);
  }
});
