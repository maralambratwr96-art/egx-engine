// هيكل السوق: سوينجات · BOS/CHoCH · فجوات سعرية FVG · دعم/مقاومة · تجمعات السيولة
export function buildStructure(candles, k = 2) {
  const n = candles.length;
  const trend = new Array(n).fill(0);
  const support = new Array(n).fill(null);
  const resistance = new Array(n).fill(null);
  const event = new Array(n).fill(null);
  const fvg = new Array(n).fill(null);

  const swingHighs = [];
  const swingLows = [];
  let currentTrend = 0;
  let lastEvent = null;
  let lastBullFvg = null;
  let lastBearFvg = null;

  for (let i = 0; i < n; i++) {
    // تأكيد السوينج عند i-k (لازم يكون قمم/قيعان حقيقية)
    const j = i - k;
    if (j >= k && j + k < n) {
      let isHigh = true;
      let isLow = true;
      for (let m = j - k; m <= j + k; m++) {
        if (m === j) continue;
        if (candles[m].h >= candles[j].h) isHigh = false;
        if (candles[m].l <= candles[j].l) isLow = false;
      }
      if (isHigh) swingHighs.push({ i: j, price: candles[j].h, broken: false });
      if (isLow) swingLows.push({ i: j, price: candles[j].l, broken: false });
    }

    const close = candles[i].c;

    // كسر قمة سوينج → BOS لو الاتجاه صاعد، CHoCH لو كان هابط
    const sh = [...swingHighs].reverse().find((s) => !s.broken);
    if (sh && close > sh.price) {
      sh.broken = true;
      const type = currentTrend === 1 ? "BOS" : "CHoCH";
      currentTrend = 1;
      lastEvent = { type, dir: 1, level: sh.price, i, swingI: sh.i };
    }
    const sl = [...swingLows].reverse().find((s) => !s.broken);
    if (sl && close < sl.price) {
      sl.broken = true;
      const type = currentTrend === -1 ? "BOS" : "CHoCH";
      currentTrend = -1;
      lastEvent = { type, dir: -1, level: sl.price, i, swingI: sl.i };
    }

    // دعم = أقرب قاع سوينج تحت السعر · مقاومة = أقرب قمة سوينج فوق السعر
    let sup = null;
    let res = null;
    for (const s of swingLows) if (s.price < close && (sup === null || s.price > sup)) sup = s.price;
    for (const s of swingHighs) if (s.price > close && (res === null || s.price < res)) res = s.price;

    // فجوات سعرية (FVG) من 3 شموع
    if (i >= 2) {
      if (candles[i].l > candles[i - 2].h) lastBullFvg = { dir: 1, bottom: candles[i - 2].h, top: candles[i].l, i };
      if (candles[i].h < candles[i - 2].l) lastBearFvg = { dir: -1, bottom: candles[i].h, top: candles[i - 2].l, i };
      if (lastBullFvg && candles[i].l < lastBullFvg.bottom) lastBullFvg = null;
      if (lastBearFvg && candles[i].h > lastBearFvg.top) lastBearFvg = null;
    }

    trend[i] = currentTrend;
    support[i] = sup;
    resistance[i] = res;
    event[i] = lastEvent;
    fvg[i] = lastBullFvg || lastBearFvg;
  }

  return { trend, support, resistance, event, fvg, swingHighs, swingLows };
}

// تجمعات سيولة: قمم/قيعان متساوية (كسرها بيجذب السعر)
export function liquidityPools(candles, k = 2, tolPct = 0.003) {
  const s = buildStructure(candles, k);
  const cluster = (points) => {
    const sorted = [...points].sort((a, b) => a.price - b.price);
    const pools = [];
    for (const p of sorted) {
      const last = pools[pools.length - 1];
      if (last && Math.abs(p.price - last.price) / last.price <= tolPct) {
        last.count++;
        last.price = (last.price * (last.count - 1) + p.price) / last.count;
        last.lastI = Math.max(last.lastI, p.i);
      } else {
        pools.push({ price: p.price, count: 1, lastI: p.i });
      }
    }
    return pools.filter((p) => p.count >= 2).sort((a, b) => b.count - a.count);
  };
  return { equalHighs: cluster(s.swingHighs), equalLows: cluster(s.swingLows) };
}
