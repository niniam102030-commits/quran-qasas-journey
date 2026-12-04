// src/services/noAudioService.ts
// حالت «بدون صوت» برای امروز + صف فعالیت‌های صوتی معوق (مورد ۴)
import { ACTIVE_PROFILE_STORAGE_KEY, MAIN_PROFILE_ID } from "../db/learningDb";
import { getMeta, setMeta } from "./metaStore";

/** کلید جداگانه برای هر پروفایل؛ بدون این، حالت «بدون صوت» بین پروفایل‌ها نشت می‌کرد. */
function storageKey(): string {
  let pid = MAIN_PROFILE_ID;
  try {
    pid = localStorage.getItem(ACTIVE_PROFILE_STORAGE_KEY) || MAIN_PROFILE_ID;
  } catch {
    // ignore
  }
  return `no_audio_date:${pid}`;
}

function todayLocalIso(): string {
  const d = new Date();
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function isNoAudioToday(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(storageKey()) === todayLocalIso();
  } catch {
    return false;
  }
}

export function setNoAudioToday(on: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (on) localStorage.setItem(storageKey(), todayLocalIso());
    else localStorage.removeItem(storageKey());
  } catch {
    // نادیده گرفتن خطای حافظه
  }
}

export type DeferredAudioKind = "audioQuiz";

export interface DeferredAudioEntry {
  kind: DeferredAudioKind;
  date: string;
}

const META_KEY = "deferredAudio";

export async function getDeferredAudio(): Promise<DeferredAudioEntry[]> {
  return getMeta<DeferredAudioEntry[]>(META_KEY, []);
}

export async function addDeferredAudio(kind: DeferredAudioKind): Promise<void> {
  const list = await getDeferredAudio();
  const today = todayLocalIso();
  if (list.some((e) => e.kind === kind && e.date === today)) return;
  await setMeta(META_KEY, [...list, { kind, date: today }]);
}

export async function clearDeferredAudio(kind: DeferredAudioKind): Promise<void> {
  const list = await getDeferredAudio();
  await setMeta(
    META_KEY,
    list.filter((e) => e.kind !== kind),
  );
}
