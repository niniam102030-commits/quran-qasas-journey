// src/learning/globalVocab.ts
// بانک تسلط سراسری واژگان بین سوره‌ها (Cross-Surah Global Vocabulary Mastery)
// هر واژه با شکل عربی نرمال‌شده (بدون اعراب) در کل قرآن پیگیری می‌شود تا یادگیری در یک سوره به سوره‌های بعدی منتقل شود.
import { parseSurahCardKey } from "../config/surahConfig";
import { normalizeArabic } from "./mutashabihat";

export const GLOBAL_VOCAB_META_KEY = "globalVocabMastery";

export interface GlobalVocabRecord {
  arNorm: string;
  reps: number;
  correct: number;
  lapses: number;
  stability: number;
  lastReviewedAt: number;
  dueAt: number;
  surahsSeen: number[];
}

export function normalizeVocabKey(ar: string): string {
  return normalizeArabic(String(ar ?? ""))
    .replace(/[.,،؛:؟!«»()[\]\u06D6-\u06ED\s]+/g, "")
    .trim();
}

export function isGloballyMastered(
  rec: GlobalVocabRecord | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!rec) return false;
  if (rec.reps >= 2 && rec.correct >= 2 && rec.stability >= 5 && rec.lapses === 0) {
    return true;
  }
  return rec.stability >= 8 && rec.dueAt > nowMs;
}

export function updateGlobalVocabRecord(
  prev: GlobalVocabRecord | undefined,
  input: {
    arNorm: string;
    correct: boolean;
    surah: number;
    now?: Date;
    cardStability?: number;
    usedHint?: boolean;
  },
): GlobalVocabRecord {
  const nowMs = (input.now ?? new Date()).getTime();
  const base: GlobalVocabRecord = prev ?? {
    arNorm: input.arNorm,
    reps: 0,
    correct: 0,
    lapses: 0,
    stability: 0,
    lastReviewedAt: 0,
    dueAt: 0,
    surahsSeen: [],
  };

  const reps = base.reps + 1;
  const correct = base.correct + (input.correct ? 1 : 0);
  const lapses = base.lapses + (input.correct ? 0 : 1);

  let nextStability = base.stability;
  if (input.correct) {
    const step = input.usedHint ? 1.5 : 3.2;
    const growth = base.stability <= 0 ? step : base.stability * (input.usedHint ? 1.35 : 1.75) + 1;
    nextStability = Math.min(180, Math.max(growth, input.cardStability ?? 0));
  } else {
    nextStability = Math.max(0.5, base.stability * 0.4);
  }

  const intervalDays = input.correct ? Math.max(1, Math.round(nextStability)) : 0;
  const dueAt = nowMs + intervalDays * 86_400_000;
  const surahsSeen = base.surahsSeen.includes(input.surah)
    ? base.surahsSeen
    : [...base.surahsSeen, input.surah].sort((a, b) => a - b);

  return {
    arNorm: input.arNorm,
    reps,
    correct,
    lapses,
    stability: Number(nextStability.toFixed(2)),
    lastReviewedAt: nowMs,
    dueAt,
    surahsSeen,
  };
}

export function seedGlobalVocabKnown(
  prev: GlobalVocabRecord | undefined,
  input: { arNorm: string; surah: number; now?: Date; intervalDays?: number },
): GlobalVocabRecord {
  const nowMs = (input.now ?? new Date()).getTime();
  const intervalDays = input.intervalDays ?? 10;
  const surahsSeen = prev?.surahsSeen.includes(input.surah)
    ? prev.surahsSeen
    : [...(prev?.surahsSeen ?? []), input.surah].sort((a, b) => a - b);
  return {
    arNorm: input.arNorm,
    reps: Math.max(2, prev?.reps ?? 0),
    correct: Math.max(2, prev?.correct ?? 0),
    lapses: prev?.lapses ?? 0,
    stability: Math.max(intervalDays, prev?.stability ?? 0),
    lastReviewedAt: nowMs,
    dueAt: Math.max(nowMs + intervalDays * 86_400_000, prev?.dueAt ?? 0),
    surahsSeen,
  };
}

/**
 * اولویت‌دهی به واژگانِ هنوز تسلط‌نیافته در مرحلهٔ ۱:
 * پرسش‌هایی که همهٔ کلماتشان در کل قرآن از قبل تثبیت شده‌اند کنار گذاشته می‌شوند
 * و فقط در صورت نیاز برای پر شدن حداقلِ درس (minKeep) با کم‌مرورترین‌ها تکمیل می‌شوند.
 */
export function prioritizeUnmasteredStage1Questions<
  T extends {
    id: string;
    targets: string[];
    stem?: { wordId?: string; ar?: string };
    left?: Array<{ ar?: string }>;
  },
>(
  questions: readonly T[],
  globalMap: Record<string, GlobalVocabRecord> | null | undefined,
  wordArByWordId: Map<string, string>,
  nowMs: number = Date.now(),
  minKeep = 6,
): T[] {
  if (!globalMap || Object.keys(globalMap).length === 0 || questions.length <= minKeep) {
    return [...questions];
  }

  const unmastered: T[] = [];
  const mastered: Array<{ q: T; lastReviewedAt: number }> = [];

  for (const q of questions) {
    const arList: string[] = [];
    if (q.stem?.ar) arList.push(q.stem.ar);
    if (Array.isArray(q.left)) {
      for (const l of q.left) {
        if (l?.ar) arList.push(l.ar);
      }
    }
    if (arList.length === 0) {
      for (const t of q.targets ?? []) {
        const parsed = parseSurahCardKey(t);
        if (parsed?.kind === "w") {
          const ar = wordArByWordId.get(parsed.targetId) ?? wordArByWordId.get(t);
          if (ar) arList.push(ar);
        }
      }
    }

    if (arList.length === 0) {
      unmastered.push(q);
      continue;
    }

    const recs = arList.map((ar) => globalMap[normalizeVocabKey(ar)]);
    const allMastered = recs.every((r) => isGloballyMastered(r, nowMs));
    if (!allMastered) {
      unmastered.push(q);
    } else {
      const oldest = Math.min(...recs.map((r) => r?.lastReviewedAt ?? 0));
      mastered.push({ q, lastReviewedAt: oldest });
    }
  }

  if (unmastered.length >= minKeep) {
    return unmastered;
  }

  mastered.sort((a, b) => a.lastReviewedAt - b.lastReviewedAt);
  const needed = minKeep - unmastered.length;
  return [...unmastered, ...mastered.slice(0, needed).map((m) => m.q)];
}
