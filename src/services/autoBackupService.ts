// src/services/autoBackupService.ts
// پشتیبان‌گیری خودکار و بازیابی بی‌صدا روی حافظهٔ بومی اندروید (filesDir/auto-backup)
// تا در آپدیت‌های بعدی حتی اگر WebView IndexedDB پاک شود، پیشرفت کاربر از بین نرود.
import { Capacitor, registerPlugin } from "@capacitor/core";
import { ldb, type UnitProgressRow, type UserProfileRow } from "../db/learningDb";
import {
  createBackupPayload,
  parseAndValidateBackup,
  restoreValidatedBackup,
} from "./backupService";
import { setMeta } from "./metaStore";
import { getActiveProfileId } from "./profileManager";

const ONBOARDING_STORAGE_KEY = "qasas.onboardingDone.v1";

export interface NativeBackupStorage {
  saveBackup(opts: { profileId: string; payload: string }): Promise<{ ok: boolean; bytes?: number; updatedAt?: number }>;
  loadBackup(opts: { profileId: string }): Promise<{
    exists: boolean;
    payload?: string;
    bytes?: number;
    updatedAt?: number;
    fromFallback?: boolean;
  }>;
  clearBackup(opts: { profileId: string }): Promise<{ ok: boolean }>;
  getBackupInfo(opts: { profileId: string }): Promise<{ exists: boolean; bytes?: number; updatedAt?: number }>;
}

const nativeBackupPlugin: NativeBackupStorage | null =
  typeof window !== "undefined" && Capacitor.isNativePlatform()
    ? registerPlugin<NativeBackupStorage>("NativeBackup")
    : null;

let testStorageOverride: NativeBackupStorage | null | undefined = undefined;

export function setAutoBackupStorageForTest(adapter: NativeBackupStorage | null | undefined): void {
  testStorageOverride = adapter;
}

function getStorageAdapter(): NativeBackupStorage | null {
  if (testStorageOverride !== undefined) return testStorageOverride;
  return nativeBackupPlugin;
}

function resolveProfileId(profileId?: string): string {
  if (profileId && profileId.trim().length > 0) return profileId;
  try {
    return getActiveProfileId();
  } catch {
    return "main";
  }
}

export function hasMeaningfulProgress(data: {
  cards: readonly unknown[];
  attempts: readonly unknown[];
  unitProgress: readonly UnitProgressRow[];
  profile: UserProfileRow | null;
}): boolean {
  if (data.cards.length > 0 || data.attempts.length > 0) return true;
  if (
    data.unitProgress.some(
      (p) =>
        Object.values(p.stagePassed ?? {}).some(Boolean) ||
        Object.values(p.stageLessons ?? {}).some((n) => typeof n === "number" && n > 0),
    )
  ) {
    return true;
  }
  const prof = data.profile;
  if (!prof) return false;
  return (
    (prof.noorXp ?? 0) > 0 ||
    (prof.aqeeqGems ?? 0) > 0 ||
    (prof.chillehCurrentDays ?? 0) > 0 ||
    (prof.chillehBestDays ?? 0) > 0
  );
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let saveQueue: Promise<unknown> = Promise.resolve();

export function cancelScheduledAutoBackup(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

export async function saveAutoBackupNow(
  profileId?: string,
): Promise<{ saved: boolean; reason?: string; bytes?: number }> {
  const storage = getStorageAdapter();
  if (!storage) return { saved: false, reason: "unavailable" };

  cancelScheduledAutoBackup();

  const run = async (): Promise<{ saved: boolean; reason?: string; bytes?: number }> => {
    try {
      const activeId = resolveProfileId();
      const targetProfileId = resolveProfileId(profileId);
      if (profileId && targetProfileId !== activeId) {
        return { saved: false, reason: "profile_mismatch" };
      }
      const payload = await createBackupPayload();
      if (!hasMeaningfulProgress(payload)) {
        return { saved: false, reason: "empty_progress" };
      }
      const serialized = JSON.stringify(payload);
      const res = await storage.saveBackup({ profileId: targetProfileId, payload: serialized });
      if (!res?.ok) return { saved: false, reason: "error" };
      return { saved: true, bytes: res.bytes ?? serialized.length };
    } catch {
      return { saved: false, reason: "error" };
    }
  };

  const pending = saveQueue.then(run, run);
  saveQueue = pending.catch(() => undefined);
  return pending;
}

export function scheduleAutoBackup(delayMs = 1500): void {
  if (!getStorageAdapter()) return;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void saveAutoBackupNow();
  }, delayMs);
}

export async function restoreAutoBackupIfNeeded(profileId?: string): Promise<{
  restored: boolean;
  reason: string;
  cardsCount?: number;
  unitsWithProgress?: number;
}> {
  const storage = getStorageAdapter();
  if (!storage) return { restored: false, reason: "unavailable" };

  try {
    const [cards, attempts, unitProgress, profile] = await Promise.all([
      ldb.cards.toArray(),
      ldb.attempts.toArray(),
      ldb.unitProgress.toArray(),
      ldb.profile.get("main"),
    ]);

    if (
      hasMeaningfulProgress({
        cards,
        attempts,
        unitProgress,
        profile: profile ?? null,
      })
    ) {
      return { restored: false, reason: "already_has_progress" };
    }

    const targetProfileId = resolveProfileId(profileId);
    const loaded = await storage.loadBackup({ profileId: targetProfileId });
    if (!loaded?.exists || !loaded.payload) {
      return { restored: false, reason: "no_backup" };
    }

    const validated = parseAndValidateBackup(loaded.payload);
    if (!hasMeaningfulProgress(validated)) {
      return { restored: false, reason: "empty_backup" };
    }

    await restoreValidatedBackup(validated);
    await setMeta("onboardingDone", true);
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(ONBOARDING_STORAGE_KEY, "true");
      }
    } catch {
      // ignore storage access errors
    }

    const unitsWithProgress = validated.unitProgress.filter(
      (p) =>
        Object.values(p.stagePassed ?? {}).some(Boolean) ||
        Object.values(p.stageLessons ?? {}).some((n) => typeof n === "number" && n > 0),
    ).length;

    return {
      restored: true,
      reason: "restored",
      cardsCount: validated.cards.length,
      unitsWithProgress,
    };
  } catch {
    return { restored: false, reason: "error" };
  }
}

export async function clearAutoBackup(profileId?: string): Promise<void> {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const storage = getStorageAdapter();
  if (!storage) return;
  try {
    await storage.clearBackup({ profileId: resolveProfileId(profileId) });
  } catch {
    // ignore cleanup errors
  }
}
