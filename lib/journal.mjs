// سجل القرارات + المحفظة الورقية: كل قرار شراء/مراقبة بيتسجل، والنتيجة بتتحسب من الشموع الحقيقية بعد القرار
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { storagePath } from "./storage.mjs";

const DIR = storagePath("reports");
const FILE = path.join(DIR, "journal.json");
const iso = (t) => new Date(t).toISOString().slice(0, 10);

export async function readJournal() {
  try {
    if (!existsSync(FILE)) return { entries: [] };
    const j = JSON.parse(await readFile(FILE, "utf8"));
    return { entries: Array.isArray(j.entries) ? j.entries : [] };
  } catch {
    return { entries: [] };
  }
}

// بتتسجل مرة واحدة لكل (تاريخ الخطة + السهم + القرار)
export async function logPlanDecisions(plan) {
  const journal = await readJournal();
  const seen = new Set(journal.entries.map((e) => e.key));
  let added = 0;
  for (const r of [...(plan.buys || []), ...(plan.watch || [])]) {
    const key = `${plan.date}:${r.symbol}:${r.decision}`;
    if (seen.has(key)) continue;
    journal.entries.push({
      key,
      planDate: plan.date,
      loggedAt: new Date().toISOString(),
      symbol: r.symbol,
      name: r.name,
      decision: r.decision,
      score: r.score,
      grade: r.grade,
      price: r.price,
      entry: r.entry,
      stop: r.stop,
      tp1: r.tp1,
      tp2: r.tp2,
      rr1: r.rr1,
    });
    added++;
  }
  if (added) {
    await mkdir(DIR, { recursive: true });
    await writeFile(FILE, JSON.stringify(journal, null, 2), "utf8");
  }
  return added;
}

// نتيجة القرار على الشموع الحقيقية بعد يوم القرار (وقف أولًا = متشائم)
export function evaluateEntry(entry, candles) {
  if (!candles?.length || !entry.entry || !entry.stop || entry.stop >= entry.entry) {
    return { status: "no-data", r: null };
  }
  const start = candles.findIndex((c) => iso(c.t) >= entry.planDate);
  if (start < 0) return { status: "pending", r: null, reason: "مفيش شموع بعد القرار" };

  const risk = entry.entry - entry.stop;
  let maxR = 0;
  let minR = 0;
  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    if (c.l <= entry.stop) {
      return { status: "stop", exitDate: iso(c.t), r: -1, maxR: round2(maxR), days: i - start + 1 };
    }
    if (entry.tp1 && c.h >= entry.tp1) {
      return { status: "tp", exitDate: iso(c.t), r: round2((entry.tp1 - entry.entry) / risk), maxR: round2(Math.max(maxR, (entry.tp1 - entry.entry) / risk)), days: i - start + 1 };
    }
    maxR = Math.max(maxR, (c.h - entry.entry) / risk);
    minR = Math.min(minR, (c.l - entry.entry) / risk);
  }
  const last = candles[candles.length - 1];
  return { status: "open", r: round2((last.c - entry.entry) / risk), maxR: round2(maxR), minR: round2(minR), days: candles.length - start };
}

export function summarizeJournal(entries) {
  const closed = entries.filter((e) => ["tp", "stop"].includes(e.outcome?.status));
  const wins = closed.filter((e) => e.outcome.status === "tp");
  const open = entries.filter((e) => e.outcome?.status === "open");
  const pending = entries.filter((e) => !["tp", "stop", "open"].includes(e.outcome?.status));
  const rOf = (e) => e.outcome?.r ?? 0;
  const totalR = entries.reduce((s, e) => s + rOf(e), 0);

  const byGrade = {};
  for (const e of entries) {
    const g = e.grade || "?";
    byGrade[g] ||= { grade: g, n: 0, closed: 0, wins: 0, r: 0 };
    byGrade[g].n++;
    if (["tp", "stop"].includes(e.outcome?.status)) {
      byGrade[g].closed++;
      if (e.outcome.status === "tp") byGrade[g].wins++;
    }
    byGrade[g].r += rOf(e);
  }

  const sorted = [...entries].sort((a, b) => `${a.planDate}-${a.symbol}`.localeCompare(`${b.planDate}-${b.symbol}`));
  let acc = 0;
  const curve = sorted.map((e) => {
    acc += rOf(e);
    return { date: e.planDate, r: round2(acc) };
  });

  return {
    stats: {
      total: entries.length,
      closed: closed.length,
      wins: wins.length,
      losses: closed.length - wins.length,
      open: open.length,
      pending: pending.length,
      hitRate: closed.length ? Math.round((wins.length / closed.length) * 1000) / 10 : 0,
      totalR: round2(totalR),
      avgR: entries.length ? round2(totalR / entries.length) : 0,
      // 1% مخاطرة لكل قرار → العائد الورقي التقديري ≈ إجمالي R %
      paperReturnPct: round2(totalR),
    },
    byGrade: Object.values(byGrade).sort((a, b) => b.r - a.r),
    curve,
    entries: [...entries].reverse(),
  };
}

const round2 = (x) => Math.round(x * 100) / 100;
