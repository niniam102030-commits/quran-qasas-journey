import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ldb } from "../../db/learningDb";
import { newCard } from "../../learning/cardScheduler";
import { getMeta } from "../metaStore";
import {
  clearAutoBackup,
  hasMeaningfulProgress,
  restoreAutoBackupIfNeeded,
  saveAutoBackupNow,
  setAutoBackupStorageForTest,
  type NativeBackupStorage,
} from "../autoBackupService";

function createInMemoryNativeStorage(): {
  store: Map<string, { payload: string; updatedAt: number }>;
  adapter: NativeBackupStorage;
} {
  const store = new Map<string, { payload: string; updatedAt: number }>();
  const adapter: NativeBackupStorage = {
    async saveBackup({ profileId, payload }) {
      const updatedAt = Date.now();
      store.set(profileId, { payload, updatedAt });
      return { ok: true, bytes: payload.length, updatedAt };
    },
    async loadBackup({ profileId }) {
      const entry = store.get(profileId);
      if (!entry) return { exists: false };
      return {
        exists: true,
        payload: entry.payload,
        bytes: entry.payload.length,
        updatedAt: entry.updatedAt,
        fromFallback: false,
      };
    },
    async clearBackup({ profileId }) {
      store.delete(profileId);
      return { ok: true };
    },
    async getBackupInfo({ profileId }) {
      const entry = store.get(profileId);
      if (!entry) return { exists: false };
      return { exists: true, bytes: entry.payload.length, updatedAt: entry.updatedAt };
    },
  };
  return { store, adapter };
}

describe("autoBackupService (native update persistence)", () => {
  let mem: ReturnType<typeof createInMemoryNativeStorage>;

  beforeEach(async () => {
    await ldb.delete();
    await ldb.open();
    mem = createInMemoryNativeStorage();
    setAutoBackupStorageForTest(mem.adapter);
  });

  afterEach(() => {
    setAutoBackupStorageForTest(undefined);
  });

  it("refuses to overwrite existing native backup when IndexedDB progress is empty", async () => {
    await mem.adapter.saveBackup({ profileId: "main", payload: '{"sentinel":true}' });
    // Even if unitProgress has unlocked rows with zero stages/lessons, progress is still empty
    await ldb.unitProgress.put({
      unitId: "u_p385b",
      unlocked: true,
      stagePassed: {},
      stageLessons: {},
      currentStage: 1,
      mastered: false,
      updatedAt: Date.now(),
    });

    const res = await saveAutoBackupNow("main");
    expect(res).toEqual({ saved: false, reason: "empty_progress" });
    expect(mem.store.get("main")?.payload).toBe('{"sentinel":true}');
  });

  it("saves progress and automatically restores after a full IndexedDB wipe", async () => {
    const card = newCard("w:w28_002_001");
    await ldb.cards.put(card);
    await ldb.attempts.add({
      qid: "q_1",
      unitId: "u_p385b",
      stage: 1,
      at: 1_700_000_000_000,
      correct: true,
      usedHint: false,
      responseMs: 1200,
      perTarget: { "w:w28_002_001": true },
      sessionType: "STAGE",
    });
    await ldb.unitProgress.put({
      unitId: "u_p385b",
      unlocked: true,
      stagePassed: { 1: true },
      stageLessons: { 1: 2 },
      currentStage: 2,
      mastered: false,
      updatedAt: 1_700_000_000_000,
    });
    await ldb.profile.put({
      id: "main",
      chillehCurrentDays: 3,
      chillehBestDays: 5,
      chillehStage: 7,
      lastActivityDate: "2026-12-06",
      chillehShieldActive: false,
      noorXp: 120,
      aqeeqGems: 15,
      updatedAt: 1_700_000_000_000,
    });

    const saveRes = await saveAutoBackupNow("main");
    expect(saveRes.saved).toBe(true);
    expect(mem.store.has("main")).toBe(true);

    // Simulate WebView IndexedDB wipe during an in-place APK update
    await ldb.delete();
    await ldb.open();
    expect(await ldb.cards.count()).toBe(0);
    expect(await ldb.unitProgress.count()).toBe(0);

    const restoreRes = await restoreAutoBackupIfNeeded("main");
    expect(restoreRes).toEqual({
      restored: true,
      reason: "restored",
      cardsCount: 1,
      unitsWithProgress: 1,
    });
    expect(await ldb.cards.count()).toBe(1);
    expect(await ldb.attempts.count()).toBe(1);
    const u1 = await ldb.unitProgress.get("u_p385b");
    expect(u1?.stagePassed[1]).toBe(true);
    expect(u1?.currentStage).toBe(2);
    const prof = await ldb.profile.get("main");
    expect(prof?.noorXp).toBe(120);
    expect(await getMeta<boolean>("onboardingDone", false)).toBe(true);
  });

  it("does not overwrite live IndexedDB progress during restore check", async () => {
    await ldb.profile.put({
      id: "main",
      chillehCurrentDays: 1,
      chillehBestDays: 1,
      chillehStage: 7,
      lastActivityDate: "2026-12-06",
      chillehShieldActive: false,
      noorXp: 50,
      aqeeqGems: 0,
      updatedAt: Date.now(),
    });
    await saveAutoBackupNow("main");

    // Live DB advances to 200 XP
    await ldb.profile.update("main", { noorXp: 200 });
    const restoreRes = await restoreAutoBackupIfNeeded("main");
    expect(restoreRes).toEqual({ restored: false, reason: "already_has_progress" });
    expect((await ldb.profile.get("main"))?.noorXp).toBe(200);
  });

  it("clearAutoBackup prevents deleted progress from resurrecting on next launch", async () => {
    await ldb.cards.put(newCard("w:w28_002_001"));
    await saveAutoBackupNow("main");
    expect(mem.store.has("main")).toBe(true);

    await clearAutoBackup("main");
    expect(mem.store.has("main")).toBe(false);

    await ldb.delete();
    await ldb.open();
    const restoreRes = await restoreAutoBackupIfNeeded("main");
    expect(restoreRes).toEqual({ restored: false, reason: "no_backup" });
  });

  it("hasMeaningfulProgress detects zero vs non-zero progress accurately", () => {
    expect(
      hasMeaningfulProgress({
        cards: [],
        attempts: [],
        unitProgress: [
          {
            unitId: "u_p385b",
            unlocked: true,
            stagePassed: {},
            stageLessons: {},
            currentStage: 1,
            mastered: false,
            updatedAt: 0,
          },
        ],
        profile: null,
      }),
    ).toBe(false);
  });
});
