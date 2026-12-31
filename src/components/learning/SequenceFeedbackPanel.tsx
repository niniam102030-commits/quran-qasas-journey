import type { CSSProperties } from "react";
import type { SequenceAlignmentResult, SequenceItem } from "../../learning/sequenceAlignment";
import { formatQuranDisplay } from "../../utils/quranDisplay";
import { hasQuranicMarks } from "./questionPrompt";

const FARSI_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
function toFarsiNum(n: number | string): string {
  return String(n).replace(/[0-9]/g, (d) => FARSI_DIGITS[Number(d)]);
}

function renderRichExplanation(text: string) {
  const parts = text.split(/(«[^»]+»)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("«") && part.endsWith("»") && hasQuranicMarks(part)) {
      return (
        <span key={idx} className="quran-text font-normal text-[1.18em] mx-0.5">
          {formatQuranDisplay(part)}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderPieceText(item: SequenceItem, arStyle: CSSProperties) {
  if (item.isArabic) {
    return (
      <span
        dir="rtl"
        style={{ ...arStyle, lineHeight: 1.85 }}
        className="font-normal inline-block"
      >
        {formatQuranDisplay(item.text)}
      </span>
    );
  }
  return <span className="text-xs sm:text-sm font-semibold leading-snug">{item.text}</span>;
}

export function SequenceFeedbackPanel({
  alignment,
  arStyle,
}: {
  alignment: SequenceAlignmentResult;
  arStyle: CSSProperties;
}) {
  return (
    <div dir="rtl" className="space-y-2.5 pt-1">
      {/* ردیف ۱: ترتیب کاربر */}
      <div className="rounded-2xl bg-white/75 dark:bg-slate-900/60 border border-rose-200 dark:border-rose-900/60 p-2.5 space-y-1.5">
        <div className="text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
          ترتیب شما:
        </div>
        <div dir="rtl" className="flex flex-wrap gap-1.5 items-center justify-start">
          {alignment.alignedUserSlots.map((slot, idx) => {
            if (slot.kind === "matched") {
              return (
                <span
                  key={`u-m-${slot.actualIndex}-${idx}`}
                  className="inline-flex items-center py-1 px-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border-2 border-emerald-500 text-emerald-950 dark:text-emerald-100"
                >
                  {renderPieceText(slot.item, arStyle)}
                </span>
              );
            }
            if (slot.kind === "missing") {
              return (
                <span
                  key={`u-miss-${slot.expectedIndex}-${idx}`}
                  className="inline-flex items-center gap-1.5 py-1 px-2.5 rounded-xl bg-rose-50/40 dark:bg-rose-950/20 border-2 border-dashed border-rose-400 dark:border-rose-500 text-rose-800 dark:text-rose-200"
                >
                  <span className="text-[10px] font-sans font-bold px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/70 text-rose-700 dark:text-rose-200">
                    جاافتاده
                  </span>
                  {renderPieceText(slot.item, arStyle)}
                </span>
              );
            }
            return (
              <span
                key={`u-err-${slot.actualIndex}-${idx}`}
                className="inline-flex items-center py-1 px-2.5 rounded-xl bg-rose-100 dark:bg-rose-950/70 border-2 border-rose-500 text-rose-950 dark:text-rose-100"
              >
                {renderPieceText(slot.item, arStyle)}
              </span>
            );
          })}
        </div>
      </div>

      {/* ردیف ۲: ترتیب درست */}
      <div className="rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-300 dark:border-emerald-800 p-2.5 space-y-1.5">
        <div className="text-[11px] font-extrabold text-emerald-800 dark:text-emerald-300">
          ترتیب درست:
        </div>
        <div dir="rtl" className="flex flex-wrap gap-1.5 items-center justify-start">
          {alignment.expected.map((item, idx) => (
            <span
              key={`exp-${item.id}-${idx}`}
              className="inline-flex items-center gap-1.5 py-1 px-2.5 rounded-xl bg-white/95 dark:bg-slate-900/80 border border-emerald-400 dark:border-emerald-700 text-slate-900 dark:text-slate-100 shadow-xs"
            >
              <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-sans font-bold inline-flex items-center justify-center shrink-0">
                {toFarsiNum(idx + 1)}
              </span>
              {renderPieceText(item, arStyle)}
            </span>
          ))}
        </div>
      </div>

      {/* جمله توضیحی پویا */}
      {alignment.summaryFa && (
        <p className="text-xs sm:text-sm font-bold text-rose-900 dark:text-rose-200 bg-rose-100/75 dark:bg-rose-900/40 px-3 py-2 rounded-xl leading-relaxed">
          {renderRichExplanation(alignment.summaryFa)}
        </p>
      )}
    </div>
  );
}
