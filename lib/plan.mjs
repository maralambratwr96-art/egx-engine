// بناء خطة اليوم لليوم اللي بعده من نتيجة مسح السوق
import { nextTradingDay } from "./egx.mjs";

export function buildPlan(scan, { top = 12 } = {}) {
  const results = (scan.results || []).filter((r) => r.ok);
  const ranked = [...results].sort((a, b) => b.score - a.score);
  const buys = ranked.filter((r) => r.decision === "BUY").slice(0, top);
  const watch = ranked.filter((r) => r.decision === "WATCH").slice(0, top);
  const avoid = ranked.filter((r) => r.decision === "AVOID").slice(0, 8);
  const pick = (r) => ({
    symbol: r.symbol,
    name: r.name,
    sector: r.sector,
    score: r.score,
    grade: r.grade,
    decision: r.decision,
    decisionLabel: r.decisionLabel,
    price: r.price,
    changePct: r.changePct,
    entry: r.plan?.entry,
    stop: r.plan?.stop,
    tp1: r.plan?.tp1,
    tp2: r.plan?.tp2,
    rr1: r.plan?.rr1,
    riskPct: r.plan?.riskPct,
    shares: r.plan?.shares,
    reasons: r.reasons,
    warnings: r.warnings,
  });
  return {
    date: nextTradingDay(scan.session?.date || new Date().toISOString().slice(0, 10)),
    generatedAt: new Date().toISOString(),
    tf: scan.tf,
    session: scan.session,
    market: scan.market,
    counts: {
      total: results.length,
      buy: ranked.filter((r) => r.decision === "BUY").length,
      watch: ranked.filter((r) => r.decision === "WATCH").length,
      avoid: ranked.filter((r) => r.decision === "AVOID").length,
    },
    buys: buys.map(pick),
    watch: watch.map(pick),
    avoid: avoid.map(pick),
    note: "الخطة دي مبنية على قواعد حتمية وبيانات تاريخية/لحظية — مش توصية استثمارية ومفيش ضمان للربح. راجع السيولة والحدود السعرية قبل أي تنفيذ.",
  };
}

export function planToMarkdown(plan) {
  const line = (r) =>
    `| ${r.symbol} | ${r.name} | ${r.score} ${r.grade} | ${r.price} | ${r.entry} | ${r.stop} | ${r.tp1} | ${r.rr1} | ${(r.warnings || []).join(" · ") || "—"} |`;
  const head = `| الرمز | الاسم | التقييم | السعر | دخول | وقف | هدف 1 | R:R | تحذيرات |\n|---|---|---|---|---|---|---|---|---|`;
  const section = (title, rows) => (rows.length ? `\n## ${title}\n\n${head}\n${rows.map(line).join("\n")}\n` : `\n## ${title}\n\nمفيش.\n`);
  return `# خطة البورصة المصرية — ${plan.date}

اتولدت: ${plan.generatedAt}
حالة السوق: **${plan.market?.label || "—"}** · مؤشر السوق (متساوي الأوزان): ${plan.market?.price ?? "—"} · نسبة الأسهم فوق متوسط 20: ${plan.market?.breadthPct ?? "—"}%
عدد الأسهم الممسوحة: **${plan.counts.total}** · شراء: **${plan.counts.buy}** · مراقبة: **${plan.counts.watch}** · تجنب: **${plan.counts.avoid}**

${section("فرص شراء (قرار حتمي = شراء)", plan.buys)}
${section("قائمة المراقبة", plan.watch)}
${section("تجنب النهارده", plan.avoid)}

> ${plan.note}
`;
}
