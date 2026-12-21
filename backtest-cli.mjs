// باك تست من سطر الأوامر لسهم واحد
// مثال: node backtest-cli.mjs COMI --minScore=65 --capital=100000
import { fetchChart } from "./lib/yahoo.mjs";
import { findSymbol, yahooSymbol } from "./lib/universe.mjs";
import { runBacktest } from "./lib/backtest.mjs";
import { scanMarket } from "./lib/scanner.mjs";
import { loadMacro } from "./lib/macro.mjs";
import { EGX } from "./lib/egx.mjs";

const args = process.argv.slice(2);
const symbolArg = args.find((a) => !a.startsWith("--")) || "COMI";
const flag = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=")[1] : def;
};

const info = findSymbol(symbolArg);
if (!info) {
  console.error(`الرمز ${symbolArg} مش موجود في قائمة السوق.`);
  process.exit(1);
}
const data = await fetchChart(yahooSymbol(info.symbol), { range: "1y", interval: "1d" });
const macro = await loadMacro();
let indexCandles = null;
try {
  const scan = await scanMarket("1d");
  indexCandles = (scan.market.series || []).map((pt) => ({ t: pt.t, o: pt.c, h: pt.c, l: pt.c, c: pt.c, v: 0 }));
} catch {
  indexCandles = null;
}
const bt = runBacktest(data.candles, {
  symbol: info.symbol,
  indexCandles,
  macro,
  capital: Number(flag("capital", EGX.portfolio.capitalEGP)),
  riskPerTradePct: Number(flag("risk", EGX.portfolio.riskPerTradePct)),
  minScore: Number(flag("minScore", 65)),
  maxBars: Number(flag("maxBars", 25)),
  tpMode: flag("tp", "tp1"),
});

const show = (title, m) => {
  console.log(`\n${title}`);
  console.log(`  صفقات: ${m.trades} · نسبة كسب: ${m.winRate}% · متوسط R: ${m.avgR} · إجمالي R: ${m.totalR}`);
  console.log(`  عامل الربح: ${m.profitFactor} · صافي: ${m.netPnlEGP} ج.م (${m.returnPct}%) · أقصى تراجع: ${m.maxDrawdownPct}%`);
  console.log(`  أفضل/أسوأ صفقة: ${m.bestR}R / ${m.worstR}R · متوسط أيام الصفقة: ${m.avgBars}`);
};

console.log(`\nباك تست ${info.name} (${info.symbol}) على ${data.candles.length} شمعة يومية`);
console.log(`الشروط: تقييم ≥ ${flag("minScore", 65)} · رأس مال ${flag("capital", EGX.portfolio.capitalEGP)} · مخاطرة/صفقة ${(Number(flag("risk", EGX.portfolio.riskPerTradePct)) * 100).toFixed(0)}% · هدف ${flag("tp", "tp1")}`);
show("النتيجة الكاملة", bt.full);
show(`خارج العينة (بعد ${bt.splitDate})`, bt.test);
if (bt.real) {
  console.log(`\nعائد سنوي: ${bt.real.annualizedPct}% · الأذون: ${bt.real.tbillRatePct}% · فايدة زايدة: ${bt.real.excessVsTbillPct}% · حقيقي بعد التضخم: ${bt.real.realAnnualPct}%`);
}
if (bt.monteCarlo) {
  console.log(`Monte Carlo: احتمال ربح ${bt.monteCarlo.probProfit}% · أسوأ 5% ${bt.monteCarlo.p5TotalR}R · وسيط ${bt.monteCarlo.p50TotalR}R · تراجع 95% ${bt.monteCarlo.worstDD95}R`);
}
console.log();
