// مسح السوق الموحد — نفس المنطق للسيرفر والتقرير اليومي
import { UNIVERSE, yahooSymbol } from "./universe.mjs";
import { fetchChart, mapLimit } from "./yahoo.mjs";
import { analyze } from "./engine.mjs";
import { sessionState } from "./egx.mjs";
import { sma, ema } from "./indicators.mjs";
import { loadIntradayCandles } from "./intraday.mjs";

export const TF = {
  "1d": { interval: "1d", range: "1y" },
  "1h": { interval: "60m", range: "3mo", minutes: 60 },
  "15m": { interval: "15m", range: "5d", minutes: 15 },
};

const scanCache = new Map();
const SCAN_TTL = { "1d": 3 * 60 * 1000, "1h": 2 * 60 * 1000, "15m": 2 * 60 * 1000 };
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const ret20Of = (closes) => {
  const i = closes.length - 1;
  return i >= 20 && closes[i - 20] ? closes[i] / closes[i - 20] - 1 : null;
};

export const breadthOf = (candleLists) => {
  const valid = candleLists.filter((c) => c && c.length > 20);
  if (!valid.length) return null;
  let above = 0;
  for (const candles of valid) {
    const closes = candles.map((x) => x.c);
    const m = sma(closes, 20);
    const i = closes.length - 1;
    if (m[i] !== null && closes[i] > m[i]) above++;
  }
  return above / valid.length;
};

// مؤشر سوق بديل: متوسط متساوي الأوزان لكل الأسهم المتاحة (لأن مؤشر EGX30 على Yahoo غير موثوق)
function syntheticMarket(rows) {
  const byDate = new Map();
  for (const r of rows) {
    if (!r.candles) continue;
    for (let i = 1; i < r.candles.length; i++) {
      const key = new Date(r.candles[i].t).toISOString().slice(0, 10);
      const prev = r.candles[i - 1].c;
      const cur = r.candles[i].c;
      if (!prev || !cur) continue;
      if (!byDate.has(key)) byDate.set(key, { t: r.candles[i].t, rets: [] });
      byDate.get(key).rets.push(cur / prev - 1);
    }
  }
  const dates = [...byDate.keys()].sort();
  let level = 100;
  const candles = [];
  for (const d of dates) {
    const { t, rets } = byDate.get(d);
    if (rets.length < 10) continue;
    const prevLevel = level;
    level *= 1 + rets.reduce((a, b) => a + b, 0) / rets.length;
    candles.push({ t, o: prevLevel, h: Math.max(prevLevel, level), l: Math.min(prevLevel, level), c: level, v: rets.length });
  }
  return candles;
}

function marketFromRows(rows) {
  const lists = rows.map((r) => r.candles).filter(Boolean);
  const synthetic = syntheticMarket(rows);
  const breadth20 = breadthOf(lists);

  let above50 = 0;
  let valid50 = 0;
  for (const candles of lists) {
    if (candles.length < 50) continue;
    valid50++;
    const closes = candles.map((x) => x.c);
    const m = sma(closes, 50);
    const i = closes.length - 1;
    if (m[i] !== null && closes[i] > m[i]) above50++;
  }
  const breadth50 = valid50 ? above50 / valid50 : null;

  const closes = synthetic.map((c) => c.c);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const last = closes.length - 1;
  let regime = "neutral";
  let label = "سوق عرضي";
  if (last >= 0 && e50[last] !== null && e20[last] !== null) {
    const above = closes[last] > e50[last];
    const stack = e20[last] > e50[last];
    const b50 = breadth50 ?? 0.5;
    if (above && stack && b50 >= 0.5) {
      regime = "bull";
      label = "سوق صاعد";
    } else if (!above && !stack && b50 <= 0.5) {
      regime = "bear";
      label = "سوق هابط";
    }
  }
  const prev5 = closes.length > 6 ? closes[closes.length - 6] : closes[0];
  const lastDayRets = rows
    .map((r) => (r.candles && r.candles.length > 1 ? r.candles[r.candles.length - 1].c / r.candles[r.candles.length - 2].c - 1 : null))
    .filter((x) => x !== null);

  return {
    regime,
    label,
    breadth: breadth20 === null ? null : Math.round(breadth20 * 100) / 100,
    breadthPct: breadth20 === null ? null : Math.round(breadth20 * 1000) / 10,
    breadth50Pct: breadth50 === null ? null : Math.round(breadth50 * 1000) / 10,
    avgChangePct: lastDayRets.length ? Math.round((lastDayRets.reduce((a, b) => a + b, 0) / lastDayRets.length) * 1000) / 10 : null,
    change5dPct: closes.length ? Math.round((closes[last] / prev5 - 1) * 1000) / 10 : null,
    price: closes.length ? Math.round(closes[last] * 100) / 100 : null,
    levelName: "مؤشر EGX متساوي الأوزان",
    series: synthetic.map((c) => ({ t: c.t, c: Math.round(c.c * 100) / 100 })),
    marketCandles: synthetic.slice(-120).map((c) => ({ t: c.t, c: Math.round(c.c * 100) / 100 })),
  };
}

export async function scanMarket(tf = "1d", { force = false } = {}) {
  const hit = scanCache.get(tf);
  if (!force && hit && Date.now() - hit.ts < (SCAN_TTL[tf] || 120000)) return hit.data;

  const rows = await mapLimit(UNIVERSE, 6, async (u) => {
    try {
      const cfg = TF[tf] || TF["1d"];
      if (cfg.minutes) {
        // شموع أقل من اليومي: من الملفات المستوردة أولاً (المصدر المجاني مش بيوفرها لمصر)
        const imported = await loadIntradayCandles(u.symbol, cfg.minutes);
        if (imported && imported.length >= 30) {
          return { u, candles: imported, price: imported[imported.length - 1].c, dataSource: "imported" };
        }
      }
      const data = await fetchChart(yahooSymbol(u.symbol), { range: cfg.range, interval: cfg.interval });
      return { u, candles: data.candles, price: data.price, dataSource: "yahoo" };
    } catch (e) {
      return { u, error: e.message };
    }
  });

  const market = marketFromRows(rows);

  const results = rows.map((r) => {
    if (!r.candles) return { symbol: r.u.symbol, name: r.u.name, sector: r.u.sector, ok: false, reason: r.error };
    const a = analyze(r.candles, market);
    const r20 = ret20Of(r.candles.map((c) => c.c));
    return {
      symbol: r.u.symbol,
      name: r.u.name,
      sector: r.u.sector,
      dataSource: r.dataSource,
      ret20Pct: r20 === null ? null : Math.round(r20 * 10000) / 100,
      lastCandle: new Date(r.candles[r.candles.length - 1].t).toISOString().slice(0, 10),
      ...a,
    };
  });
  results.sort((a, b) => (b.ok ? b.score : -1) - (a.ok ? a.score : -1));

  const okRows = results.filter((r) => r.ok);

  // ── الدوران والقوة النسبية مقابل السوق
  const marketRet20 = ret20Of(market.series.map((p) => p.c));
  const marketRet20Pct = marketRet20 === null ? null : Math.round(marketRet20 * 10000) / 100;
  const ranked = okRows
    .filter((r) => r.ret20Pct !== null && marketRet20Pct !== null)
    .map((r) => ({ r, rs: r.ret20Pct - marketRet20Pct }))
    .sort((a, b) => b.rs - a.rs);
  ranked.forEach((x, idx) => {
    x.r.rotation = {
      rsPct: Math.round(x.rs * 100) / 100,
      rank: idx + 1,
      percentile: Math.round(((ranked.length - idx) / ranked.length) * 100),
    };
  });
  const sectorMap = {};
  for (const x of ranked) {
    const sec = (sectorMap[x.r.sector] ||= { sector: x.r.sector, rs: [], ret: [] });
    sec.rs.push(x.rs);
    sec.ret.push(x.r.ret20Pct);
  }
  const rotation = {
    tf,
    marketRet20Pct,
    sectors: Object.values(sectorMap)
      .map((s) => ({ sector: s.sector, count: s.rs.length, avgRsPct: Math.round(avg(s.rs) * 100) / 100, avgRet20Pct: Math.round(avg(s.ret) * 100) / 100 }))
      .sort((a, b) => b.avgRsPct - a.avgRsPct),
    leaders: ranked.slice(0, 6).map((x) => ({ symbol: x.r.symbol, name: x.r.name, sector: x.r.sector, rsPct: Math.round(x.rs * 100) / 100, changePct: x.r.changePct, score: x.r.score, decision: x.r.decision })),
    laggards: ranked
      .slice(-6)
      .reverse()
      .map((x) => ({ symbol: x.r.symbol, name: x.r.name, sector: x.r.sector, rsPct: Math.round(x.rs * 100) / 100, changePct: x.r.changePct, score: x.r.score, decision: x.r.decision })),
  };
  const data = {
    ok: true,
    tf,
    generatedAt: new Date().toISOString(),
    session: sessionState(),
    market,
    summary: {
      total: results.length,
      analyzed: okRows.length,
      failed: results.length - okRows.length,
      buy: okRows.filter((r) => r.decision === "BUY").length,
      watch: okRows.filter((r) => r.decision === "WATCH").length,
      avoid: okRows.filter((r) => r.decision === "AVOID").length,
      avgScore: okRows.length ? Math.round(okRows.reduce((s, r) => s + r.score, 0) / okRows.length) : 0,
      up: okRows.filter((r) => (r.changePct ?? 0) > 0).length,
      down: okRows.filter((r) => (r.changePct ?? 0) < 0).length,
      imported: okRows.filter((r) => r.dataSource === "imported").length,
      limitUp: okRows.filter((r) => r.quality?.limit === "up").length,
      limitDown: okRows.filter((r) => r.quality?.limit === "down").length,
      locked: okRows.filter((r) => r.quality?.locked).length,
      qualityWarnings: okRows.filter((r) => r.quality && !r.quality.ok).length,
    },
    index: {
      symbol: "EW-EGX",
      name: market.levelName,
      price: market.price,
      change5dPct: market.change5dPct,
      candles: market.marketCandles,
    },
    rotation,
    results,
  };
  scanCache.set(tf, { ts: Date.now(), data });
  return data;
}

export async function marketContext() {
  const cached = scanCache.get("1d");
  if (cached) return cached.data.market;
  try {
    // لازم نفس سياق السوق المستخدم في المسح — ممنوع قرار مختلف حسب مين طلب الأول
    const scan = await scanMarket("1d");
    return scan.market;
  } catch {
    return { regime: "neutral", breadth: null, label: "سوق عرضي", note: "تعذر تحميل بيانات السوق" };
  }
}
