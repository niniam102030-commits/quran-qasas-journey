import "fake-indexeddb/auto";
import fs from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ldb, verseKey } from "../../db/learningDb";
import {
  CUSTOM_CATALOG_URL_STORAGE_KEY,
  SURAH_DELTA_SCHEMA,
  applySurahPackDelta,
  buildPackDownloadUrls,
  computePackContentHash,
  decodePackBytes,
  downloadSurahPackWithProgress,
  fetchPacksCatalog,
  findMatchingDelta,
  getCustomCatalogUrl,
  listInstalledSurahs,
  parseSurahPackFileInput,
  setCustomCatalogUrl,
  uninstallSurahPack,
  updateSurahPackSmart,
  validateAndInstallSurahPack,
  type PacksCatalogEntry,
  type SurahPackDeltaFile,
  type SurahPackFile,
} from "../surahPackService";
import { genConjunctionQuestion, genIrabQuestion, genWaqfQuestion, buildStandaloneWordSet } from "../../learning/precisionGen";
import { buildConnectionDrillQueue } from "../../learning/connectionDrills";
import { assembleExamQueue } from "../../learning/examEngine";
import {
  generateStructuralStageQuestions,
  generateStructuralUnitQuestions,
  type SimilarityMap,
} from "../../learning/structuralGen";
import { generateSemanticStageQuestions } from "../../learning/semanticGen";
import { loadTajweedData } from "../qulReferenceService";
import { useLearningStore } from "../../store/useLearningStore";
import { usePreferencesStore } from "../../store/usePreferencesStore";
import { newCard } from "../../learning/cardScheduler";
import type { BaseVerse, UnitPlan } from "../../types/learning";

async function loadRealSurah1Pack(): Promise<SurahPackFile> {
  const packPath = path.resolve(process.cwd(), "release", "packs", "surah-1.pack.json");
  const raw = await fs.readFile(packPath, "utf8");
  return JSON.parse(raw) as SurahPackFile;
}

describe("surahPackService", () => {
  beforeEach(async () => {
    await ldb.open();
    await Promise.all([
      ldb.baseVerses.clear(),
      ldb.unitProgress.clear(),
      ldb.questions.clear(),
      ldb.lexicon.clear(),
      ldb.chunks.clear(),
      ldb.meta.clear(),
      ldb.surahPacks.clear(),
      ldb.cards.clear(),
    ]);

    // کاشت داده‌های نمونه سوره ۲۸ برای اطمینان از مصون‌ماندن آن‌ها هنگام نصب/حذف پک دیگر
    await ldb.baseVerses.bulkPut([
      { id: verseKey(28, 1), surah: 28, n: 1, arText: "طسم", fa: "طا سین میم", words: [] },
      { id: verseKey(28, 2), surah: 28, n: 2, arText: "تِلْكَ آيَاتُ الْكِتَابِ الْمُبِينِ", fa: "...", words: [] },
    ]);
    await ldb.unitProgress.put({
      unitId: "u_p385b",
      unlocked: true,
      stagePassed: { 1: true, 2: true },
      currentStage: 3,
      mastered: false,
      updatedAt: 1700000000000,
    });
    await ldb.cards.put({
      ...newCard("vr:1"),
      stability: 4,
      difficulty: 4,
      elapsedDays: 1,
      scheduledDays: 2,
      reps: 1,
      lapses: 0,
      state: 2,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(CUSTOM_CATALOG_URL_STORAGE_KEY);
    }
  });

  it("rejects packs with mismatched SHA-256 hash before touching IndexedDB", async () => {
    const pack = await loadRealSurah1Pack();
    const expectedHash = await computePackContentHash(pack);
    expect(pack.contentHash).toBe(expectedHash);

    const tampered: SurahPackFile = {
      ...pack,
      base: {
        ...pack.base,
        verses: pack.base.verses.map((v, i) => (i === 0 ? { ...v, arText: "متن دستکاری شده" } : v)),
      },
    };

    await expect(validateAndInstallSurahPack(tampered)).rejects.toThrow(/SHA-256/);
    expect(await ldb.baseVerses.where("surah").equals(1).count()).toBe(0);
    expect(await ldb.surahPacks.get(1)).toBeUndefined();
    expect(await ldb.baseVerses.where("surah").equals(28).count()).toBe(2);
  });

  it("installs real surah-1 pack cleanly without overwriting Surah 28 and works with A1/A3/Exam", async () => {
    const pack = await loadRealSurah1Pack();
    const meta = await validateAndInstallSurahPack(pack);

    expect(meta.surah).toBe(1);
    expect(meta.verses).toBe(7);
    expect(meta.hasMergedContent).toBe(false);
    expect(meta.questionCount).toBe(0);

    // هم‌زیستی هر دو سوره بدون آسیب به سوره ۲۸
    expect(await ldb.baseVerses.where("surah").equals(1).count()).toBe(7);
    expect(await ldb.baseVerses.where("surah").equals(28).count()).toBe(2);
    expect((await ldb.unitProgress.get("u_p385b"))?.stagePassed?.[2]).toBe(true);

    const installed = await listInstalledSurahs();
    expect(installed.map((s) => s.surahNumber)).toEqual([28, 1]);

    // کارکرد مولدهای A1، دریل A3 و شبیه‌ساز آزمون روی پک بدون سؤال مرحله‌ای
    const verses1 = (await ldb.baseVerses.where("surah").equals(1).sortBy("n")) as unknown as BaseVerse[];
    const storedMeta = (await ldb.meta.get("surahPackMeta:1"))?.value as { units: UnitPlan[] };
    expect(storedMeta.units.length).toBeGreaterThanOrEqual(1);

    const standalone = buildStandaloneWordSet(verses1);
    const a1Questions = verses1.flatMap((v) => {
      const out = [];
      const c = genConjunctionQuestion(v, { lexiconSet: standalone, surah: 1 });
      if (c) out.push(c);
      const ir = genIrabQuestion(v, { surah: 1 });
      if (ir) out.push(ir);
      const wq = genWaqfQuestion(v, { surah: 1 });
      if (wq) out.push(wq);
      return out;
    });
    expect(a1Questions.length).toBeGreaterThan(0);

    const drills = buildConnectionDrillQueue({
      units: storedMeta.units,
      verses: verses1,
      surah: 1,
      seed: 20261124,
    });
    expect(drills.length).toBeGreaterThan(0);

    const exam = assembleExamQueue({
      scope: { type: "surah", id: "surah-1", labelFa: "کل سوره حمد" },
      units: storedMeta.units,
      verses: verses1,
      bankQuestions: [],
      lexiconSet: standalone,
      surah: 1,
      seed: 20261124,
    });
    expect(exam.queue.length).toBeGreaterThan(0);
    expect(exam.shortfallNotes.length).toBeGreaterThan(0);
  });

  it("uninstalls only the target surah pack and preserves Surah 28 data", async () => {
    const pack = await loadRealSurah1Pack();
    await validateAndInstallSurahPack(pack);
    expect(await ldb.baseVerses.where("surah").equals(1).count()).toBe(7);

    await expect(uninstallSurahPack(28)).rejects.toThrow();

    await uninstallSurahPack(1);
    expect(await ldb.baseVerses.where("surah").equals(1).count()).toBe(0);
    expect(await ldb.surahPacks.get(1)).toBeUndefined();
    expect(await ldb.meta.get("surahPackMeta:1")).toBeUndefined();

    // سوره ۲۸ دست‌نخورده مانده است
    expect(await ldb.baseVerses.where("surah").equals(28).count()).toBe(2);
    expect((await ldb.cards.get("vr:1"))?.stability).toBe(4);
    expect((await ldb.unitProgress.get("u_p385b"))?.stagePassed?.[1]).toBe(true);
  });

  it("returns empty catalog gracefully when offline", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")));
    const catalog = await fetchPacksCatalog();
    expect(catalog).toEqual([]);
  });

  it("decompresses gzipped packs transparently and passes SHA-256 verification", async () => {
    const pack = await loadRealSurah1Pack();
    const gzBytes = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(pack), "utf8")));

    const decoded = await decodePackBytes(gzBytes);
    expect(decoded.surah).toBe(1);
    expect(decoded.contentHash).toBe(pack.contentHash);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(gzBytes, { status: 200 })),
    );
    const downloaded = await downloadSurahPackWithProgress(
      "https://example.com/surah-1.pack.json.gz",
    );
    const meta = await validateAndInstallSurahPack(downloaded);
    expect(meta.surah).toBe(1);
    expect(meta.contentHash).toBe(pack.contentHash);
  });

  it("falls back to mirror URL when primary pack download fails", async () => {
    const pack = await loadRealSurah1Pack();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("server error", { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(pack), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const urls = buildPackDownloadUrls({
      url: "https://github.com/example/surah-1.pack.json",
      mirrors: ["https://cdn.example.com/surah-1.pack.json"],
    });
    const downloaded = await downloadSurahPackWithProgress(urls);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(downloaded.surah).toBe(1);
  });

  it("falls back to mirror catalog URL and resolves baseMirrors object format", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("Primary blocked"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            baseMirrors: ["https://r2.example.com/packs/"],
            packs: [
              {
                surah: 1,
                nameAr: "الفاتحة",
                nameFa: "سوره حمد",
                verses: 7,
                sizeKb: 6,
                url: "https://github.com/example/surah-1.pack.json.gz",
                contentHash: "a".repeat(64),
              },
            ],
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const catalog = await fetchPacksCatalog([
      "https://github.com/example/packs-catalog.json",
      "https://r2.example.com/packs-catalog.json",
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(catalog).toHaveLength(1);
    expect(catalog[0].mirrors).toEqual(["https://r2.example.com/packs/surah-1.pack.json.gz"]);
  });

  it("validates, stores, and clears custom catalog URLs safely", () => {
    if (typeof localStorage === "undefined") {
      const mem = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => { mem.set(k, v); },
        removeItem: (k: string) => { mem.delete(k); },
      });
    }
    expect(getCustomCatalogUrl()).toBe("");
    expect(() => setCustomCatalogUrl("javascript:alert(1)")).toThrow();
    setCustomCatalogUrl("https://my-cdn.example.com/packs-catalog.json");
    expect(getCustomCatalogUrl()).toBe("https://my-cdn.example.com/packs-catalog.json");
    setCustomCatalogUrl("");
    expect(getCustomCatalogUrl()).toBe("");
  });

  it("parses both plain JSON and gzipped local pack files", async () => {
    const pack = await loadRealSurah1Pack();
    const jsonBytes = Buffer.from(JSON.stringify(pack), "utf8");
    const gzBytes = gzipSync(jsonBytes);

    const fromPlain = await parseSurahPackFileInput({
      arrayBuffer: async () => jsonBytes.buffer.slice(jsonBytes.byteOffset, jsonBytes.byteOffset + jsonBytes.byteLength),
    });
    const fromGzip = await parseSurahPackFileInput({
      arrayBuffer: async () => gzBytes.buffer.slice(gzBytes.byteOffset, gzBytes.byteOffset + gzBytes.byteLength),
    });
    expect(fromPlain.contentHash).toBe(pack.contentHash);
    expect(fromGzip.contentHash).toBe(pack.contentHash);
  });

  it("matches, applies, and validates versioned delta patches while preserving user progress", async () => {
    const pack = await loadRealSurah1Pack();
    await validateAndInstallSurahPack(pack);

    // ثبت پیشرفت و کارت کاربر روی سوره ۱ تا مطمئن شویم پچ به آن آسیب نمی‌زند
    const installedUnits = await ldb.unitProgress.toArray();
    const s1Unit = installedUnits.find((u) => u.unitId.startsWith("s1_"))!;
    await ldb.unitProgress.put({
      ...s1Unit,
      stagePassed: { 3: true },
      currentStage: 4,
    });
    await ldb.cards.put({
      ...newCard("vr:1:2"),
      stability: 9,
      reps: 3,
      state: 2,
    });

    const newHash = "b".repeat(64);
    const catalogEntry: PacksCatalogEntry = {
      surah: 1,
      version: 2,
      nameAr: "الفاتحة",
      nameFa: "سوره حمد (فاتحه)",
      verses: 7,
      sizeKb: 22,
      url: "https://github.com/example/surah-1.pack.json.gz",
      contentHash: newHash,
      deltas: [
        {
          fromVersion: 1,
          toVersion: 2,
          fromContentHash: pack.contentHash,
          toContentHash: newHash,
          url: "https://github.com/example/surah-1.delta.v1-to-v2.json.gz",
          sizeKb: 2,
          encoding: "gzip",
        },
      ],
    };

    expect(findMatchingDelta(catalogEntry, pack.contentHash)?.toVersion).toBe(2);
    expect(findMatchingDelta(catalogEntry, "c".repeat(64))).toBeNull();

    const delta: SurahPackDeltaFile = {
      schema: SURAH_DELTA_SCHEMA,
      surah: 1,
      fromVersion: 1,
      toVersion: 2,
      fromContentHash: pack.contentHash,
      toContentHash: newHash,
      upsertQuestions: [
        {
          id: "q_delta_1",
          unitId: s1Unit.unitId,
          part: "A",
          type: "WORD_AR_TO_FA",
          shape: "choice",
          stage: 1,
          difficulty: 1,
          skill: "word",
          verse: 1,
          targets: ["w:s1_w1_001_001"],
          promptFa: "معنای این کلمه چیست؟",
          stem: { ar: "بِسْمِ" },
          options: [{ id: "o1", fa: "به نام" }],
          answer: "o1",
          explanationFa: "به نام",
        },
      ],
    };

    const gzDelta = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(delta), "utf8")));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(gzDelta, { status: 200 })));

    const res = await updateSurahPackSmart(catalogEntry, pack.contentHash);
    expect(res.usedDelta).toBe(true);
    expect(res.meta.version).toBe(2);
    expect(res.meta.contentHash).toBe(newHash);
    expect(res.meta.questionCount).toBe(1);

    // پیشرفت و کارت‌های کاربر کاملاً دست‌نخورده مانده‌اند
    expect((await ldb.unitProgress.get(s1Unit.unitId))?.stagePassed?.[3]).toBe(true);
    expect((await ldb.cards.get("vr:1:2"))?.stability).toBe(9);

    // رد شدن پچ با هش ناسازگار
    await expect(
      applySurahPackDelta({ ...delta, fromContentHash: "d".repeat(64) }),
    ).rejects.toThrow();
  });

  it("falls back to full pack when delta download fails in updateSurahPackSmart", async () => {
    const pack = await loadRealSurah1Pack();
    await validateAndInstallSurahPack(pack);

    const newPack: SurahPackFile = {
      ...pack,
      version: 2,
      base: {
        ...pack.base,
        verses: pack.base.verses.map((v, idx) => (idx === 0 ? { ...v, fa: "به‌روزرسانی ترجمه" } : v)),
      },
    };
    newPack.contentHash = await computePackContentHash(newPack);

    const catalogEntry: PacksCatalogEntry = {
      surah: 1,
      version: 2,
      nameAr: "الفاتحة",
      nameFa: "سوره حمد (فاتحه)",
      verses: 7,
      sizeKb: 22,
      url: "https://github.com/example/surah-1.pack.json",
      contentHash: newPack.contentHash,
      deltas: [
        {
          fromVersion: 1,
          toVersion: 2,
          fromContentHash: pack.contentHash,
          toContentHash: newPack.contentHash,
          url: "https://github.com/example/missing-delta.json.gz",
          sizeKb: 1,
        },
      ],
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(newPack), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await updateSurahPackSmart(catalogEntry, pack.contentHash);
    expect(res.usedDelta).toBe(false);
    expect(res.meta.version).toBe(2);
    expect(res.meta.contentHash).toBe(newPack.contentHash);
  });

  it("installs real gzipped Surah 29 (Al-Ankabut) pack and generates structural questions across all units", async () => {
    const gzPath = path.resolve(process.cwd(), "release", "packs", "surah-29.pack.json.gz");
    const gzBytes = new Uint8Array(await fs.readFile(gzPath));
    const pack = await decodePackBytes(gzBytes);

    expect(pack.schema).toBe("qasas.surah-pack.v1");
    expect(pack.surah).toBe(29);
    expect(pack.verses).toBe(69);
    expect(pack.nameFa).toBe("سوره عنکبوت");
    expect(pack.tajweed?.surah).toBe(29);
    expect(Object.keys(pack.tajweed?.verses ?? {}).length).toBeGreaterThan(60);
    expect(await computePackContentHash(pack)).toBe(pack.contentHash);

    const meta = await validateAndInstallSurahPack(pack);
    expect(meta.surah).toBe(29);
    expect(meta.units.length).toBe(16);
    expect(meta.hasMergedContent).toBe(true);
    const loadedTajweed = await loadTajweedData("s029", 29);
    expect(loadedTajweed?.surah).toBe(29);

    // اطمینان از مصون ماندن داده‌های سوره ۲۸
    expect(await ldb.baseVerses.get(verseKey(28, 1))).toBeTruthy();

    const storedVerses = await ldb.baseVerses.where("surah").equals(29).toArray();
    expect(storedVerses.length).toBe(69);
    const verses = storedVerses.sort((a, b) => a.n - b.n) as unknown as BaseVerse[];
    const allLexicon = await ldb.lexicon.filter((l) => l.unitId.startsWith("s29_")).toArray();
    const allChunks = await ldb.chunks.filter((c) => c.unitId.startsWith("s29_")).toArray();
    expect(allLexicon.length).toBe(976);
    expect(allChunks.length).toBe(69);

    const simMeta = await ldb.meta.get("surahSimilarity:29");
    const similarity = (simMeta?.value ?? {}) as SimilarityMap;

    let totalGenerated = 0;
    const minByUnit: Array<{ unitId: string; stage: number; count: number }> = [];
    for (const u of meta.units) {
      const unitVerses = verses.filter((v) => v.n >= u.verseFrom && v.n <= u.verseTo);
      const unitLexicon = allLexicon.filter((l) => l.unitId === u.id);
      const unitChunks = allChunks.filter((c) => c.unitId === u.id);

      for (const stage of [1, 2] as const) {
        const semQs = generateSemanticStageQuestions({
          surah: 29,
          unitId: u.id,
          stage,
          unitVerses,
          allVerses: verses,
          unitLexicon,
          allLexicon,
          unitChunks,
          allChunks,
          similarity,
        });
        totalGenerated += semQs.length;
        if (semQs.length < 4) {
          minByUnit.push({ unitId: u.id, stage, count: semQs.length });
        }
        expect(semQs.length).toBeGreaterThan(0);
      }

      for (const stage of [3, 4, 5, 6, 7, 8] as const) {
        const qs = generateStructuralStageQuestions({
          surah: 29,
          unitId: u.id,
          stage,
          unitVerses,
          allVerses: verses,
          similarity,
        });
        totalGenerated += qs.length;
        if (qs.length < 4) {
          minByUnit.push({ unitId: u.id, stage, count: qs.length });
        }
        expect(qs.length).toBeGreaterThan(0);
      }
    }
    expect(minByUnit).toEqual([]);
    expect(totalGenerated).toBeGreaterThan(900);

    // اجرای زندهٔ مراحل ۱ و ۲ در استور برای سوره ۲۹
    const memStorage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => memStorage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStorage.set(k, String(v));
      },
      removeItem: (k: string) => {
        memStorage.delete(k);
      },
    });
    const prevSurah = usePreferencesStore.getState().activeSurah;
    localStorage.setItem("active_surah", "29");
    usePreferencesStore.getState().setActiveSurah(29);
    try {
      // کاشت واحد تکمیل‌شده از سوره ۲۸ با سؤال NEXT_VERSE_CHOICE تا اطمینان حاصل شود به سوره ۲۹ نشت نمی‌کند
      await ldb.unitProgress.put({
        unitId: "u_p386a",
        unlocked: true,
        stagePassed: { 8: true },
        currentStage: 8,
        mastered: true,
        updatedAt: Date.now(),
      });
      await ldb.questions.put({
        id: "q_s28_leak_test",
        unitId: "u_p386a",
        stage: 8,
        skill: "sequence",
        type: "NEXT_VERSE_CHOICE",
        shape: "choice",
        difficulty: 2,
        targets: ["sq:8"],
        stem: { verse: 8, ar: "فَالْتَقَطَهُ آلُ فِرْعَوْنَ" },
        options: [{ id: "o1", ar: "وَقَالَتِ امْرَأَتُ فِرْعَوْنَ قُرَّتُ عَيْنٍ لِّي وَلَكَ" }],
        answer: "o1",
      });

      await useLearningStore.getState().startStage(meta.units[0].id, 1);
      const q1 = useLearningStore.getState().queue;
      expect(q1.length).toBeGreaterThan(0);
      expect(q1.some((q) => q.id === "q_s28_leak_test" || q.unitId === "u_p386a")).toBe(false);
      expect(q1.some((q) => q.type === "NEXT_VERSE_CHOICE" || q.type === "PREV_VERSE_CHOICE")).toBe(false);

      await useLearningStore.getState().startStage(meta.units[0].id, 2);
      expect(useLearningStore.getState().queue.length).toBeGreaterThan(0);
    } finally {
      usePreferencesStore.getState().setActiveSurah(prevSurah);
    }

    const firstUnit = meta.units[0];
    const lastUnit = meta.units[meta.units.length - 1];
    const firstTestOut = generateStructuralUnitQuestions({
      surah: 29,
      unitId: firstUnit.id,
      unitVerses: verses.filter((v) => v.n >= firstUnit.verseFrom && v.n <= firstUnit.verseTo),
      allVerses: verses,
      similarity,
    });
    const lastTestOut = generateStructuralUnitQuestions({
      surah: 29,
      unitId: lastUnit.id,
      unitVerses: verses.filter((v) => v.n >= lastUnit.verseFrom && v.n <= lastUnit.verseTo),
      allVerses: verses,
      similarity,
    });
    expect(firstTestOut.length).toBeGreaterThanOrEqual(10);
    expect(lastTestOut.length).toBeGreaterThanOrEqual(10);

    const drill = buildConnectionDrillQueue({
      units: meta.units,
      verses,
      surah: 29,
      seed: 20261227,
    });
    expect(drill.length).toBeGreaterThan(0);

    const exam = assembleExamQueue({
      scope: { type: "surah", id: "surah-29", labelFa: "کل سوره عنکبوت" },
      units: meta.units,
      verses,
      bankQuestions: [],
      surah: 29,
      seed: 20261227,
    });
    expect(exam.queue.length).toBeGreaterThan(0);

    await uninstallSurahPack(29);
    expect(await ldb.baseVerses.where("surah").equals(29).count()).toBe(0);
    expect(await loadTajweedData("s029", 29)).toBeNull();
    expect(await ldb.baseVerses.get(verseKey(28, 1))).toBeTruthy();
  }, 20_000);
});
