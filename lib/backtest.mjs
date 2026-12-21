// باك تست حقيقي على تاريخ البورصة المصرية: دخول في الشمعة التالية، وقف/هدف/خروج زمني، برسوم وانزلاق سعري
import { buildSeries, scoreAt } from "./engine.mjs";
import { ema } from "./indicators.mjs";
import { EGX } from "./egx.mjs";
import { realMetrics, tbillCurve } from "./macro.mjs";

export const dateKey = (t) => new Date(t).toISOString().slice(0, 10);

export function buildMarketByDate(indexCandles) {
  const map = {};
  if (!indexCandles || indexCandles.length < 60) return map;
  const closes = indexCandles.map((c) => c.c);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  for (let i = 0; i < indexCandles.length; i++) {
    if (e20[i] === null || e50[i] === null) continue;
    const above50 = closes[i] > e50[i];
    const stack = e20[i] > e50[i];
    map[dateKey(indexCandles[i].t)] = {
      regime: above50 && stack ? "bull" : !above50 && !stack ? "bear" : "neutral",
      breadth: null,
    };
  }
  return map;
}

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const avg = (xs) => (xs.length ? sum(xs) / xs.length : 0);
const std = (xs) => {
  if (xs.length < 2) return 0;
  const m = avg(xs);
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
};

export function metrics(trades, equityCurve, capital) {
  const n = trades.length;
  const rs = trades.map((t) => t.rMultiple);
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossWin = sum(wins.map((t) => t.pnl));
  const grossLoss = Math.abs(sum(losses.map((t) => t.pnl)));
  let peak = capital;
  let maxDD = 0;
  for (const p of equityCurve) {
    peak = Math.max(peak, p.equity);
    maxDD = Math.max(maxDD, (peak - p.equity) / peak);
  }
  const finalEquity = equityCurve.length ? equityCurve[equityCurve.length - 1].equity : capital;
  const meanR = avg(rs);
  const sdR = std(rs);
  return {
    trades: n,
    winRate: n ? Math.round((wins.length / n) * 1000) / 10 : 0,
    avgR: Math.round(meanR * 100) / 100,
    totalR: Math.round(sum(rs) * 100) / 100,
    expectancyR: Math.round(meanR * 100) / 100,
    profitFactor: grossLoss ? Math.round((grossWin / grossLoss) * 100) / 100 : grossWin ? null : 0,
    netPnlEGP: Math.round(finalEquity - capital),
    returnPct: Math.round(((finalEquity - capital) / capital) * 1000) / 10,
    maxDrawdownPct: Math.round(maxDD * 1000) / 10,
    finalEquityEGP: Math.round(finalEquity),
    avgBars: Math.round(avg(trades.map((t) => t.bars)) * 10) / 10,
    bestR: n ? Math.round(Math.max(...rs) * 100) / 100 : 0,
    worstR: n ? Math.round(Math.min(...rs) * 100) / 100 : 0,
    sharpePerTrade: sdR ? Math.round((meanR / sdR) * 100) / 100 : 0,
  };
}

export function runBacktest(candles, opts = {}) {
  const {
    indexCandles = null,
    capital = EGX.portfolio.capitalEGP,
    riskPerTradePct = EGX.portfolio.riskPerTradePct,
    feesPct = EGX.fees.commissionPct + EGX.fees.taxPct,
    slippagePct = 0.001,
    minScore = 65,
    maxBars = 25,
    tpMode = "tp1",
    macro = null,
  } = opts;

  const series = opts.series || buildSeries(candles);
  const marketByDate = opts.marketByDate || buildMarketByDate(indexCandles);
  const marketFor = (t) => marketByDate[dateKey(t)] || { regime: "neutral", breadth: null };

  const trades = [];
  const equityCurve = [];
  let cash = capital;
  let pos = null;
  const fee = (value) => Math.max(value * feesPct, EGX.fees.minCommissionEGP);

  const closePosition = (bar, price, reason) => {
    const exit = price * (1 - slippagePct);
    const exitFee = fee(pos.qty * exit);
    cash += pos.qty * exit - exitFee;
    const gross = pos.qty * (exit - pos.entry);
    const pnl = gross - pos.entryFee - exitFee;
    trades.push({
      symbol: opts.symbol || null,
      entryDate: pos.entryDate,
      exitDate: dateKey(bar.t),
      entry: round2(pos.entry),
      exit: round2(exit),
      stop: round2(pos.stop),
      tp: round2(pos.tp),
      qty: pos.qty,
      bars: pos.bars,
      pnl: Math.round(pnl),
      rMultiple: Math.round(((exit - pos.entry) / (pos.entry - pos.stop)) * 100) / 100,
      reason,
      score: pos.score,
      grade: pos.grade,
      fees: Math.round(pos.entryFee + exitFee),
    });
    pos = null;
  };

  for (let i = 60; i < candles.length; i++) {
    const bar = candles[i];
    if (pos) {
      pos.bars = i - pos.startBar;
      if (bar.l <= pos.stop) {
        closePosition(bar, Math.min(bar.o, pos.stop), "stop");
      } else if (bar.h >= pos.tp) {
        closePosition(bar, pos.tp, "tp");
      } else if (pos.bars >= maxBars) {
        closePosition(bar, bar.c, "time");
      }
    }
    if (!pos && i < candles.length - 1) {
      const d = scoreAt(series, i, marketFor(bar.t), { capital, riskPerTradePct });
      const dayChange = i > 0 ? candles[i].c / candles[i - 1].c - 1 : 0;
      // ممنوع مطاردة سهم مقفول/قريب من الحد الأعلى — التنفيذ مش واقعي
      if (d.ok && d.decision === "BUY" && d.score >= minScore && dayChange < EGX.priceLimitPct * 0.95) {
        const next = candles[i + 1];
        const entry = next.o * (1 + slippagePct);
        const stop = d.plan.stop;
        const risk = entry - stop;
        if (risk > 0) {
          const tp = tpMode === "tp2" ? d.plan.tp2 : d.plan.tp1;
          const byRisk = Math.floor((cash * riskPerTradePct) / risk);
          const affordable = Math.floor(cash / (entry + entry * feesPct));
          const qty = Math.min(byRisk, affordable);
          if (qty > 0) {
            const entryFee = fee(qty * entry);
            cash -= qty * entry + entryFee;
            pos = {
              startBar: i + 1,
              bars: 0,
              entry,
              stop,
              tp,
              qty,
              entryFee,
              entryDate: dateKey(next.t),
              score: d.score,
              grade: d.grade,
            };
          }
        }
      }
    }
    const equity = cash + (pos ? pos.qty * bar.c : 0);
    equityCurve.push({ date: dateKey(bar.t), equity: Math.round(equity) });
  }
  if (pos) {
    const bar = candles[candles.length - 1];
    closePosition(bar, bar.c, "end");
    equityCurve.push({ date: dateKey(bar.t), equity: Math.round(cash) });
  }

  // تقسيم خارج العينة: أول 70% تدريب / آخر 30% تحقق
  const splitIdx = 60 + Math.floor((candles.length - 60) * 0.7);
  const splitDate = candles[splitIdx] ? dateKey(candles[splitIdx].t) : null;
  const trainTrades = trades.filter((t) => t.exitDate < splitDate);
  const testTrades = trades.filter((t) => t.exitDate >= splitDate);
  const splitCurve = (from, to) => {
    const slice = equityCurve.filter((p) => p.date >= from && p.date < to);
    return slice.length ? slice : [{ equity: capital }];
  };

  const finalEquity = equityCurve.length ? equityCurve[equityCurve.length - 1].equity : capital;
  const days = equityCurve.length ? (Date.parse(equityCurve[equityCurve.length - 1].date) - Date.parse(equityCurve[0].date)) / 86400000 : 0;
  const real = realMetrics({ returnPct: ((finalEquity - capital) / capital) * 100, days, macro });

  return {
    params: { capital, riskPerTradePct, feesPct, slippagePct, minScore, maxBars, tpMode },
    splitDate,
    full: metrics(trades, equityCurve, capital),
    train: metrics(trainTrades, splitCurve("0000-00-00", splitDate || "9999"), capital),
    test: metrics(testTrades, splitCurve(splitDate || "0000-00-00", "9999"), capital),
    real,
    benchmarkCurve: tbillCurve(equityCurve, macro?.tbillRatePct ?? null),
    monteCarlo: monteCarlo(trades.map((t) => t.rMultiple)),
    trades: trades.slice(-300),
    equityCurve,
  };
}

// محاكاة عشوائية للصفقات: توزيع النتيجة بدل رقم واحد
export function monteCarlo(rs, { iterations = 2000 } = {}) {
  if (!rs?.length) return null;
  let seed = 1234567;
  const rand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const totals = [];
  const dds = [];
  for (let k = 0; k < iterations; k++) {
    let acc = 0;
    let peak = 0;
    let dd = 0;
    for (let j = 0; j < rs.length; j++) {
      acc += rs[Math.floor(rand() * rs.length)];
      peak = Math.max(peak, acc);
      dd = Math.max(dd, peak - acc);
    }
    totals.push(acc);
    dds.push(dd);
  }
  totals.sort((a, b) => a - b);
  dds.sort((a, b) => a - b);
  const q = (a, p) => a[Math.floor(p * (a.length - 1))];
  return {
    iterations,
    p5TotalR: round2(q(totals, 0.05)),
    p50TotalR: round2(q(totals, 0.5)),
    p95TotalR: round2(q(totals, 0.95)),
    probProfit: Math.round((totals.filter((x) => x > 0).length / iterations) * 1000) / 10,
    medianMaxDD: round2(q(dds, 0.5)),
    worstDD95: round2(q(dds, 0.95)),
  };
}

// ── باك تست المحفظة المشتركة: كل الأسهم على رأس مال واحد ─────────
export function runPortfolioBacktest(datasets, opts = {}) {
  const {
    capital = EGX.portfolio.capitalEGP,
    riskPerTradePct = EGX.portfolio.riskPerTradePct,
    feesPct = EGX.fees.commissionPct + EGX.fees.taxPct,
    slippagePct = 0.001,
    minScore = 65,
    maxBars = 25,
    tpMode = "tp1",
    indexCandles = null,
    macro = null,
    maxPositions = 8,
    maxPositionPct = 0.25,
  } = opts;

  const prepared = datasets.map((ds) => ({
    ...ds,
    series: ds.series || buildSeries(ds.candles),
    dates: ds.candles.map((c) => dateKey(c.t)),
  }));
  const bySym = new Map(prepared.map((ds) => [ds.symbol, ds]));
  const marketByDate = buildMarketByDate(indexCandles);
  const marketFor = (t) => marketByDate[dateKey(t)] || { regime: "neutral", breadth: null };

  const events = [];
  for (const ds of prepared) {
    for (let i = 0; i < ds.candles.length; i++) events.push({ symbol: ds.symbol, i, date: ds.dates[i] });
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  let cash = capital;
  const positions = new Map();
  const pending = new Map();
  const lastClose = new Map();
  const trades = [];
  const equityCurve = [];
  const fee = (v) => Math.max(v * feesPct, EGX.fees.minCommissionEGP);

  const markEquity = () => {
    let eq = cash;
    for (const [sym, pos] of positions) eq += pos.qty * (lastClose.get(sym) ?? pos.entry);
    return eq;
  };

  const closePos = (sym, pos, bar, price, reason) => {
    const exit = price * (1 - slippagePct);
    const exitFee = fee(pos.qty * exit);
    cash += pos.qty * exit - exitFee;
    const pnl = pos.qty * (exit - pos.entry) - pos.entryFee - exitFee;
    trades.push({
      symbol: sym,
      entryDate: pos.entryDate,
      exitDate: dateKey(bar.t),
      entry: round2(pos.entry),
      exit: round2(exit),
      stop: round2(pos.stop),
      tp: round2(pos.tp),
      qty: pos.qty,
      bars: pos.bars,
      pnl: Math.round(pnl),
      rMultiple: Math.round(((exit - pos.entry) / (pos.entry - pos.stop)) * 100) / 100,
      reason,
      score: pos.score,
      grade: pos.grade,
      fees: Math.round(pos.entryFee + exitFee),
    });
    positions.delete(sym);
  };

  let currentDate = null;
  for (const ev of events) {
    if (currentDate !== ev.date) {
      if (currentDate) equityCurve.push({ date: currentDate, equity: Math.round(markEquity()) });
      currentDate = ev.date;
    }
    const ds = bySym.get(ev.symbol);
    const bar = ds.candles[ev.i];
    lastClose.set(ev.symbol, bar.c);

    // تنفيذ الأمر المعلّق على الافتتاح
    const ord = pending.get(ev.symbol);
    if (ord) {
      pending.delete(ev.symbol);
      if (!positions.has(ev.symbol)) {
        const entry = bar.o * (1 + slippagePct);
        const risk = entry - ord.stop;
        const equity = markEquity();
        if (risk > 0 && entry < ord.tp) {
          const byRisk = Math.floor((equity * riskPerTradePct) / risk);
          const byCap = Math.floor((equity * maxPositionPct) / entry);
          const byCash = Math.floor(cash / (entry * (1 + feesPct)));
          const qty = Math.min(byRisk, byCap, byCash);
          if (qty > 0) {
            const entryFee = fee(qty * entry);
            cash -= qty * entry + entryFee;
            positions.set(ev.symbol, {
              entry,
              stop: ord.stop,
              tp: ord.tp,
              qty,
              entryFee,
              entryDate: ev.date,
              bars: 0,
              score: ord.score,
              grade: ord.grade,
            });
          }
        }
      }
    }

    // إدارة الصفقة المفتوحة
    const pos = positions.get(ev.symbol);
    if (pos) {
      pos.bars++;
      if (bar.l <= pos.stop) closePos(ev.symbol, pos, bar, Math.min(bar.o, pos.stop), "stop");
      else if (bar.h >= pos.tp) closePos(ev.symbol, pos, bar, pos.tp, "tp");
      else if (pos.bars >= maxBars) closePos(ev.symbol, pos, bar, bar.c, "time");
    }

    // إشارة جديدة عند الإغلاق → تنفذ الشمعة اللي بعدها
    if (!positions.has(ev.symbol) && !pending.has(ev.symbol) && positions.size + pending.size < maxPositions && ev.i < ds.candles.length - 1) {
      const d = scoreAt(ds.series, ev.i, marketFor(bar.t), { capital, riskPerTradePct });
      const dayChange = ev.i > 0 ? bar.c / ds.candles[ev.i - 1].c - 1 : 0;
      if (d.ok && d.decision === "BUY" && d.score >= minScore && dayChange < EGX.priceLimitPct * 0.95) {
        pending.set(ev.symbol, {
          stop: d.plan.stop,
          tp: tpMode === "tp2" ? d.plan.tp2 : d.plan.tp1,
          score: d.score,
          grade: d.grade,
          signalDate: ev.date,
        });
      }
    }
  }
  if (currentDate) equityCurve.push({ date: currentDate, equity: Math.round(markEquity()) });

  // إغلاق أي صفقات مفتوحة في الآخر
  for (const [sym, pos] of [...positions]) {
    const ds = bySym.get(sym);
    const bar = ds.candles[ds.candles.length - 1];
    closePos(sym, pos, bar, lastClose.get(sym) ?? bar.c, "end");
  }
  if (equityCurve.length) equityCurve[equityCurve.length - 1].equity = Math.round(cash);

  const splitDate = equityCurve.length ? equityCurve[Math.floor(equityCurve.length * 0.7)].date : null;
  const splitIdx = splitDate ? equityCurve.findIndex((p) => p.date >= splitDate) : -1;
  const equityAtSplit = splitIdx > 0 ? equityCurve[splitIdx - 1].equity : capital;
  const finalEquity = equityCurve.length ? equityCurve[equityCurve.length - 1].equity : capital;
  const days = equityCurve.length ? (Date.parse(equityCurve[equityCurve.length - 1].date) - Date.parse(equityCurve[0].date)) / 86400000 : 0;

  return {
    scope: "portfolio",
    symbols: datasets.length,
    splitDate,
    params: { capital, riskPerTradePct, feesPct, slippagePct, minScore, maxBars, tpMode, maxPositions, maxPositionPct },
    full: metrics(trades, equityCurve, capital),
    train: metrics(trades.filter((t) => t.exitDate < splitDate), equityCurve.slice(0, Math.max(splitIdx, 1)), capital),
    test: metrics(trades.filter((t) => t.exitDate >= splitDate), equityCurve.slice(Math.max(splitIdx, 1)), equityAtSplit),
    real: realMetrics({ returnPct: ((finalEquity - capital) / capital) * 100, days, macro }),
    benchmarkCurve: tbillCurve(equityCurve, macro?.tbillRatePct ?? null),
    monteCarlo: monteCarlo(trades.map((t) => t.rMultiple)),
    trades: trades.slice(-300),
    equityCurve,
  };
}

const round2 = (x) => Math.round(x * 100) / 100;

// تجميع نتائج باك تست كل السوق في إحصاءات واحدة (بالمقياس R)
export function aggregateRuns(runs, macro = null) {
  const trades = [];
  for (const r of runs) for (const t of r.trades) trades.push({ ...t, symbol: r.symbol });
  trades.sort((a, b) => (a.exitDate < b.exitDate ? -1 : a.exitDate > b.exitDate ? 1 : 0));
  const splitDates = runs.map((r) => r.splitDate).filter(Boolean).sort();
  const splitDate = splitDates[Math.floor(splitDates.length / 2)] || null;

  const rm = (ts) => {
    const rs = ts.map((t) => t.rMultiple);
    const wins = ts.filter((t) => t.rMultiple > 0);
    const losses = ts.filter((t) => t.rMultiple <= 0);
    const gw = sum(wins.map((t) => t.rMultiple));
    const gl = Math.abs(sum(losses.map((t) => t.rMultiple)));
    return {
      trades: ts.length,
      winRate: ts.length ? Math.round((wins.length / ts.length) * 1000) / 10 : 0,
      avgR: rs.length ? round2(avg(rs)) : 0,
      totalR: round2(sum(rs)),
      expectancyR: rs.length ? round2(avg(rs)) : 0,
      profitFactor: gl ? round2(gw / gl) : gw ? null : 0,
    };
  };

  let acc = 0;
  let peak = 0;
  let maxDD = 0;
  const rCurve = trades.map((t) => {
    acc += t.rMultiple;
    peak = Math.max(peak, acc);
    maxDD = Math.max(maxDD, peak - acc);
    return { date: t.exitDate, r: round2(acc) };
  });

  const perSymbol = runs.map((r) => ({
    symbol: r.symbol,
    name: r.name,
    trades: r.full.trades,
    winRate: r.full.winRate,
    avgR: r.full.avgR,
    totalR: r.full.totalR,
    netPnlEGP: r.full.netPnlEGP,
    returnPct: r.full.returnPct,
    maxDrawdownPct: r.full.maxDrawdownPct,
  }));

  const full = rm(trades);
  const firstPoint = runs[0]?.equityCurve?.[0];
  const lastPoint = runs[0]?.equityCurve?.[runs[0]?.equityCurve?.length - 1];
  const days = firstPoint && lastPoint ? (Date.parse(lastPoint.date) - Date.parse(firstPoint.date)) / 86400000 : 0;
  const avgSymbolReturnPct = round2(avg(perSymbol.map((s) => s.returnPct)));
  return {
    scope: "universe",
    symbols: runs.length,
    splitDate,
    full: {
      ...full,
      maxDrawdownR: round2(maxDD),
      avgSymbolReturnPct,
      positiveSymbols: perSymbol.filter((s) => s.totalR > 0).length,
    },
    train: rm(trades.filter((t) => t.exitDate < splitDate)),
    test: rm(trades.filter((t) => t.exitDate >= splitDate)),
    real: realMetrics({ returnPct: avgSymbolReturnPct, days, macro }),
    monteCarlo: monteCarlo(trades.map((t) => t.rMultiple)),
    perSymbol: perSymbol.sort((a, b) => b.totalR - a.totalR),
    rCurve,
  };
}
