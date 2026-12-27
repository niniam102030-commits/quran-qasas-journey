// scripts/validate-golden.mjs
// اعتبارسنجی دقیق دادهٔ طلایی سوره (تطابق ۱۰۰٪ آیات، تقطیع پیوسته، واژگان، دام‌های انحرافی)
// اجرا: node scripts/validate-golden.mjs --surah=29
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function parseCliArgs(argv) {
  let surah = 29;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--surah=")) surah = Number(a.slice("--surah=".length)) || 29;
    else if (a === "--surah" && argv[i + 1]) surah = Number(argv[++i]) || 29;
  }
  return { surah };
}

export async function validateGolden(surah = 29) {
  const slug = surah === 28 ? "qasas" : `s${String(surah).padStart(3, "0")}`;
  const goldenPath = path.join(ROOT_DIR, "content-golden", `surah-${surah}.golden.json`);
  const inputPath = path.join(ROOT_DIR, "content-golden", "work", `${slug}.golden-input.json`);

  const golden = JSON.parse(await fs.readFile(goldenPath, "utf8"));
  const input = JSON.parse(await fs.readFile(inputPath, "utf8"));

  const errors = [];
  if (golden.schema !== "qasas.golden.v1") errors.push(`Invalid schema: ${golden.schema}`);
  if (golden.surah !== surah) errors.push(`Surah mismatch: ${golden.surah} != ${surah}`);

  const goldenVerseByN = new Map((golden.verses ?? []).map((v) => [v.n, v]));
  const lexByWordId = new Map((golden.lexicon ?? []).map((l) => [l.wordId, l]));

  for (const iv of input.verses ?? []) {
    const gv = goldenVerseByN.get(iv.n);
    if (!gv) {
      errors.push(`Missing verse ${iv.n}`);
      continue;
    }
    if (!gv.fa || typeof gv.fa !== "string" || gv.fa.trim().length < 2) {
      errors.push(`Verse ${iv.n}: empty fa translation`);
    }
    if (/[a-zA-Z]{4,}/.test(gv.fa || "")) {
      errors.push(`Verse ${iv.n}: unexpected Latin text in fa`);
    }

    const chunks = gv.chunks ?? [];
    if (chunks.length === 0) {
      errors.push(`Verse ${iv.n}: missing chunks`);
    } else {
      let expectedFrom = 1;
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        if (c.from !== expectedFrom) {
          errors.push(`Verse ${iv.n} chunk[${i}]: expected from=${expectedFrom}, got ${c.from}`);
        }
        if (typeof c.to !== "number" || c.to < c.from || c.to > iv.words.length) {
          errors.push(`Verse ${iv.n} chunk[${i}]: invalid to=${c.to} (words=${iv.words.length})`);
        }
        if (!c.fa || typeof c.fa !== "string" || !c.fa.trim()) {
          errors.push(`Verse ${iv.n} chunk[${i}]: empty chunk fa`);
        }
        expectedFrom = c.to + 1;
      }
      if (expectedFrom !== iv.words.length + 1) {
        errors.push(`Verse ${iv.n}: chunks end at ${expectedFrom - 1}, expected ${iv.words.length}`);
      }
    }

    for (const w of iv.words ?? []) {
      const l = lexByWordId.get(w.id);
      if (!l) {
        errors.push(`Missing lexicon entry for ${w.id} (verse ${iv.n})`);
        continue;
      }
      if (!l.gloss || !String(l.gloss).trim()) errors.push(`${w.id}: empty gloss`);
      if (!l.meaningFa || !String(l.meaningFa).trim()) errors.push(`${w.id}: empty meaningFa`);
      if (typeof l.hard !== "boolean") errors.push(`${w.id}: hard must be boolean`);
      if (l.hard) {
        if (!l.trapFa || l.trapFa === "-" || String(l.trapFa).trim() === String(l.gloss).trim()) {
          errors.push(`${w.id}: hard word missing valid trapFa`);
        }
        if (Array.isArray(l.distractorsFa)) {
          const uniq = new Set(l.distractorsFa.map((d) => String(d).trim()));
          if (uniq.has(String(l.gloss).trim()) || uniq.size !== l.distractorsFa.length) {
            errors.push(`${w.id}: duplicate or answer-colliding distractorsFa`);
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    console.error(`❌ Golden validation failed with ${errors.length} error(s):`);
    for (const e of errors.slice(0, 30)) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(
    `✅ Golden data for Surah ${surah} is 100% valid! (${golden.verses.length} verses, ${golden.lexicon.length} words, 0 errors)`,
  );
  return { verses: golden.verses.length, lexicon: golden.lexicon.length };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { surah } = parseCliArgs(process.argv.slice(2));
  validateGolden(surah).catch((err) => {
    console.error("❌ validate-golden failed:", err);
    process.exit(1);
  });
}
