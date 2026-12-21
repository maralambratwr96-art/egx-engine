// مختبر البحث: تجربة إعدادات كتير مع تصحيح تعدد الاختبارات (Bonferroni)
import { buildSeries } from "./engine.mjs";
import { runBacktest, aggregateRuns, buildMarketByDate } from "./backtest.mjs";

export const DEFAULT_GRID = () => {
  const grid = [];
  for (const minScore of [65, 70, 75]) {
    for (const tpMode of ["tp1", "tp2"]) {
      for (const maxBars of [15, 25]) {
        grid.push({ minScore, tpMode, maxBars });
      }
    }
  }
  return grid;
};

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const std = (xs) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
};

function erf(x) {
  const sign = Math.sign(x);
  x = Math.abs(x);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const t = 1 / (1 + p * x);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return sign * y;
}
const normalCdf = (z) => 0.5 * (1 + erf(z / Math.SQRT2));

// p تقريبي: اختبار t أحادي الاتجاه إن متوسط R > 0
export function tTestPValue(rs) {
  const n = rs.length;
  if (n < 3) return 1;
  const m = mean(rs);
  const sd = std(rs);
  if (!sd) return m > 0 ? 0 : 1;
  const t = m / (sd / Math.sqrt(n));
  return 1 - normalCdf(t);
}

export function researchSweep({ datasets, indexCandles = null, baseParams = {}, macro = null, grid = DEFAULT_GRID() }) {
  if (!datasets?.length) return { tests: 0, rows: [], note: "مفيش بيانات." };
  // تحضير مرة واحدة لكل سهم (الهيكل والمؤشرات) بدل إعادة حسابها لكل تركيبة
  const prepped = datasets.map((ds) => ({ ...ds, series: buildSeries(ds.candles) }));
  const marketByDate = buildMarketByDate(indexCandles);

  const rows = [];
  for (const cfg of grid) {
    const runs = [];
    for (const ds of prepped) {
      try {
        const bt = runBacktest(ds.candles, {
          ...baseParams,
          ...cfg,
          indexCandles,
          macro,
          symbol: ds.symbol,
          series: ds.series,
          marketByDate,
        });
        runs.push({ symbol: ds.symbol, name: ds.name, ...bt });
      } catch {
        // سهم فشل → نكمل
      }
    }
    const agg = aggregateRuns(runs, macro);
    // الدلالة بتتحسب على التحقق خارج العينة فقط — مش على كل البيانات
    const oosRs = runs
      .flatMap((r) => r.trades)
      .filter((t) => !agg.splitDate || t.exitDate >= agg.splitDate)
      .map((t) => t.rMultiple);
    const p = tTestPValue(oosRs);
    const pAdjusted = Math.min(1, p * grid.length);
    rows.push({
      config: cfg,
      trades: agg.full.trades,
      winRate: agg.full.winRate,
      avgR: agg.full.avgR,
      totalR: agg.full.totalR,
      oosTrades: agg.test.trades,
      oosAvgR: agg.test.avgR,
      oosTotalR: agg.test.totalR,
      pValue: Math.round(p * 10000) / 10000,
      pAdjusted: Math.round(pAdjusted * 10000) / 10000,
      significant: pAdjusted < 0.05 && agg.test.avgR > 0,
    });
  }
  rows.sort((a, b) => b.oosAvgR - a.oosAvgR);
  return {
    tests: grid.length,
    bonferroniThreshold: Math.round((0.05 / grid.length) * 10000) / 10000,
    best: rows[0] || null,
    rows,
    note: "الـ p-value تقريبي (اختبار t أحادي الاتجاه) على صفقات التحقق خارج العينة، مع تصحيح Bonferroni لعدد الاختبارات. النتائج استكشافية على نفس البيانات — أي إعداد مقبول هنا لازم يتأكد على فترة جديدة قبل الاعتماد.",
  };
}
