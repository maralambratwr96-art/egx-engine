// طبقة ماكرو مصر: عائد أذون الخزانة والتضخم → عائد حقيقي وفايدة زايدة
// القيم من data/macro.json (قابلة للتعديل) — مش بيانات لحظية
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { storagePath } from "./storage.mjs";

const FILE = storagePath("data", "macro.json");

export const DEFAULT_MACRO = {
  tbillRatePct: 22,
  inflationPct: 12,
  note: "قيم تقديرية مبدئية — حدّثها من بيانات البنك المركزي/وزارة المالية في data/macro.json",
};

export async function loadMacro() {
  try {
    if (existsSync(FILE)) {
      const saved = JSON.parse(await readFile(FILE, "utf8"));
      return { ...DEFAULT_MACRO, ...saved };
    }
  } catch {
    // ملف تالف → القيم الافتراضية
  }
  return { ...DEFAULT_MACRO };
}

const yearFraction = (days) => Math.max(days / 365, 30 / 365);

export function realMetrics({ returnPct, days, macro }) {
  if (returnPct === null || returnPct === undefined) return null;
  const years = yearFraction(days || 0);
  const growth = 1 + returnPct / 100;
  const annualizedPct = growth > 0 ? (growth ** (1 / years) - 1) * 100 : -100;
  const rf = macro?.tbillRatePct ?? null;
  const infl = macro?.inflationPct ?? null;
  return {
    years: Math.round(years * 100) / 100,
    annualizedPct: Math.round(annualizedPct * 100) / 100,
    excessVsTbillPct: rf === null ? null : Math.round((annualizedPct - rf) * 100) / 100,
    realAnnualPct: infl === null ? null : Math.round(((1 + annualizedPct / 100) / (1 + infl / 100) - 1) * 10000) / 100,
    tbillRatePct: rf,
    inflationPct: infl,
    verdict:
      rf === null
        ? "حدّد عائد الأذون في data/macro.json"
        : annualizedPct > rf
          ? "بيغلب الأذون"
          : "أقل من الأذون — المخاطرة مش مستحقة",
  };
}

// منحنى بديل: لو الفلوس كانت في أذون الخزانة
export function tbillCurve(equityCurve, tbillRatePct) {
  if (!equityCurve?.length || tbillRatePct === null || tbillRatePct === undefined) return [];
  const start = Date.parse(equityCurve[0].date);
  const capital = equityCurve[0].equity;
  return equityCurve.map((p) => {
    const days = (Date.parse(p.date) - start) / 86400000;
    return { date: p.date, equity: Math.round(capital * (1 + tbillRatePct / 100) ** yearFraction(days)) };
  });
}
