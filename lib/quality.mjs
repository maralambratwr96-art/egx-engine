// حارس جودة البيانات + رادار الحدود السعرية (خصوصية البورصة المصرية)
import { EGX } from "./egx.mjs";

const iso = (t) => new Date(t).toISOString().slice(0, 10);

export function qualityCheck(candles, { priceLimitPct = EGX.priceLimitPct } = {}) {
  const issues = [];
  const n = candles?.length || 0;
  if (n < 2) {
    return { ok: false, issues: [{ type: "empty", level: "warn", text: "بيانات غير كافية" }], limit: null, locked: false, changePct: null };
  }
  const last = candles[n - 1];
  const prev = candles[n - 2];
  const changePct = prev?.c ? Math.round((last.c / prev.c - 1) * 10000) / 100 : null;

  // عمر البيانات
  const ageDays = (Date.now() - last.t) / 86400000;
  if (ageDays > 7) issues.push({ type: "stale", level: "warn", text: `آخر شمعة بتاريخ ${iso(last.t)} (${Math.round(ageDays)} يوم قديمة)` });

  // فجوة ضخمة = تجزئة/إصدار حقوق/خبر كبير
  for (let i = Math.max(1, n - 45); i < n; i++) {
    const g = candles[i - 1].c ? candles[i].c / candles[i - 1].c - 1 : 0;
    if (Math.abs(g) > 0.25) {
      issues.push({ type: "gap", level: "warn", text: `فجوة ${Math.round(g * 100)}% يوم ${iso(candles[i].t)} — احتمال تجزئة/إصدار حقوق أو خبر كبير` });
      break;
    }
  }

  // الحد السعري اليومي
  let limit = null;
  const lim = priceLimitPct * 100;
  if (changePct !== null) {
    if (changePct >= lim * 0.95) limit = "up";
    else if (changePct <= -lim * 0.95) limit = "down";
    else if (changePct >= lim * 0.75) limit = "near-up";
    else if (changePct <= -lim * 0.75) limit = "near-down";
  }
  const rangePct = last.o ? (last.h - last.l) / last.o : 0;
  const locked = (limit === "up" || limit === "down") && rangePct < 0.006;
  if (locked) {
    issues.push({
      type: "locked",
      level: "info",
      text: `السهم ${limit === "up" ? "مقفول على الحد الأعلى" : "مقفول على الحد الأدنى"} — التنفيذ صعب في الاتجاه ده`,
    });
  }

  // حجم ناقص
  const zeroVol = candles.slice(-20).filter((c) => !c.v).length;
  if (zeroVol > 10) issues.push({ type: "volume", level: "warn", text: "حجم التداول ناقص في أغلب الشموع الأخيرة" });

  return {
    ok: !issues.some((x) => x.level === "warn"),
    issues,
    limit,
    locked,
    changePct,
    rangePct: Math.round(rangePct * 10000) / 100,
  };
}

export const LIMIT_LABELS = {
  up: "حد أعلى",
  down: "حد أدنى",
  "near-up": "قريب من الحد الأعلى",
  "near-down": "قريب من الحد الأدنى",
};
