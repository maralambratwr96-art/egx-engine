// استيراد شموع لحظية من ملفات CSV (من بروكر أو أي مصدر بيانات)
// المكان: data/intraday/{SYMBOL}.csv
// الصيغة: datetime,open,high,low,close,volume  (سطر الهيدر اختياري)
// مثال: 2026-12-21 10:15,32.10,32.30,32.05,32.25,150000
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { storagePath } from "./storage.mjs";

const DIR = storagePath("data", "intraday");

export function intradayPath(symbol) {
  return path.join(DIR, `${symbol}.csv`);
}

export async function loadIntradayCandles(symbol, intervalMin = 15) {
  const file = intradayPath(symbol);
  if (!existsSync(file)) return null;
  let text;
  try {
    text = (await readFile(file, "utf8")).replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  if (!lines.length) return null;
  const hasHeader = /date|time|open|high|low|close/i.test(lines[0]);
  const rows = hasHeader ? lines.slice(1) : lines;
  const candles = [];
  for (const line of rows) {
    const parts = line.split(",").map((s) => s.trim());
    if (parts.length < 5) continue;
    const t = Date.parse(parts[0].replace(" ", "T"));
    const [o, h, l, c, v] = parts.slice(1, 6).map(Number);
    if (!Number.isFinite(t) || ![o, h, l, c].every(Number.isFinite)) continue;
    candles.push({ t, o, h, l, c, v: Number.isFinite(v) ? v : 0 });
  }
  if (!candles.length) return null;
  candles.sort((a, b) => a.t - b.t);

  // تجميع على الفريم المطلوب (مثلاً دقايق المصدر → 15 دقيقة)
  const bucketMs = intervalMin * 60_000;
  const buckets = new Map();
  for (const cd of candles) {
    const b = Math.floor(cd.t / bucketMs) * bucketMs;
    const cur = buckets.get(b);
    if (!cur) buckets.set(b, { t: b, o: cd.o, h: cd.h, l: cd.l, c: cd.c, v: cd.v });
    else {
      cur.h = Math.max(cur.h, cd.h);
      cur.l = Math.min(cur.l, cd.l);
      cur.c = cd.c;
      cur.v += cd.v;
    }
  }
  return [...buckets.values()].sort((a, b) => a.t - b.t);
}
