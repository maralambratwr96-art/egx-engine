// إعادة تجميع الشموع اليومية على أسبوعي/شهري + اتجاه الفريم الأعلى بدون نظر للمستقبل
import { ema } from "./indicators.mjs";

export function htfKey(t, period) {
  const d = new Date(t);
  if (period === "month") return `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
  // أسبوع يبدأ الاثنين (UTC)
  const day = (d.getUTCDay() + 6) % 7;
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
  return String(monday);
}

export function resample(candles, period) {
  const out = [];
  let cur = null;
  for (const c of candles) {
    const k = htfKey(c.t, period);
    if (!cur || cur.key !== k) {
      if (cur) out.push(cur.bar);
      cur = { key: k, bar: { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v } };
    } else {
      const b = cur.bar;
      b.h = Math.max(b.h, c.h);
      b.l = Math.min(b.l, c.l);
      b.c = c.c;
      b.v += c.v;
    }
  }
  if (cur) out.push(cur.bar);
  return out;
}

// لكل شمعة يومية: اتجاه آخر شمعة أعلى *مكتملة* (بدون تسريب مستقبل)
export function htfTrendPerBar(dailyCandles, period) {
  const htf = resample(dailyCandles, period);
  const closes = htf.map((c) => c.c);
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const trend = htf.map((c, i) => {
    if (e20[i] === null || e50[i] === null) return 0;
    if (c.c > e50[i] && e20[i] > e50[i]) return 1;
    if (c.c < e50[i] && e20[i] < e50[i]) return -1;
    return 0;
  });
  const out = new Array(dailyCandles.length).fill(0);
  let k = -1;
  let prevKey = null;
  for (let i = 0; i < dailyCandles.length; i++) {
    const key = htfKey(dailyCandles[i].t, period);
    if (key !== prevKey) {
      k++;
      prevKey = key;
    }
    out[i] = k > 0 ? trend[k - 1] : 0;
  }
  return out;
}

export const trendLabel = (v) => (v === 1 ? "صاعد" : v === -1 ? "هابط" : "عرضي");
