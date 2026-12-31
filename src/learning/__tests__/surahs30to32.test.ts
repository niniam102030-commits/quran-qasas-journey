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

const NEW_SURAHS = [30, 31, 32] as const;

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

describe("Surahs 30, 31, 32 golden packs & question generation", () => {
  for (const surah of NEW_SURAHS) {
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
    });

    it(`Surah ${surah} 50-seed sweep has 0 base-gloss competitors and 0 same-opening rival endings`, async () => {
      const pack = await loadSurahPack(surah);
      const { allVerses, units, similarity, morphology, allLexicon, allChunks } = extractPackData(pack);

      // Map 4-word normalized verse openings -> ending strings of rival verses
      const openingGroups = new Map<string, Array<{ n: number; endingNorm: string }>>();
      for (const v of allVerses) {
        const words = v.words ?? [];
        if (words.length < 4) continue;
        const opening = words
          .slice(0, 4)
          .map((w) => normalizeArabic(w.ar))
          .join(" ");
        const tailLen = Math.min(3, words.length);
        const endingNorm = words
          .slice(words.length - tailLen)
          .map((w) => normalizeArabic(w.ar))
          .join(" ");
        const list = openingGroups.get(opening) ?? [];
        list.push({ n: v.n, endingNorm });
        openingGroups.set(opening, list);
      }
      const rivalEndingsByVerse = new Map<number, Set<string>>();
      for (const group of openingGroups.values()) {
        if (group.length < 2) continue;
        for (const item of group) {
          const rivals = new Set(group.filter((g) => g.n !== item.n).map((g) => g.endingNorm));
          rivalEndingsByVerse.set(item.n, rivals);
        }
      }

      for (let seed = 1; seed <= 50; seed++) {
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
                const rivals = rivalEndingsByVerse.get(verseNum);
                if (!rivals || rivals.size === 0) continue;
                const answerIdx = Number(q.answer);
                for (let i = 0; i < q.options.length; i++) {
                  if (i === answerIdx) continue;
                  const optAr = normalizeArabic((q.options[i] as { ar?: string }).ar ?? "");
                  expect(
                    rivals.has(optAr),
                    `Surah ${surah} v${verseNum} seed=${seed} ENDING_CHOICE served rival ending '${optAr}'`,
                  ).toBe(false);
                }
              }
            }
          }
        }
      }
    }, 150_000);
  }
});
