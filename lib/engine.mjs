// محرك القرار الحتمي: كل رقم بيتحسب بالكود، مفيش أي تخمين أو LLM
import { ema, rsi, macd, atr, adx, bollinger, relativeVolume, avgTurnover, rollingVWAP, obv, slopePct, highest, lowest } from "./indicators.mjs";
import { buildStructure, liquidityPools } from "./structure.mjs";
import { EGX, roundTripFees } from "./egx.mjs";
import { qualityCheck } from "./quality.mjs";
import { htfTrendPerBar, trendLabel } from "./timeframes.mjs";

export function buildSeries(candles) {
  const closes = candles.map((c) => c.c);
  const ind = {
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    rsi14: rsi(closes, 14),
    macd: macd(closes, 12, 26, 9),
    atr14: atr(candles, 14),
    adx14: adx(candles, 14),
    bb: bollinger(closes, 20, 2),
    relVol: relativeVolume(candles, 20),
    turnover: avgTurnover(candles, 20),
    vwap20: rollingVWAP(candles, 20),
    obv: obv(candles),
  };
  const struct = buildStructure(candles);
  const mtf = {
    weekly: htfTrendPerBar(candles, "week"),
    monthly: htfTrendPerBar(candles, "month"),
  };
  return { candles, closes, ind, struct, mtf, n: candles.length };
}

export function marketRegime(indexCandles) {
  if (!indexCandles || indexCandles.length < 60) return { regime: "neutral", breadth: null, note: "بيانات المؤشر غير كافية" };
  const closes = indexCandles.map((c) => c.c);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const last = closes.length - 1;
  const price = closes[last];
  const above50 = e50[last] !== null && price > e50[last];
  const above20 = e20[last] !== null && price > e20[last];
  const stack = e20[last] !== null && e50[last] !== null && e20[last] > e50[last];
  const regime = above50 && stack ? "bull" : !above50 && !stack ? "bear" : "neutral";
  const prev = indexCandles.length > 6 ? closes[last - 5] : closes[0];
  return {
    regime,
    label: regime === "bull" ? "سوق صاعد" : regime === "bear" ? "سوق هابط" : "سوق عرضي",
    price: round(price),
    change5dPct: round(((price - prev) / prev) * 100),
    ema20: round(e20[last]),
    ema50: round(e50[last]),
    above50,
    above20,
  };
}

const round = (x, d = 2) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const isoDate = (t) => new Date(t).toISOString().slice(0, 10);

export function scoreAt(series, i, market = { regime: "neutral", breadth: null }, opts = {}) {
  const { candles, closes, ind, struct } = series;
  const c = closes[i];
  const candle = candles[i];
  if (!candle) return { ok: false, reason: "شمعة غير موجودة" };
  const e20 = ind.ema20[i];
  const e50 = ind.ema50[i];
  const atrV = ind.atr14[i] ?? c * 0.02;
  const r = ind.rsi14[i];
  const hist = ind.macd.hist[i];
  const histPrev = ind.macd.hist[i - 1];
  const rv = ind.relVol[i];
  const to = ind.turnover[i];
  const adxV = ind.adx14[i];
  const sup = struct.support[i];
  const res = struct.resistance[i];
  const stTrend = struct.trend[i];
  const ev = struct.event[i];
  const fv = struct.fvg[i];

  // ── A) الاتجاه (20)
  let a = 0;
  if (e50 !== null && c > e50) a += 0.4;
  if (e20 !== null && e50 !== null && e20 > e50) a += 0.3;
  if (e20 !== null && c > e20) a += 0.2;
  const sl = slopePct(ind.ema20, i, 5);
  if (sl !== null && sl > 0) a += 0.1;
  a = clamp01(a);

  // ── B) الزخم (15)
  let b = 0;
  if (hist !== null && hist > 0) b += 0.5;
  if (hist !== null && histPrev !== null && hist > histPrev) b += 0.2;
  if (r !== null) {
    if (r >= 50 && r <= 70) b += 0.3;
    else if (r > 70 && r <= 78) b += 0.15;
    else if (r > 78) b += 0.05;
  }
  b = clamp01(b);

  // ── C) الهيكل (20)
  let cs = 0;
  if (stTrend === 1) cs += 0.5;
  else if (stTrend === 0) cs += 0.25;
  if (ev && ev.dir === 1 && i - ev.i <= 10) cs += 0.3;
  if (fv && fv.dir === 1 && c >= fv.bottom * 0.98 && c <= fv.top * 1.08) cs += 0.2;
  cs = clamp01(cs);

  // ── D) الحجم والسيولة (15)
  let d = 0;
  if (rv !== null) d += 0.5 * clamp01(rv / 2);
  if (to !== null) d += 0.5 * clamp01(Math.log10(Math.max(to, 1) / 1e6) / 1.7);
  d = clamp01(d);

  // ── E) جودة السيتاب والمخاطرة/المكافأة (20)
  const stopCandidate = Math.min(sup ? sup * 0.998 : c - 2 * atrV, c - 1.5 * atrV);
  let risk = c - stopCandidate;
  risk = Math.min(Math.max(risk, 0.015 * c), 0.07 * c);
  const room = res ? Math.max(res - c, 0) : c * 0.08;
  const rrRoom = room / risk;
  let e = 0;
  if (rrRoom >= 3) e += 0.7;
  else if (rrRoom >= 2) e += 0.55;
  else if (rrRoom >= 1.5) e += 0.4;
  else if (rrRoom >= 1) e += 0.2;
  if (sup && (c - sup) / c < 0.03) e += 0.15;
  const hi20 = highest(closes, i, 20);
  if (hi20 && c >= hi20 * 0.995) e += 0.15;
  e = clamp01(e);

  // ── F) حالة السوق (5)
  let f = 0;
  if (market.regime === "bull") f += 0.7;
  else if (market.regime === "neutral") f += 0.4;
  if (market.breadth !== null && market.breadth !== undefined) f += 0.3 * clamp01(market.breadth);
  else f += 0.15;
  f = clamp01(f);

  // ── G) الفريمات الكبيرة (5): أسبوعي وشهري من الشموع المكتملة فقط
  const wTrend = series.mtf?.weekly?.[i] ?? 0;
  const mTrend = series.mtf?.monthly?.[i] ?? 0;
  let g = 0;
  if (wTrend === 1) g += 0.5;
  else if (wTrend === 0) g += 0.25;
  if (mTrend === 1) g += 0.3;
  else if (mTrend === 0) g += 0.15;
  if (wTrend === 1 && stTrend === 1) g += 0.2;
  g = clamp01(g);

  let score = 20 * a + 15 * b + 20 * cs + 15 * d + 20 * e + 5 * f + 5 * g;

  // ── تحذيرات وتعديلات حتمية
  const warnings = [];
  const reasons = [];
  let capped = false;
  if (to !== null && to < 2e6) {
    warnings.push(`سيولة ضعيفة: متوسط التداول اليومي ${fmtM(to)} فقط`);
    score = Math.min(score, 50);
    capped = true;
  }
  if (r !== null && r > 78) {
    warnings.push(`تشبع شراء قوي (RSI ${round(r, 1)}) — الدخول متأخر`);
    score -= 5;
  }
  if (res && res - c < 1.2 * atrV) {
    warnings.push(`مقاومة قريبة جدًا عند ${round(res)} — مساحة الربح ضيقة`);
    score -= 5;
  }
  if (market.regime === "bear") {
    warnings.push("السوق العام هابط (المؤشر تحت متوسط 50) — القرار محافظ");
    score -= 6;
  }
  if (adxV !== null && adxV < 18) {
    warnings.push(`السوق عرضي (ADX ${round(adxV, 1)})`);
    score -= 3;
  }
  const dayMove = candle.o ? ((c - candle.o) / candle.o) * 100 : 0;
  if (dayMove >= EGX.priceLimitPct * 95) warnings.push("السهم قريب من حد الحركة اليومي (±10%) — احتمال ضعف التنفيذ");

  score = Math.max(0, Math.min(100, Math.round(score)));
  const grade = score >= 78 ? "A" : score >= 65 ? "B" : score >= 50 ? "C" : "D";

  // ── خطة الصفقة
  const entry = c;
  const stop = entry - risk;
  let tp1 = res && res > entry + risk ? res : entry + 2 * risk;
  if ((tp1 - entry) / risk < 1.2) tp1 = entry + 2 * risk;
  let tp2 = entry + 3 * risk;
  if (res && res > tp1) tp2 = Math.max(tp2, res);

  const capital = opts.capitalEGP ?? EGX.portfolio.capitalEGP;
  const riskPct = opts.riskPerTradePct ?? EGX.portfolio.riskPerTradePct;
  const riskEGP = capital * riskPct;
  const shares = Math.max(0, Math.min(Math.floor(riskEGP / risk), Math.floor(capital / entry)));
  const posValue = shares * entry;
  const fees = roundTripFees(posValue);
  const netR1 = shares > 0 ? (shares * (tp1 - entry) - fees) / (shares * risk) : 0;
  const rr1 = (tp1 - entry) / risk;
  const rr2 = (tp2 - entry) / risk;

  let decision = "AVOID";
  const bear = market.regime === "bear";
  const buyOk = bear ? score >= 72 && rr1 >= 2.5 : score >= 65 && rr1 >= 1.5;
  if (buyOk) decision = "BUY";
  else if (score >= 50) decision = "WATCH";
  const decisionLabel = decision === "BUY" ? "شراء" : decision === "WATCH" ? "مراقبة" : "تجنب";

  // ── أسباب مقروءة بالأرقام
  if (a >= 0.7) reasons.push("الاتجاه صاعد: السعر فوق EMA20 وEMA50");
  if (ev && ev.dir === 1 && i - ev.i <= 10) reasons.push(`كسر هيكل صاعد (${ev.type}) عند ${round(ev.level)}`);
  if (fv && fv.dir === 1 && c >= fv.bottom * 0.98 && c <= fv.top * 1.08) reasons.push(`فجوة سعرية صاعدة (FVG) بين ${round(fv.bottom)} و${round(fv.top)}`);
  if (rv !== null && rv >= 1.2) reasons.push(`حجم تداول ${round(rv, 1)}× المتوسط`);
  if (b >= 0.6) reasons.push("زخم إيجابي (MACD فوق الإشارة وRSI في نطاق صحي)");
  if (rrRoom >= 2) reasons.push(`مساحة مقاومة ${round(rrRoom, 1)}R قبل أقرب مقاومة`);
  if (market.regime === "bull") reasons.push("السوق العام داعم (المؤشر فوق متوسطاته)");
  if (wTrend === 1 && mTrend === 1) reasons.push("توافق الفريمات: أسبوعي وشهري صاعد");
  if (wTrend === -1 && mTrend === -1) warnings.push("الفريمات الكبيرة (أسبوعي/شهري) هابطة");
  if (sup && (c - sup) / c < 0.03) reasons.push(`قريب من دعم ${round(sup)}`);
  if (!reasons.length) reasons.push("مفيش إشارات قوية متجمعة");

  return {
    ok: true,
    date: isoDate(candle.t),
    price: round(c),
    changePct: round(dayMove),
    score,
    grade,
    decision,
    decisionLabel,
    capped,
    factors: {
      trend: { raw: round(a, 2), weight: 20, points: round(a * 20, 1), label: "الاتجاه" },
      momentum: { raw: round(b, 2), weight: 15, points: round(b * 15, 1), label: "الزخم" },
      structure: { raw: round(cs, 2), weight: 20, points: round(cs * 20, 1), label: "الهيكل" },
      volume: { raw: round(d, 2), weight: 15, points: round(d * 15, 1), label: "الحجم والسيولة" },
      setup: { raw: round(e, 2), weight: 20, points: round(e * 20, 1), label: "السيتاب والمخاطرة" },
      market: { raw: round(f, 2), weight: 5, points: round(f * 5, 1), label: "حالة السوق" },
      mtf: { raw: round(g, 2), weight: 5, points: round(g * 5, 1), label: "الفريمات الكبيرة" },
    },
    metrics: {
      rsi: round(r, 1),
      macdHist: round(hist, 3),
      adx: round(adxV, 1),
      atrPct: round((atrV / c) * 100, 2),
      relVolume: round(rv, 2),
      turnoverEGP: to === null ? null : Math.round(to),
      support: round(sup),
      resistance: round(res),
      structureTrend: stTrend === 1 ? "صاعد" : stTrend === -1 ? "هابط" : "عرضي",
      mtf: { weekly: trendLabel(wTrend), monthly: trendLabel(mTrend), daily: stTrend === 1 ? "صاعد" : stTrend === -1 ? "هابط" : "عرضي" },
      fvg: fv ? { dir: fv.dir === 1 ? "صاعدة" : "هابطة", bottom: round(fv.bottom), top: round(fv.top) } : null,
      lastEvent: ev ? { type: ev.type, dir: ev.dir === 1 ? "صاعد" : "هابط", level: round(ev.level), barsAgo: i - ev.i } : null,
    },
    plan: {
      entry: round(entry),
      stop: round(stop),
      tp1: round(tp1),
      tp2: round(tp2),
      riskPerShare: round(risk),
      riskPct: round((risk / entry) * 100),
      rr1: round(rr1),
      rr2: round(rr2),
      netR1: round(netR1),
      shares,
      positionValueEGP: round(posValue),
      riskEGP: round(shares * risk),
      feesEGP: fees,
      capitalEGP: capital,
      riskPerTradePct: riskPct,
    },
    reasons,
    warnings,
  };
}

function fmtM(v) {
  if (v >= 1e6) return `${(v / 1e6).toLocaleString("ar-EG", { maximumFractionDigits: 1 })} مليون جنيه`;
  return `${Math.round(v).toLocaleString("ar-EG")} جنيه`;
}

export function analyze(candles, market, opts = {}) {
  if (!candles || candles.length < 60) return { ok: false, reason: "بيانات غير كافية (محتاج 60 شمعة على الأقل)" };
  const series = buildSeries(candles);
  const last = candles.length - 1;
  const result = scoreAt(series, last, market, opts);
  const quality = qualityCheck(candles);
  for (const iss of quality.issues) result.warnings.push(iss.text);
  if (quality.locked) {
    result.decision = "WATCH";
    result.decisionLabel = "مراقبة";
    result.warnings.push("ممنوع دخول جديد: السهم مقفول على حد الحركة");
  }
  result.quality = quality;
  // توزيع القرار: ليه اتغير عن آخر شمعة؟
  const prev = last > 0 ? scoreAt(series, last - 1, market, opts) : null;
  if (prev) result.attribution = diffDecisions(prev, result);
  return result;
}

function diffDecisions(prev, cur) {
  const factors = Object.keys(cur.factors)
    .map((k) => ({
      key: k,
      label: cur.factors[k].label,
      before: prev.factors[k].points,
      after: cur.factors[k].points,
      delta: Math.round((cur.factors[k].points - prev.factors[k].points) * 10) / 10,
    }))
    .filter((x) => Math.abs(x.delta) >= 0.1)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const summary = [];
  if (prev.decision !== cur.decision) summary.push(`القرار اتغير من «${prev.decisionLabel}» إلى «${cur.decisionLabel}»`);
  if (prev.grade !== cur.grade) summary.push(`الدرجة اتغيرت من ${prev.grade} إلى ${cur.grade}`);
  summary.push(`التقييم ${prev.score} → ${cur.score} (${cur.score - prev.score >= 0 ? "+" : ""}${cur.score - prev.score})`);
  const top = factors[0];
  if (top) summary.push(`${top.delta > 0 ? "تحسن" : "تراجع"} ${top.label} (${top.delta > 0 ? "+" : ""}${top.delta} نقطة)`);
  return {
    prevScore: prev.score,
    scoreDelta: cur.score - prev.score,
    prevDecision: prev.decision,
    prevDecisionLabel: prev.decisionLabel,
    factors,
    summary,
  };
}

export function analyzeSeries(series, market, opts = {}) {
  return scoreAt(series, series.n - 1, market, opts);
}
