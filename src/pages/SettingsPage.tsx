// src/pages/SettingsPage.tsx
import { useEffect, useState } from "react";
import { Moon, Sun, Volume2, VolumeX, Vibrate, RotateCcw, Download, Upload, ChevronRight, ChevronDown, Check, AlertCircle, Bell, Mic, Trash2, Users, BookOpen, Wrench, ClipboardCopy, Share2, Loader2, Type } from "lucide-react";
import { ldb, DEFAULT_USER_PROFILE } from "../db/learningDb";
import { createBackupPayload, parseAndValidateBackup, restoreValidatedBackup } from "../services/backupService";
import { clearAutoBackup, saveAutoBackupNow } from "../services/autoBackupService";
import { bestReminderHour, syncDailyReminder } from "../services/reminderService";
import { loadFsrsTuningFromMeta, resetFsrsTuning } from "../services/fsrsTuningService";
import { getActiveProfile, profileAvatarLetter } from "../services/profileManager";
import {
  deleteSherpaModel,
  downloadSherpaModel,
  getSherpaModelStatus,
  MODEL_SIZE_MB,
  sherpaAsr,
  SHERPA_ONNX_VERSION,
} from "../services/sherpaAsr";
import {
  appendEventLog,
  exportAttemptLogJson,
  loadAttemptLog,
  shareAttemptLogJson,
} from "../services/recitationJudgeService";
import { SURAH_PACK_REGISTRY } from "../config/surahConfig";
import { PACE_MODE_LIST } from "../learning/pace";
import { GOAL_DEFS, hasAnyCoreGoal } from "../learning/tracks";
import {
  MUSHAF_FONTS,
  deleteMushafFont,
  downloadMushafFont,
  ensureMushafFontLoaded,
  getDownloadedMushafFontIds,
  getMushafFontCssStack,
  type MushafFontId,
} from "../services/mushafFontService";
import { usePreferencesStore, type MushafTheme } from "../store/usePreferencesStore";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { APP_VERSION } from "../appVersion";
interface Props {
  onBack: () => void;
  onOpenProfiles?: () => void;
  onOpenSurahs?: () => void;
  onOpenDevTools?: () => void;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFarsi = (n: number | string) =>
  String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);

const MUSHAF_PAPER_OPTIONS: readonly {
  id: MushafTheme;
  labelFa: string;
  swatchBg: string;
  swatchBorder: string;
}[] = [
  { id: "default", labelFa: "شاموا (حفظ)", swatchBg: "#FBF5E6", swatchBorder: "#C9B486" },
  { id: "green", labelFa: "سبز سنتی", swatchBg: "#F2F7F2", swatchBorder: "#7DA88B" },
  { id: "gold", labelFa: "طلایی", swatchBg: "#FAF0D7", swatchBorder: "#C89D3C" },
  { id: "night", labelFa: "شب", swatchBg: "#14181F", swatchBorder: "#3A4559" },
];

export default function SettingsPage({ onBack, onOpenProfiles, onOpenSurahs, onOpenDevTools }: Props) {
  const fontSize = usePreferencesStore((s) => s.arabicFontSize);
  const isDark = usePreferencesStore((s) => s.darkMode);
  const appTheme = usePreferencesStore((s) => s.appTheme);
  const mushafTheme = usePreferencesStore((s) => s.mushafTheme);
  const setMushafTheme = usePreferencesStore((s) => s.setMushafTheme);
  const mushafFont = usePreferencesStore((s) => s.mushafFont);
  const setMushafFont = usePreferencesStore((s) => s.setMushafFont);
  const soundEnabled = usePreferencesStore((s) => s.soundEnabled);
  const hapticsEnabled = usePreferencesStore((s) => s.hapticsEnabled);
  const paceMode = usePreferencesStore((s) => s.paceMode);
  const goals = usePreferencesStore((s) => s.goals);
  const setGoals = usePreferencesStore((s) => s.setGoals);
  const autoFollowMushaf = usePreferencesStore((s) => s.autoFollowMushaf);
  const tajweedColorsEnabled = usePreferencesStore((s) => s.tajweedColorsEnabled);
  const offlineAsrEnabled = usePreferencesStore((s) => s.offlineAsrEnabled);
  const activeSurah = usePreferencesStore((s) => s.activeSurah);
  const devMode = usePreferencesStore((s) => s.devMode);
  const toggleDevMode = usePreferencesStore((s) => s.toggleDevMode);
  const reminderEnabled = usePreferencesStore((s) => s.reminderEnabled);
  const reminderHourOverride = usePreferencesStore((s) => s.reminderHourOverride);
  const handleFontSizeChange = usePreferencesStore((s) => s.setArabicFontSize);
  const handleToggleTheme = usePreferencesStore((s) => s.toggleDarkMode);
  const handleAppThemeChange = usePreferencesStore((s) => s.setAppTheme);
  const handleToggleSound = usePreferencesStore((s) => s.toggleSoundEnabled);
  const handleToggleHaptics = usePreferencesStore((s) => s.toggleHapticsEnabled);
  const handlePaceModeChange = usePreferencesStore((s) => s.setPaceMode);
  const toggleAutoFollowMushaf = usePreferencesStore((s) => s.toggleAutoFollowMushaf);
  const toggleTajweedColorsEnabled = usePreferencesStore((s) => s.toggleTajweedColorsEnabled);
  const toggleOfflineAsrEnabled = usePreferencesStore((s) => s.toggleOfflineAsrEnabled);
  const setReminderEnabled = usePreferencesStore((s) => s.setReminderEnabled);
  const setReminderHourOverride = usePreferencesStore((s) => s.setReminderHourOverride);

  const [autoReminderHour, setAutoReminderHour] = useState<number>(20);
  const [versionCode, setVersionCode] = useState<string>("—");

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    CapApp.getInfo()
      .then((info) => {
        if (active && info.build) setVersionCode(info.build);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const [fsrsPersonalized, setFsrsPersonalized] = useState<boolean>(false);
  const [fsrsResetNotice, setFsrsResetNotice] = useState<string | null>(null);
  const [sherpaAvailable, setSherpaAvailable] = useState<boolean>(false);
  const [sherpaInstalled, setSherpaInstalled] = useState<boolean>(false);
  const [sherpaDownloading, setSherpaDownloading] = useState<boolean>(false);
  const [sherpaProgress, setSherpaProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [sherpaNotice, setSherpaNotice] = useState<string | null>(null);
  const [judgeLogCount, setJudgeLogCount] = useState<number>(0);
  const [judgeLogStatus, setJudgeLogStatus] = useState<string | null>(null);
  const [downloadedFonts, setDownloadedFonts] = useState<Set<MushafFontId>>(() => new Set(["kfgqpc-hafs"]));
  const [downloadingFont, setDownloadingFont] = useState<MushafFontId | null>(null);
  const [fontLoadedReady, setFontLoadedReady] = useState<boolean>(true);
  const [fontNotice, setFontNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getDownloadedMushafFontIds().then((ids) => {
      if (active) setDownloadedFonts(ids);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void ensureMushafFontLoaded(mushafFont).then((ok) => {
      if (active) setFontLoadedReady(ok);
    });
    return () => {
      active = false;
    };
  }, [mushafFont]);

  const handleSelectMushafFont = async (id: MushafFontId) => {
    if (downloadedFonts.has(id)) {
      setMushafFont(id);
      return;
    }
    setDownloadingFont(id);
    setFontNotice(null);
    try {
      await downloadMushafFont(id);
      const ids = await getDownloadedMushafFontIds();
      setDownloadedFonts(ids);
      setMushafFont(id);
      setFontLoadedReady(true);
    } catch (err) {
      setFontNotice(err instanceof Error ? err.message : "خطا در دانلود فونت");
    } finally {
      setDownloadingFont(null);
    }
  };

  const handleDeleteMushafFont = async (id: MushafFontId) => {
    await deleteMushafFont(id);
    const ids = await getDownloadedMushafFontIds();
    setDownloadedFonts(ids);
    if (mushafFont === id) setMushafFont("kfgqpc-hafs");
  };

  useEffect(() => {
    let active = true;
    void loadAttemptLog()
      .then((log) => {
        if (active) setJudgeLogCount(log.length);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleJudgeLogCopy = async () => {
    try {
      const json = await exportAttemptLogJson();
      await navigator.clipboard.writeText(json);
      setJudgeLogStatus(`لاگ ${toFarsi(judgeLogCount)} تلاش تلاوت کپی شد؛ آن را برای توسعه‌دهنده بفرستید.`);
    } catch {
      setJudgeLogStatus("کپی لاگ ناموفق بود؛ از دکمهٔ دانلود یا ارسال استفاده کنید.");
    }
  };

  const handleJudgeLogDownload = async () => {
    const json = await exportAttemptLogJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "recitation-judge-log.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setJudgeLogStatus("فایل لاگ داور دانلود شد؛ آن را برای توسعه‌دهنده بفرستید.");
  };

  const handleJudgeLogShare = async () => {
    try {
      const result = await shareAttemptLogJson();
      setJudgeLogStatus(
        result === "shared"
          ? "پنجرهٔ ارسال باز شد؛ لاگ را برای توسعه‌دهنده بفرستید."
          : "ارسال مستقیم در این دستگاه پشتیبانی نمی‌شود؛ از دکمهٔ دانلود استفاده کنید و فایل را دستی بفرستید.",
      );
    } catch {
      // لغو پنجرهٔ اشتراک‌گذاری توسط کاربر خطا نیست
      setJudgeLogStatus(null);
    }
  };

  useEffect(() => {
    let active = true;
    ldb.attempts.toArray().then((rows) => {
      if (active) setAutoReminderHour(bestReminderHour(rows));
    });
    loadFsrsTuningFromMeta().then((res) => {
      if (active) setFsrsPersonalized(res.personalized);
    });
    void Promise.all([sherpaAsr.isAvailable(), getSherpaModelStatus()]).then(([avail, st]) => {
      if (!active) return;
      setSherpaAvailable(avail);
      setSherpaInstalled(st.installed);
    });
    return () => {
      active = false;
    };
  }, []);

  const [showResetConfirm, setShowResetConfirm] = useState<boolean>(false);
  const [resetSuccess, setResetSuccess] = useState<boolean>(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  // Export JSON backup of user progress
  const handleExportBackup = async () => {
    try {
      const backupData = await createBackupPayload();

      const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `qasas_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert("خطا در ایجاد فایل پشتیبان: " + (e instanceof Error ? e.message : String(e)));
    }
  };

  // Import JSON backup with strict schema validation
  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const validated = parseAndValidateBackup(text);
      await restoreValidatedBackup(validated);
      await saveAutoBackupNow();

      setImportStatus("پشتیبان با موفقیت اعتبارسنجی و بازیابی شد! در حال به‌روزرسانی برنامه...");
      setTimeout(() => {
        if (typeof window !== "undefined") window.location.reload();
      }, 900);
    } catch (err) {
      alert("خطا در بارگذاری پشتیبان: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      e.target.value = "";
    }
  };

  // Full progress reset with double confirmation
  const handleResetProgress = async () => {
    try {
      await ldb.transaction("rw", [ldb.cards, ldb.attempts, ldb.confusions, ldb.unitProgress, ldb.profile, ldb.meta], async () => {
        await ldb.cards.clear();
        await ldb.attempts.clear();
        await ldb.confusions.clear();
        await ldb.profile.put({ ...DEFAULT_USER_PROFILE, updatedAt: Date.now() });
        const units = (await ldb.unitProgress.toArray()).sort((a, b) => a.unitId.localeCompare(b.unitId));
        for (const u of units) {
          u.unlocked = true;
          u.currentStage = 1;
          u.stagePassed = {};
          u.stageLessons = {};
          u.mastered = false;
          u.updatedAt = Date.now();
        }
        await ldb.unitProgress.bulkPut(units);
        // پاک‌کردن متادیتای پیشرفت کاربر (کارنامه‌ها، تسمیع، مدال‌ها، ماموریت‌ها و تیونینگ) بدون حذف پک‌های سوره و همگام‌سازی محتوا
        const allMeta = await ldb.meta.toArray();
        const resetKeys = allMeta
          .map((m) => m.key)
          .filter(
            (k) =>
              k === "examLog" ||
              k === "tasmiiLog" ||
              k === "precisionLog" ||
              k === "blindSpotPack" ||
              k === "chapterMedals" ||
              k === "chapterCelebrated" ||
              k === "storyRewarded" ||
              k === "ownedItems" ||
              k === "gemLedger" ||
              k === "debtFreezeLastAt" ||
              k === "fsrsTuning" ||
              k === "recitationFadeStreaks" ||
              k === "voiceReviewDay" ||
              k.startsWith("missionClaimed:") ||
              k.startsWith("chapterBossRewarded:"),
          );
        if (resetKeys.length > 0) {
          await ldb.meta.bulkDelete(resetKeys);
        }
      });
      await clearAutoBackup();

      setShowResetConfirm(false);
      setResetSuccess(true);
      setTimeout(() => setResetSuccess(false), 3000);
    } catch (e) {
      alert("خطا در ریست کردن پیشرفت: " + (e instanceof Error ? e.message : String(e)));
    }
  };

  return (
    <div dir="rtl" className="min-h-screen islamic-bg bg-termeh-bg dark:bg-lapis-bg text-slate-900 dark:text-slate-100 pb-24 select-none">
      {/* هدر یکپارچه */}
      <header className="app-header rose-header-motif">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-transform flex items-center justify-center"
              title="بازگشت"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
            <h1 className="text-base font-black text-slate-800 dark:text-slate-100">
              تنظیمات
            </h1>
          </div>
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-slate-500 dark:text-slate-400">
            نسخهٔ {toFarsi(APP_VERSION.replace(/\./g, "٫"))}{versionCode !== "—" ? ` (${toFarsi(versionCode)})` : ""}
          </span>
        </div>
      </header>

      <main className="max-w-2xl mx-auto p-4 sm:p-5 space-y-5">
        {/* ۱. ظاهر و خوانایی */}
        <section className="space-y-2">
          <h2 className="text-xs font-black text-slate-500 dark:text-slate-400 px-1">
            ظاهر و خوانایی
          </h2>
          <div className="app-card divide-y divide-termeh-border/60 dark:divide-lapis-border/50 overflow-hidden">
            {/* انتخاب پوسته (ترمه / رز) */}
            <div className="p-4 space-y-3">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                پالت رنگی برنامه
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleAppThemeChange("default")}
                  className={`min-h-[44px] p-3 rounded-2xl border text-right transition-all flex flex-col gap-2 ${
                    appTheme === "default"
                      ? "border-brand-primary bg-brand-primary/10"
                      : "border-termeh-border/80 dark:border-lapis-border/70 bg-termeh-bg/60 dark:bg-lapis-bg/60 hover:border-brand-primary/50"
                  }`}
                  aria-pressed={appTheme === "default"}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-800 dark:text-slate-100">
                      پیش‌فرض (ترمه)
                    </span>
                    {appTheme === "default" && (
                      <span className="w-4 h-4 rounded-full bg-brand-primary text-white flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: "#FAF7F2" }} />
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: "#00A896" }} />
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: "#F59E0B" }} />
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: "#0B132B" }} />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleAppThemeChange("rose")}
                  className={`min-h-[44px] p-3 rounded-2xl border text-right transition-all flex flex-col gap-2 ${
                    appTheme === "rose"
                      ? "border-brand-primary bg-brand-primary/10"
                      : "border-termeh-border/80 dark:border-lapis-border/70 bg-termeh-bg/60 dark:bg-lapis-bg/60 hover:border-brand-primary/50"
                  }`}
                  aria-pressed={appTheme === "rose"}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-800 dark:text-slate-100">
                      رز (گلاب‌فام)
                    </span>
                    {appTheme === "rose" && (
                      <span className="w-4 h-4 rounded-full bg-brand-primary text-white flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: "#FBF4F1" }} />
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: "#C9506B" }} />
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: "#C99A3C" }} />
                    <span className="w-4 h-4 rounded-full border border-black/15" style={{ backgroundColor: "#261620" }} />
                  </div>
                </button>
              </div>
            </div>

            {/* حالت تاریک (یک کلید واحد) */}
            <div className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {isDark ? <Moon className="w-4 h-4 text-brand-amber" /> : <Sun className="w-4 h-4 text-brand-amber" />}
                <div>
                  <span className="text-xs font-bold block text-slate-800 dark:text-slate-100">حالت تاریک</span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {appTheme === "rose" ? "آلویی عمیق برای مطالعه شب" : "لاجورد شب برای مطالعه آرام"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={handleToggleTheme}
                aria-pressed={isDark}
                aria-label="تغییر حالت تاریک"
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 after:content-[''] after:absolute after:-inset-y-2.5 after:inset-x-0 ${
                  isDark ? "bg-brand-primary" : "bg-slate-300 dark:bg-slate-600"
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                    isDark ? "left-0.5" : "right-0.5"
                  }`}
                />
              </button>
            </div>

            {/* اندازه قلم عربی */}
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800 dark:text-slate-100">اندازه قلم متن آیات</span>
                <span className="font-black text-brand-primaryDark dark:text-brand-primary">
                  {toFarsi(fontSize)} پیکسل
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[11px] text-slate-400">کوچک</span>
                <input
                  type="range"
                  min={22}
                  max={40}
                  step={2}
                  value={fontSize}
                  onChange={(e) => handleFontSizeChange(Number(e.target.value))}
                  className="min-h-[44px] flex-1 accent-brand-primary cursor-pointer"
                />
                <span className="text-[11px] text-slate-400">بزرگ</span>
              </div>
              <div
                className={`text-center p-3.5 rounded-2xl transition-colors ${
                  mushafTheme === "green"
                    ? "mushaf-paper-green"
                    : mushafTheme === "gold"
                    ? "mushaf-paper-gold"
                    : mushafTheme === "night"
                    ? "mushaf-paper-night"
                    : "mushaf-paper-default"
                }`}
                style={{
                  fontFamily: fontLoadedReady
                    ? getMushafFontCssStack(mushafFont)
                    : getMushafFontCssStack("kfgqpc-hafs"),
                  fontSize: `${fontSize}px`,
                  lineHeight: 2.1,
                }}
              >
                بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ ۝۱
              </div>
            </div>

            {/* رنگ کاغذ مصحف */}
            <div className="p-4 space-y-2.5">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                رنگ صفحهٔ قرآن
              </div>
              <div className="grid grid-cols-4 gap-2">
                {MUSHAF_PAPER_OPTIONS.map((opt) => {
                  const active = mushafTheme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMushafTheme(opt.id)}
                      className={`min-h-[44px] min-w-[44px] p-2.5 rounded-2xl border text-center transition-all flex flex-col items-center gap-1.5 ${
                        active
                          ? "border-brand-primary bg-brand-primary/10"
                          : "border-termeh-border/80 dark:border-lapis-border/70 bg-termeh-bg/60 dark:bg-lapis-bg/60"
                      }`}
                    >
                      <span
                        className="w-5 h-5 rounded-full border-2"
                        style={{ backgroundColor: opt.swatchBg, borderColor: opt.swatchBorder }}
                      />
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100">
                        {opt.labelFa}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* خط مصحف (قابل دانلود) */}
            <div className="p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Type className="w-4 h-4 text-brand-primary" />
                  خط قرآن (قابل دانلود)
                </span>
                {fontNotice && (
                  <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                    {fontNotice}
                  </span>
                )}
              </div>
              <div className="space-y-1.5">
                {MUSHAF_FONTS.map((f) => {
                  const isSelected = mushafFont === f.id;
                  const isCached = downloadedFonts.has(f.id);
                  const isBusy = downloadingFont === f.id;
                  return (
                    <div
                      key={f.id}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-2xl border text-xs ${
                        isSelected
                          ? "border-brand-primary bg-brand-primary/10"
                          : "border-termeh-border/80 dark:border-lapis-border/70 bg-termeh-bg/60 dark:bg-lapis-bg/60"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectMushafFont(f.id)}
                        disabled={isBusy}
                        className="min-h-[44px] flex-1 text-right min-w-0"
                      >
                        <div className="font-bold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                          {isSelected && <Check className="w-3.5 h-3.5 text-brand-primary shrink-0" />}
                          <span className="truncate">{f.nameFa}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {f.subtitleFa}
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isCached ? (
                          <>
                            <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                              آفلاین
                            </span>
                            {!f.bundled && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteMushafFont(f.id)}
                                title="حذف فونت دانلودشده"
                                className="min-h-[44px] min-w-[44px] p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleSelectMushafFont(f.id)}
                            disabled={isBusy}
                            className="min-h-[44px] px-2.5 py-1 rounded-xl bg-brand-primary text-white text-[10px] font-bold flex items-center gap-1 hover:brightness-105 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>دانلود ({toFarsi(f.sizeKb)} کیلوبایت)</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* ۲. یادگیری و مطالعه */}
        <section className="space-y-2">
          <h2 className="text-xs font-black text-slate-500 dark:text-slate-400 px-1">
            یادگیری و مطالعه
          </h2>
          <div className="app-card divide-y divide-termeh-border/60 dark:divide-lapis-border/50 overflow-hidden">
            {onOpenSurahs && (
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/12 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                      سورهٔ فعال: {activeSurah === 28 ? "سوره قصص" : `سوره شماره ${toFarsi(activeSurah)}`}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      نصب بسته‌های سوره و جابه‌جایی
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenSurahs}
                  className="min-h-[44px] py-1.5 px-3 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 font-bold text-xs shrink-0 transition-colors"
                >
                  تغییر سوره
                </button>
              </div>
            )}

            {/* هدف‌های یادگیری من */}
            <div className="p-4 space-y-2.5">
              <div>
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100">هدف‌های یادگیری من</div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  موارد انتخاب‌نشده از درس‌ها و مرور روزانه حذف می‌شوند؛ پیشرفتتان حفظ می‌ماند.
                </p>
              </div>
              <div className="space-y-1.5">
                {GOAL_DEFS.map((g) => {
                  const active = goals[g.id];
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        const next = { ...goals };
                        next[g.id] = !active;
                        if (hasAnyCoreGoal(next)) setGoals(next);
                      }}
                      className={`min-h-[44px] min-w-[44px] w-full p-2.5 rounded-2xl border transition-all flex items-center gap-3 ${
                        active
                          ? "bg-brand-primary/10 border-brand-primary/60"
                          : "bg-termeh-bg/60 dark:bg-lapis-bg/60 border-termeh-border/70 dark:border-lapis-border/60"
                      }`}
                    >
                      <span
                        className={`w-5 h-5 shrink-0 rounded-lg border flex items-center justify-center text-xs font-black ${
                          active
                            ? "bg-brand-primary border-brand-primary text-white"
                            : "border-slate-300 dark:border-slate-600 text-transparent"
                        }`}
                      >
                        ✓
                      </span>
                      <span className="flex-1 text-right">
                        <span className="block font-bold text-xs text-slate-800 dark:text-slate-100">{g.labelFa}</span>
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400">{g.descriptionFa}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* حالت سرعت */}
            <div className="p-4 space-y-2.5">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">سرعت و سقف مرور روزانه</div>
              <div className="segmented-track">
                {PACE_MODE_LIST.map((mode) => {
                  const active = paceMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => handlePaceModeChange(mode.id)}
                      className={`min-h-[44px] segmented-pill ${
                        active
                          ? "bg-termeh-card dark:bg-lapis-card text-brand-primaryDark dark:text-brand-primary shadow-sm"
                          : "text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {mode.labelFa} ({mode.dailyReviewCap.toLocaleString("fa-IR")})
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {PACE_MODE_LIST.find((m) => m.id === paceMode)?.descriptionFa}
              </p>
            </div>

            {/* یادآور روزانه */}
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Bell className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <span className="text-xs font-bold block text-slate-800 dark:text-slate-100">یادآور روزانه</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      ساعت {toFarsi(reminderHourOverride ?? autoReminderHour)}:۰۰{" "}
                      {reminderHourOverride === null ? "(خودکار)" : "(دستی)"}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !reminderEnabled;
                    setReminderEnabled(next);
                    void syncDailyReminder({ requestPermission: next });
                  }}
                  aria-pressed={reminderEnabled}
                  aria-label="فعال‌سازی یادآور روزانه"
                  className={`w-11 h-6 rounded-full transition-colors relative shrink-0 after:content-[''] after:absolute after:-inset-y-2.5 after:inset-x-0 ${
                    reminderEnabled ? "bg-brand-primary" : "bg-slate-300 dark:bg-slate-600"
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                      reminderEnabled ? "left-0.5" : "right-0.5"
                    }`}
                  />
                </button>
              </div>

              {reminderEnabled && (
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-termeh-bg/70 dark:bg-lapis-bg/60 border border-termeh-border/70 dark:border-lapis-border/60 text-xs">
                  <label className="font-semibold" htmlFor="reminder-hour-select">
                    ساعت یادآور:
                  </label>
                  <select
                    id="reminder-hour-select"
                    value={reminderHourOverride === null ? "auto" : String(reminderHourOverride)}
                    onChange={(e) => {
                      const val = e.target.value === "auto" ? null : Number(e.target.value);
                      setReminderHourOverride(val);
                      void syncDailyReminder({ requestPermission: false });
                    }}
                    className="min-h-[44px] rounded-lg border border-termeh-border dark:border-lapis-border bg-termeh-card dark:bg-lapis-card px-2.5 py-1 font-bold text-xs"
                  >
                    <option value="auto">خودکار ({toFarsi(autoReminderHour)}:۰۰)</option>
                    {Array.from({ length: 24 }, (_, h) => h).map((h) => (
                      <option key={h} value={h}>
                        ساعت {toFarsi(String(h).padStart(2, "0"))}:۰۰
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* گزینه‌های مصحف */}
            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold block text-slate-800 dark:text-slate-100">رنگ‌های تجوید در متن قرآن</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  نمایش رنگی احکام غنه، اخفا، ادغام، اقلاب، مد و قلقله
                </span>
              </div>
              <button
                type="button"
                onClick={toggleTajweedColorsEnabled}
                aria-pressed={tajweedColorsEnabled}
                aria-label="رنگ‌های تجوید در متن قرآن"
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 after:content-[''] after:absolute after:-inset-y-2.5 after:inset-x-0 ${
                  tajweedColorsEnabled ? "bg-brand-primary" : "bg-slate-300 dark:bg-slate-600"
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                    tajweedColorsEnabled ? "left-0.5" : "right-0.5"
                  }`}
                />
              </button>
            </div>

            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold block text-slate-800 dark:text-slate-100">دنبال‌کردن خودکار متن قرآن</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  نگه‌داشتن آیه فعال در مرکز صفحه هنگام پخش پیوسته
                </span>
              </div>
              <button
                type="button"
                onClick={toggleAutoFollowMushaf}
                aria-pressed={autoFollowMushaf}
                aria-label="دنبال‌کردن خودکار متن قرآن"
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 after:content-[''] after:absolute after:-inset-y-2.5 after:inset-x-0 ${
                  autoFollowMushaf ? "bg-brand-primary" : "bg-slate-300 dark:bg-slate-600"
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                    autoFollowMushaf ? "left-0.5" : "right-0.5"
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* ۳. صدا و لمس */}
        <section className="space-y-2">
          <h2 className="text-xs font-black text-slate-500 dark:text-slate-400 px-1">
            صدا و بازخورد لمسی
          </h2>
          <div className="app-card divide-y divide-termeh-border/60 dark:divide-lapis-border/50 overflow-hidden">
            <div className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {soundEnabled ? <Volume2 className="w-4 h-4 text-emerald-600" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">جلوه‌های صوتی درست/غلط</span>
              </div>
              <button
                type="button"
                onClick={handleToggleSound}
                aria-pressed={soundEnabled}
                aria-label="جلوه‌های صوتی"
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 after:content-[''] after:absolute after:-inset-y-2.5 after:inset-x-0 ${
                  soundEnabled ? "bg-brand-primary" : "bg-slate-300 dark:bg-slate-600"
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                    soundEnabled ? "left-0.5" : "right-0.5"
                  }`}
                />
              </button>
            </div>

            <div className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Vibrate className="w-4 h-4 text-sky-600" />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100">لرزش لمسی</span>
              </div>
              <button
                type="button"
                onClick={handleToggleHaptics}
                aria-pressed={hapticsEnabled}
                aria-label="لرزش لمسی"
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 after:content-[''] after:absolute after:-inset-y-2.5 after:inset-x-0 ${
                  hapticsEnabled ? "bg-brand-primary" : "bg-slate-300 dark:bg-slate-600"
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                    hapticsEnabled ? "left-0.5" : "right-0.5"
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* ۴. حساب و پشتیبان‌گیری */}
        <section className="space-y-2">
          <h2 className="text-xs font-black text-slate-500 dark:text-slate-400 px-1">
            حساب و پشتیبان‌گیری
          </h2>
          <div className="app-card divide-y divide-termeh-border/60 dark:divide-lapis-border/50 overflow-hidden">
            {onOpenProfiles && (
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-brand-primary text-white font-black text-xs flex items-center justify-center shrink-0">
                    {profileAvatarLetter(getActiveProfile().name)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                      پروفایل فعال: {getActiveProfile().name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      مدیریت چند کاربر با داده‌های جداگانه
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenProfiles}
                  className="min-h-[44px] py-1.5 px-3 rounded-xl bg-brand-primary/12 hover:bg-brand-primary/20 text-brand-primaryDark dark:text-brand-primary font-bold text-xs flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>تغییر</span>
                </button>
              </div>
            )}

            <div className="p-4 space-y-3">
              <div>
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100">پشتیبان‌گیری و انتقال داده‌ها</div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  پیشرفت و کارت‌های خود را ذخیره یا در دستگاه دیگری بازیابی کنید.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={handleExportBackup}
                  className="min-h-[44px] flex-1 py-2.5 px-4 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>خروجی پشتیبان</span>
                </button>

                <label className="min-h-[44px] flex-1 py-2.5 px-4 rounded-xl bg-termeh-bg hover:bg-black/5 dark:bg-lapis-bg dark:hover:bg-white/5 text-slate-800 dark:text-slate-200 border border-termeh-border dark:border-lapis-border font-bold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>بازیابی پشتیبان</span>
                  <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
                </label>
              </div>
              {importStatus && (
                <div className="p-2.5 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span>{importStatus}</span>
                </div>
              )}
            </div>

            <div className="p-4 space-y-2.5">
              <div className="text-xs font-bold text-rose-700 dark:text-rose-400">شروع دوباره</div>
              {!showResetConfirm ? (
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(true)}
                  className="min-h-[44px] w-full py-2.5 px-4 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-900 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>ریست کردن کل پیشرفت یادگیری</span>
                </button>
              ) : (
                <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs space-y-2.5">
                  <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-bold">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>آیا مطمئن هستید؟ این عمل غیرقابل بازگشت است.</span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleResetProgress}
                      className="min-h-[44px] flex-1 py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold transition-colors"
                    >
                      بله، پاک شود
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowResetConfirm(false)}
                      className="min-h-[44px] flex-1 py-2 px-3 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold transition-colors"
                    >
                      انصراف
                    </button>
                  </div>
                </div>
              )}
              {resetSuccess && (
                <div className="p-2.5 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span>پیشرفت با موفقیت ریست شد.</span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ۵. تنظیمات پیشرفته و آزمایشی (بسته به‌صورت پیش‌فرض) */}
        <section className="app-card overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="min-h-[44px] w-full p-4 flex items-center justify-between gap-2 text-right hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
          >
            <div className="flex items-center gap-2 text-xs font-black text-slate-700 dark:text-slate-200">
              <Wrench className="w-4 h-4 text-slate-500" />
              <span>تنظیمات پیشرفته و آزمایشی</span>
              {devMode && (
                <span className="px-2 py-0.5 rounded-full bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 text-[10px] font-black">
                  حالت تست روشن
                </span>
              )}
            </div>
            <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${showAdvanced ? "rotate-180" : ""}`} />
          </button>

          {showAdvanced && (
            <div className="divide-y divide-termeh-border/60 dark:divide-lapis-border/50 border-t border-termeh-border/60 dark:border-lapis-border/50">
              {/* FSRS Personal Tuning */}
              <div className="p-4 space-y-2.5">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  شخصی‌سازی زمان‌بندی مرور هوشمند
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  وضعیت فعلی: {fsrsPersonalized ? "زمان‌بندی شخصی‌سازی‌شده فعال است" : "پیش‌فرض استاندارد"}
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    await resetFsrsTuning();
                    setFsrsPersonalized(false);
                    setFsrsResetNotice("زمان‌بندی مرور هوشمند به حالت پیش‌فرض بازگشت.");
                    setTimeout(() => setFsrsResetNotice(null), 3000);
                  }}
                  className="min-h-[44px] w-full py-2 px-4 rounded-xl bg-termeh-bg hover:bg-black/5 dark:bg-lapis-bg dark:hover:bg-white/5 text-slate-800 dark:text-slate-200 border border-termeh-border dark:border-lapis-border font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>بازگشت زمان‌بندی مرور به پیش‌فرض</span>
                </button>
                {fsrsResetNotice && (
                  <div className="p-2.5 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
                    <Check className="w-4 h-4 text-emerald-600" />
                    <span>{fsrsResetNotice}</span>
                  </div>
                )}
              </div>

              {/* تشخیص گفتار آفلاین sherpa-onnx */}
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Mic className="w-4 h-4 text-teal-600" />
                    <span>تشخیص صدای آفلاین (نسخهٔ {SHERPA_ONNX_VERSION})</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-black">
                    آزمایشی
                  </span>
                </div>

                {!sherpaAvailable ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    تشخیص صدای آفلاین فقط در نسخهٔ اندروید فعال است. در مرورگر وب، تشخیص صدا به‌صورت آنلاین انجام می‌شود.
                  </p>
                ) : (
                  <div className="space-y-3 text-xs">
                    <div className="flex items-center justify-between p-3 rounded-xl bg-termeh-bg/60 dark:bg-lapis-bg/60 border border-termeh-border/70 dark:border-lapis-border/60">
                      <span className="font-semibold">استفاده از تشخیص صدای آفلاین</span>
                      <button
                        type="button"
                        disabled={!sherpaInstalled}
                        onClick={toggleOfflineAsrEnabled}
                        className={`w-11 h-6 rounded-full transition-colors relative shrink-0 after:content-[''] after:absolute after:-inset-y-2.5 after:inset-x-0 disabled:opacity-45 ${
                          offlineAsrEnabled && sherpaInstalled ? "bg-brand-primary" : "bg-slate-300 dark:bg-slate-600"
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                            offlineAsrEnabled && sherpaInstalled ? "left-0.5" : "right-0.5"
                          }`}
                        />
                      </button>
                    </div>

                    {sherpaProgress && sherpaDownloading && (
                      <div className="space-y-1">
                        <div className="h-2 w-full rounded-full bg-teal-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-teal-600 transition-all"
                            style={{
                              width:
                                sherpaProgress.total > 0
                                  ? `${Math.min(100, Math.round((sherpaProgress.loaded / sherpaProgress.total) * 100))}%`
                                  : "35%",
                            }}
                          />
                        </div>
                        <div className="text-[11px] text-slate-500">
                          در حال دانلود و بررسی سلامت فایل —{" "}
                          {sherpaProgress.total > 0
                            ? `${toFarsi(Math.min(100, Math.round((sherpaProgress.loaded / sherpaProgress.total) * 100)))}٪`
                            : `${toFarsi(Math.round(sherpaProgress.loaded / 1048576))} مگابایت`}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {!sherpaInstalled ? (
                        <button
                          type="button"
                          disabled={sherpaDownloading}
                          onClick={async () => {
                            setSherpaDownloading(true);
                            setSherpaNotice(null);
                            try {
                              await downloadSherpaModel((loaded, total) => setSherpaProgress({ loaded, total }));
                              setSherpaInstalled(true);
                              void appendEventLog("model_installed");
                              setSherpaNotice("بستهٔ تشخیص صدای آفلاین با موفقیت دانلود و تأیید شد.");
                            } catch (err) {
                              const st = await getSherpaModelStatus();
                              if (st.installed) {
                                setSherpaInstalled(true);
                                void appendEventLog("model_installed", "completed_in_background");
                                setSherpaNotice("مدل در پس‌زمینه کامل شد و اکنون نصب است.");
                              } else {
                                void appendEventLog(
                                  "model_error",
                                  err instanceof Error ? err.message : "unknown download error",
                                );
                                setSherpaNotice(err instanceof Error ? err.message : "خطا در دانلود مدل آفلاین.");
                              }
                            } finally {
                              setSherpaDownloading(false);
                              setSherpaProgress(null);
                            }
                          }}
                          className="min-h-[44px] flex-1 py-2 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-bold flex items-center justify-center gap-2"
                        >
                          <Download className="w-4 h-4" />
                          <span>دانلود بستهٔ تشخیص صدای آفلاین ({toFarsi(MODEL_SIZE_MB)} مگابایت)</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteSherpaModel();
                            setSherpaInstalled(false);
                            void appendEventLog("model_deleted");
                            setSherpaNotice("بستهٔ تشخیص صدای آفلاین از حافظه برنامه حذف شد.");
                          }}
                          className="min-h-[44px] flex-1 py-2 px-4 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold flex items-center justify-center gap-2"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>حذف بستهٔ تشخیص صدای آفلاین</span>
                        </button>
                      )}
                    </div>

                    {sherpaNotice && (
                      <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] font-bold">
                        {sherpaNotice}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* لاگ داور تلاوت */}
              <div className="p-4 space-y-2.5">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                  لاگ داور تلاوت ({toFarsi(judgeLogCount)} تلاش ثبت‌شده)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleJudgeLogCopy()}
                    className="min-h-[44px] py-2 px-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs flex items-center justify-center gap-1"
                  >
                    <ClipboardCopy className="w-3.5 h-3.5" />
                    <span>کپی</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleJudgeLogDownload()}
                    className="min-h-[44px] py-2 px-2 rounded-xl bg-slate-700 hover:bg-slate-800 text-white font-bold text-xs flex items-center justify-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>دانلود</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleJudgeLogShare()}
                    className="min-h-[44px] py-2 px-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs flex items-center justify-center gap-1"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>ارسال</span>
                  </button>
                </div>
                {judgeLogStatus && (
                  <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold">
                    {judgeLogStatus}
                  </div>
                )}
              </div>

              {/* داده‌های مرجع سوره */}
              <div className="p-4 space-y-2">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100">داده‌های مرجع (QUL)</div>
                {SURAH_PACK_REGISTRY.map((pack) => (
                  <div
                    key={pack.number}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-termeh-bg/60 dark:bg-lapis-bg/60 border border-termeh-border/70 dark:border-lapis-border/60 text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        سوره {pack.nameFa} ({pack.nameAr})
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {toFarsi(pack.verseCount)} آیه • {toFarsi(pack.unitCount)} نیم‌صفحه
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 font-bold text-[10px]">
                      فعال
                    </span>
                  </div>
                ))}
              </div>

              {/* حالت توسعه‌دهنده و تست سریع */}
              <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    حالت توسعه‌دهنده و تست سریع
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    باز کردن همهٔ مراحل و دسترسی به پنل تست
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={toggleDevMode}
                    aria-pressed={devMode}
                    aria-label="تغییر حالت توسعه‌دهنده"
                    className={`w-11 h-6 rounded-full transition-colors relative shrink-0 after:content-[''] after:absolute after:-inset-y-2.5 after:inset-x-0 ${
                      devMode ? "bg-violet-600" : "bg-slate-300 dark:bg-slate-600"
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full bg-white shadow-sm absolute top-0.5 transition-all ${
                        devMode ? "left-0.5" : "right-0.5"
                      }`}
                    />
                  </button>
                  {onOpenDevTools && (
                    <button
                      type="button"
                      onClick={onOpenDevTools}
                      className="min-h-[44px] py-1.5 px-3 rounded-xl bg-violet-100 dark:bg-violet-950/60 text-violet-800 dark:text-violet-300 font-bold text-xs"
                    >
                      پنل تست
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
