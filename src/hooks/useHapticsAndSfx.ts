// src/hooks/useHapticsAndSfx.ts
import { useCallback } from "react";
import { usePreferencesStore } from "../store/usePreferencesStore";
import { isNoAudioToday } from "../services/noAudioService";

export type SfxType =
    | "snap-click"
    | "correct-chime"
    | "trap-shield"
    | "error-thud"
    | "stage-fanfare";

let sharedAudioCtx: AudioContext | null = null;
let recitationMicActive = false;

/** وقتی میکروفون تلاوت فعال است، افکت‌های صوتی کوتاه به‌طور خودکار ساکت می‌شوند. */
export function setRecitationMicActive(active: boolean): void {
    recitationMicActive = active;
}

export function isRecitationMicActive(): boolean {
    return recitationMicActive;
}

function getAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
        sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === "suspended") {
        void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
}

function playTone(
    ctx: AudioContext,
    opts: {
        freq: number;
        endFreq?: number;
        startOffset?: number;
        duration: number;
        volume: number;
        type?: OscillatorType;
        attack?: number;
    }
) {
    const start = ctx.currentTime + (opts.startOffset ?? 0);
    const end = start + opts.duration;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = opts.type ?? "sine";
    osc.frequency.setValueAtTime(opts.freq, start);
    if (opts.endFreq) {
        osc.frequency.exponentialRampToValueAtTime(opts.endFreq, end);
    }
    const attack = opts.attack ?? Math.min(0.014, opts.duration * 0.22);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(opts.volume, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(end + 0.015);
}

function playSynthesizedSfx(type: SfxType, soft = false) {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (soft) {
        switch (type) {
            case "snap-click":
                playTone(ctx, { freq: 420, endFreq: 280, duration: 0.04, volume: 0.045, type: "sine" });
                break;
            case "correct-chime":
                // نوای گرم و کوتاه کالیمبا (E5 -> A5)
                playTone(ctx, { freq: 659.25, duration: 0.16, volume: 0.1, type: "sine" });
                playTone(ctx, { freq: 880.0, startOffset: 0.08, duration: 0.24, volume: 0.11, type: "sine" });
                playTone(ctx, { freq: 1318.5, startOffset: 0.08, duration: 0.16, volume: 0.03, type: "sine" });
                break;
            case "error-thud":
                // هشدار بسیار ملایم چوبی (D4 -> Bb3)
                playTone(ctx, { freq: 293.66, endFreq: 255, duration: 0.11, volume: 0.09, type: "sine" });
                playTone(ctx, { freq: 233.08, endFreq: 210, startOffset: 0.085, duration: 0.15, volume: 0.085, type: "sine" });
                break;
            case "trap-shield":
                playTone(ctx, { freq: 587.33, duration: 0.14, volume: 0.09, type: "sine" });
                break;
            case "stage-fanfare":
                // آرپژ جشن کوتاه و آرام (C5-E5-G5-B5-C6)
                playTone(ctx, { freq: 523.25, duration: 0.18, volume: 0.09, type: "sine" });
                playTone(ctx, { freq: 659.25, startOffset: 0.09, duration: 0.18, volume: 0.09, type: "sine" });
                playTone(ctx, { freq: 783.99, startOffset: 0.18, duration: 0.2, volume: 0.1, type: "sine" });
                playTone(ctx, { freq: 1046.5, startOffset: 0.27, duration: 0.34, volume: 0.11, type: "sine" });
                break;
        }
        return;
    }

    switch (type) {
        case "snap-click":
            playTone(ctx, { freq: 560, endFreq: 310, duration: 0.038, volume: 0.075, type: "triangle" });
            break;
        case "correct-chime":
            // ناقوس لطیف موفقیت با هارمونیک ظریف (E5 -> G#5/B5 -> E6 shimmer)
            playTone(ctx, { freq: 523.25, duration: 0.16, volume: 0.15, type: "sine" });
            playTone(ctx, { freq: 659.25, startOffset: 0.065, duration: 0.2, volume: 0.16, type: "sine" });
            playTone(ctx, { freq: 783.99, startOffset: 0.13, duration: 0.28, volume: 0.17, type: "sine" });
            playTone(ctx, { freq: 1567.98, startOffset: 0.13, duration: 0.18, volume: 0.04, type: "sine" });
            break;
        case "error-thud":
            // هشدار کوتاه و مهربان، بدون تندی
            playTone(ctx, { freq: 293.66, endFreq: 245, duration: 0.11, volume: 0.14, type: "triangle" });
            playTone(ctx, { freq: 233.08, endFreq: 196, startOffset: 0.085, duration: 0.17, volume: 0.14, type: "sine" });
            break;
        case "trap-shield":
            playTone(ctx, { freq: 783.99, duration: 0.12, volume: 0.13, type: "sine" });
            playTone(ctx, { freq: 1046.5, startOffset: 0.07, duration: 0.18, volume: 0.14, type: "sine" });
            break;
        case "stage-fanfare":
            // جشن پایان جلسه و دستاورد (آرپژ شاد و متین)
            playTone(ctx, { freq: 523.25, duration: 0.17, volume: 0.15, type: "sine" }); // C5
            playTone(ctx, { freq: 659.25, startOffset: 0.085, duration: 0.18, volume: 0.15, type: "sine" }); // E5
            playTone(ctx, { freq: 783.99, startOffset: 0.17, duration: 0.21, volume: 0.16, type: "sine" }); // G5
            playTone(ctx, { freq: 987.77, startOffset: 0.255, duration: 0.24, volume: 0.14, type: "sine" }); // B5
            playTone(ctx, { freq: 1046.5, startOffset: 0.34, duration: 0.42, volume: 0.18, type: "sine" }); // C6
            playTone(ctx, { freq: 2093.0, startOffset: 0.34, duration: 0.26, volume: 0.04, type: "sine" }); // shimmer
            break;
    }
}

export function useHapticsAndSfx() {
    const soundEnabled = usePreferencesStore((s) => s.soundEnabled);
    const soundPack = usePreferencesStore((s) => s.soundPack);
    const hapticsEnabled = usePreferencesStore((s) => s.hapticsEnabled);

    const triggerHaptic = useCallback(
        (pattern: "light" | "success" | "warning" | "error") => {
            if (!hapticsEnabled || typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
            try {
                switch (pattern) {
                    case "light":
                        navigator.vibrate(14);
                        break;
                    case "success":
                        navigator.vibrate([18, 30, 28]);
                        break;
                    case "warning":
                        navigator.vibrate([28, 40, 28]);
                        break;
                    case "error":
                        navigator.vibrate([50, 35, 65]);
                        break;
                }
            } catch {
                // در مرورگرهای دسکتاپ بدون پشتیبانی ویبره نادیده گرفته می‌شود
            }
        },
        [hapticsEnabled]
    );

    const playSfx = useCallback(
        (type: SfxType) => {
            if (type === "snap-click") triggerHaptic("light");
            else if (type === "correct-chime" || type === "stage-fanfare")
                triggerHaptic("success");
            else if (type === "trap-shield") triggerHaptic("warning");
            else if (type === "error-thud") triggerHaptic("error");

            if (!soundEnabled || typeof window === "undefined") return;
            if (recitationMicActive || isNoAudioToday()) return;

            try {
                playSynthesizedSfx(type, soundPack === "soft");
            } catch {
                // نادیده گرفتن خطا در محیط‌های بدون Web Audio (مثل تست)
            }
        },
        [soundEnabled, soundPack, triggerHaptic]
    );

    return {
        playSfx,
        triggerHaptic,
    };
}