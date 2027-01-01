// src/pages/SurahsPage.tsx
// مدیریت پک‌های چندسوره‌ای (بخش D): نمایش سوره‌های نصب‌شده، کاتالوگ آنلاین، دانلود با SHA-256، واردکردن فایل محلی و جابه‌جایی سوره
import { useEffect, useState } from "react";
import {
  ChevronRight,
  BookOpen,
  Download,
  CheckCircle2,
  Trash2,
  Upload,
  ShieldCheck,
  WifiOff,
  Loader2,
  Sparkles,
  Globe,
  ChevronDown,
  RotateCcw,
} from "lucide-react";
import {
  buildPackDownloadUrls,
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
  type InstalledSurahInfo,
  type PacksCatalogEntry,
} from "../services/surahPackService";
import { getActiveProfile } from "../services/profileManager";
import { usePreferencesStore } from "../store/usePreferencesStore";

interface Props {
  onBack: () => void;
}

const farsiDigits = "۰۱۲۳۴۵۶۷۸۹";
const toFarsi = (n: number | string) => String(n).replace(/[0-9]/g, (d) => farsiDigits[Number(d)]);

export default function SurahsPage({ onBack }: Props) {
  const activeSurah = usePreferencesStore((s) => s.activeSurah);
  const setActiveSurah = usePreferencesStore((s) => s.setActiveSurah);

  const [installed, setInstalled] = useState<InstalledSurahInfo[]>([]);
  const [catalog, setCatalog] = useState<PacksCatalogEntry[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [loadingInstalled, setLoadingInstalled] = useState(true);
  const [downloadState, setDownloadState] = useState<{
    surah: number;
    loadedBytes: number;
    totalBytes: number;
    stage: "downloading" | "verifying";
  } | null>(null);
  const [confirmDeleteSurah, setConfirmDeleteSurah] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [showSourceSettings, setShowSourceSettings] = useState(false);
  const [savedCustomSource, setSavedCustomSource] = useState<string>(() => getCustomCatalogUrl());
  const [sourceInput, setSourceInput] = useState<string>(() => getCustomCatalogUrl());

  const refreshInstalled = async () => {
    setLoadingInstalled(true);
    try {
      const list = await listInstalledSurahs();
      setInstalled(list);
    } finally {
      setLoadingInstalled(false);
    }
  };

  const loadCatalog = async () => {
    setLoadingCatalog(true);
    try {
      const list = await fetchPacksCatalog();
      setCatalog(list);
    } catch {
      setCatalog([]);
    } finally {
      setLoadingCatalog(false);
    }
  };

  useEffect(() => {
    void refreshInstalled();
    void loadCatalog();
  }, []);

  const handleActivateSurah = (surahNumber: number) => {
    setActiveSurah(surahNumber);
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  const handleDownloadAndInstall = async (entry: PacksCatalogEntry) => {
    if (downloadState) return;
    setNotice(null);
    setDownloadState({
      surah: entry.surah,
      loadedBytes: 0,
      totalBytes: entry.sizeKb * 1024,
      stage: "downloading",
    });
    try {
      const pack = await downloadSurahPackWithProgress(
        buildPackDownloadUrls(entry),
        (loadedBytes, totalBytes) => {
          setDownloadState({
            surah: entry.surah,
            loadedBytes,
            totalBytes: totalBytes || entry.sizeKb * 1024,
            stage: "downloading",
          });
        },
      );
      setDownloadState({
        surah: entry.surah,
        loadedBytes: entry.sizeKb * 1024,
        totalBytes: entry.sizeKb * 1024,
        stage: "verifying",
      });
      const meta = await validateAndInstallSurahPack(pack);
      await refreshInstalled();
      setNotice({
        kind: "ok",
        text: `بستهٔ «${meta.nameFa}» پس از تأیید اصالت با موفقیت نصب شد.`,
      });
    } catch (e) {
      setNotice({
        kind: "err",
        text: e instanceof Error ? e.message : "خطا در دریافت یا نصب بستهٔ سوره.",
      });
    } finally {
      setDownloadState(null);
    }
  };

  const handleImportLocalPack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice(null);
    try {
      const parsed = await parseSurahPackFileInput(file);
      const meta = await validateAndInstallSurahPack(parsed);
      await refreshInstalled();
      setNotice({
        kind: "ok",
        text: `فایل بستهٔ «${meta.nameFa}» با موفقیت نصب شد.`,
      });
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "فایل بستهٔ سوره معتبر نیست.",
      });
    } finally {
      e.target.value = "";
    }
  };

  const handleUninstall = async (surahNumber: number) => {
    setNotice(null);
    try {
      const wasActive = activeSurah === surahNumber;
      await uninstallSurahPack(surahNumber);
      setConfirmDeleteSurah(null);
      await refreshInstalled();
      if (wasActive && typeof window !== "undefined") {
        window.location.reload();
        return;
      }
      setNotice({ kind: "ok", text: "بستهٔ سوره حذف شد. اطلاعات سایر سوره‌ها و کاربران دست‌نخورده ماندند." });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    }
  };

  const handleUpdateSurah = async (entry: PacksCatalogEntry, installedHash: string | undefined) => {
    if (downloadState) return;
    setNotice(null);
    const matchingDelta = findMatchingDelta(entry, installedHash);
    const estKb = matchingDelta?.sizeKb ?? entry.sizeKb;
    setDownloadState({
      surah: entry.surah,
      loadedBytes: 0,
      totalBytes: estKb * 1024,
      stage: "downloading",
    });
    try {
      const { meta, usedDelta } = await updateSurahPackSmart(
        entry,
        installedHash,
        (loadedBytes, totalBytes) => {
          setDownloadState({
            surah: entry.surah,
            loadedBytes,
            totalBytes: totalBytes || estKb * 1024,
            stage: "downloading",
          });
        },
      );
      await refreshInstalled();
      setNotice({
        kind: "ok",
        text: usedDelta
          ? `بروزرسانی سبک «${meta.nameFa}» (نسخهٔ ${toFarsi(meta.version ?? 1)}) بدون دانلود مجدد کل بسته اعمال شد.`
          : `بستهٔ «${meta.nameFa}» به نسخهٔ ${toFarsi(meta.version ?? 1)} بروزرسانی شد.`,
      });
    } catch (e) {
      setNotice({
        kind: "err",
        text: e instanceof Error ? e.message : "خطا در بروزرسانی بستهٔ سوره.",
      });
    } finally {
      setDownloadState(null);
    }
  };

  const installedSet = new Set(installed.map((s) => s.surahNumber));
  const catalogBySurah = new Map(catalog.map((c) => [c.surah, c]));
  const downloadableCatalog = catalog.filter((c) => !installedSet.has(c.surah) && c.surah !== 28);
  const activeProfile = getActiveProfile();

  return (
    <div dir="rtl" className="min-h-screen islamic-bg bg-termeh-bg dark:bg-lapis-bg text-slate-900 dark:text-slate-100 pb-24">
      <header className="app-header flex items-center justify-between gap-2 px-4 py-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
            title="بازگشت"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
          <div>
            <h1 className="text-base font-extrabold text-[#8a5b29] dark:text-amber-400">
              بسته‌های سوره و انتخاب سورهٔ فعال
            </h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              پروفایل فعال: {activeProfile.name} • نصب و جابه‌جایی ایمن با راستی‌آزمایی SHA-256
            </p>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto p-4 sm:p-6 space-y-5">
        {notice && (
          <div
            role="status"
            className={`p-3.5 rounded-2xl border text-xs font-bold ${
              notice.kind === "ok"
                ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                : "bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200"
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* سوره‌های نصب‌شده روی این پروفایل */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-[#028090]" />
              <span>سوره‌های نصب‌شده</span>
            </h2>
            <label className="min-h-[44px] py-1.5 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>بارگذاری فایل بسته (.json / .gz)</span>
              <input type="file" accept=".json,.gz,.pack.json,.pack.json.gz" onChange={handleImportLocalPack} className="hidden" />
            </label>
          </div>

          {loadingInstalled ? (
            <div className="p-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>در حال بارگذاری سوره‌های نصب‌شده...</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {installed.map((s) => {
                const isActive = activeSurah === s.surahNumber;
                const confirming = confirmDeleteSurah === s.surahNumber;
                const onlineEntry = !s.builtIn ? catalogBySurah.get(s.surahNumber) : undefined;
                const hasUpdate = Boolean(
                  onlineEntry &&
                    s.contentHash &&
                    onlineEntry.contentHash.toLowerCase() !== s.contentHash.toLowerCase(),
                );
                const matchingDelta =
                  hasUpdate && onlineEntry ? findMatchingDelta(onlineEntry, s.contentHash) : null;
                const isUpdating = downloadState?.surah === s.surahNumber;
                return (
                  <div
                    key={s.surahNumber}
                    className={`p-4 rounded-3xl bg-termeh-card dark:bg-lapis-card border-2 space-y-2.5 shadow-sm ${
                      isActive
                        ? "border-brand-primary"
                        : "border-termeh-border dark:border-lapis-border"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-black text-slate-800 dark:text-white">
                            {s.nameFa} {s.nameAr ? `(${s.nameAr})` : ""}
                          </span>
                          {s.version && s.version > 1 && (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-bold">
                              نسخه {toFarsi(s.version)}
                            </span>
                          )}
                          {isActive && (
                            <span className="px-2 py-0.5 rounded-full bg-teal-600 text-white text-[10px] font-black flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>سورهٔ فعال</span>
                            </span>
                          )}
                          {s.builtIn && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-bold">
                              سورهٔ پایه
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          سوره شماره {toFarsi(s.surahNumber)} • {toFarsi(s.verses)} آیه • {toFarsi(s.unitCount)} واحد نیم‌صفحه‌ای
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        {hasUpdate && onlineEntry && (
                          <button
                            type="button"
                            disabled={downloadState !== null}
                            onClick={() => void handleUpdateSurah(onlineEntry, s.contentHash)}
                            className="min-h-[44px] py-2 px-3.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>
                              {isUpdating
                                ? "در حال بروزرسانی..."
                                : matchingDelta
                                ? `بروزرسانی سبک (${toFarsi(matchingDelta.sizeKb)} کیلوبایت)`
                                : `بروزرسانی (${toFarsi(onlineEntry.sizeKb)} کیلوبایت)`}
                            </span>
                          </button>
                        )}
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => handleActivateSurah(s.surahNumber)}
                            className="min-h-[44px] py-2 px-4 rounded-xl bg-brand-recite hover:brightness-105 text-white text-xs font-black transition-all"
                          >
                            فعال‌کردن این سوره
                          </button>
                        )}
                        {!s.builtIn && !confirming && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSurah(s.surahNumber)}
                            className="min-h-[44px] min-w-[44px] p-2 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800"
                            title="حذف این پک"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span
                        className={`px-2 py-0.5 rounded-lg font-bold ${
                          s.hasMergedContent
                            ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                            : "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300"
                        }`}
                      >
                        {s.hasMergedContent
                          ? "دارای مراحل ۸گانه و مجموعهٔ کامل تمرین"
                          : "متن قرآن، صوت، ازبرخوانی، پیوستگی آیات و آزمون تخصصی (بدون مراحل ۱ تا ۸)"}
                      </span>
                      {s.contentHash && (
                        <span className="inline-flex items-center gap-1 text-slate-400 font-mono text-[10px]">
                          <ShieldCheck className="w-3 h-3 text-teal-600" />
                          SHA-256: {s.contentHash.slice(0, 12)}…
                        </span>
                      )}
                    </div>

                    {confirming && (
                      <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-rose-800 dark:text-rose-200">
                          آیا بستهٔ «{s.nameFa}» حذف شود؟ (پیشرفت سوره قصص و سایر سوره‌ها محفوظ می‌ماند)
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleUninstall(s.surahNumber)}
                            className="min-h-[44px] py-1.5 px-3 rounded-xl bg-rose-600 text-white font-bold"
                          >
                            بله، حذف شود
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSurah(null)}
                            className="min-h-[44px] py-1.5 px-3 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold"
                          >
                            انصراف
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* کاتالوگ پک‌های سوره برای دانلود آنلاین */}
        <section className="space-y-3">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-500" />
            <h2 className="text-sm font-black text-slate-800 dark:text-slate-200">
              دریافت بسته‌های سورهٔ جدید (فهرست آنلاین)
            </h2>
          </div>

          {loadingCatalog ? (
            <div className="p-5 app-card text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>در حال بررسی فهرست آنلاین...</span>
            </div>
          ) : catalog.length === 0 ? (
            <div className="p-4 app-card text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2.5">
              <WifiOff className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <div>
                فهرست آنلاین بسته‌های سوره در حال حاضر در دسترس نیست (آفلاین یا بدون اینترنت). می‌توانید از سوره‌های نصب‌شده استفاده کنید یا فایل بسته را از بخش بالا به‌صورت دستی بارگذاری کنید.
              </div>
            </div>
          ) : downloadableCatalog.length === 0 ? (
            <div className="p-4 app-card text-xs text-emerald-700 dark:text-emerald-300 font-bold">
              تمام بسته‌های موجود در فهرست آنلاین هم‌اکنون نصب شده‌اند.
            </div>
          ) : (
            <div className="space-y-2.5">
              {downloadableCatalog.map((entry) => {
                const isBusy = downloadState?.surah === entry.surah;
                const pct =
                  isBusy && downloadState.totalBytes > 0
                    ? Math.min(100, Math.round((downloadState.loadedBytes / downloadState.totalBytes) * 100))
                    : 0;
                return (
                  <div
                    key={entry.surah}
                    className="p-4 app-card space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-black text-slate-800 dark:text-white">
                          {entry.nameFa} {entry.nameAr ? `(${entry.nameAr})` : ""}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          سوره {toFarsi(entry.surah)} • {toFarsi(entry.verses)} آیه • حجم حدود {toFarsi(entry.sizeKb)} کیلوبایت
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={downloadState !== null}
                        onClick={() => void handleDownloadAndInstall(entry)}
                        className="min-h-[44px] py-2 px-4 rounded-2xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5"
                      >
                        <Download className="w-4 h-4" />
                        <span>{isBusy ? (downloadState.stage === "verifying" ? "بررسی امضا..." : `${toFarsi(pct)}٪`) : "دانلود و نصب"}</span>
                      </button>
                    </div>
                    {isBusy && (
                      <div className="h-2 w-full rounded-full bg-amber-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-amber-600 transition-all duration-150"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* منبع دانلود بسته‌ها (گیت‌هاب / سرور سفارشی) */}
        <section className="app-card overflow-hidden">
          <button
            type="button"
            onClick={() => setShowSourceSettings((v) => !v)}
            className="min-h-[44px] w-full p-4 flex items-center justify-between gap-2 text-right hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Globe className="w-4 h-4 text-[#028090] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-black text-slate-800 dark:text-slate-100">
                  منبع دانلود بسته‌ها (گیت‌هاب / سرور سفارشی)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {savedCustomSource ? savedCustomSource : "گیت‌هاب (پیش‌فرض)"}
                </div>
              </div>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${showSourceSettings ? "rotate-180" : ""}`}
            />
          </button>

          {showSourceSettings && (
            <div className="px-4 pb-4 pt-3 border-t border-termeh-border/50 dark:border-lapis-border/50 space-y-3 text-xs">
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                به‌صورت پیش‌فرض بسته‌ها از گیت‌هاب دانلود می‌شوند. اگر بعداً آدرس کلادفلر یا سرور شخصی داشتید، آدرس فایل{" "}
                <code dir="ltr" className="font-mono text-[10px]">packs-catalog.json</code> را اینجا وارد کنید.
              </p>
              <input
                type="url"
                dir="ltr"
                value={sourceInput}
                onChange={(e) => setSourceInput(e.target.value)}
                placeholder="https://example.com/packs-catalog.json"
                className="min-h-[44px] w-full px-3 py-2 rounded-xl bg-termeh-bg dark:bg-lapis-bg text-slate-900 dark:text-slate-100 border border-termeh-border dark:border-lapis-border text-xs font-mono"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    try {
                      setCustomCatalogUrl(sourceInput);
                      const effective = getCustomCatalogUrl();
                      setSavedCustomSource(effective);
                      setNotice({
                        kind: "ok",
                        text: effective
                          ? "منبع سفارشی ذخیره شد؛ فهرست بسته‌ها در حال بروزرسانی است."
                          : "منبع دانلود به گیت‌هاب پیش‌فرض بازگشت.",
                      });
                      void loadCatalog();
                    } catch (err) {
                      setNotice({
                        kind: "err",
                        text: err instanceof Error ? err.message : "آدرس واردشده معتبر نیست.",
                      });
                    }
                  }}
                  className="min-h-[44px] flex-1 py-2 px-3 rounded-xl bg-[#00A896] hover:bg-[#028090] text-white font-black text-xs transition-colors"
                >
                  ذخیره و بروزرسانی فهرست
                </button>
                {savedCustomSource && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomCatalogUrl("");
                      setSavedCustomSource("");
                      setSourceInput("");
                      setNotice({ kind: "ok", text: "منبع دانلود به گیت‌هاب پیش‌فرض بازگشت." });
                      void loadCatalog();
                    }}
                    className="min-h-[44px] py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>بازگشت به گیت‌هاب پیش‌فرض</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
