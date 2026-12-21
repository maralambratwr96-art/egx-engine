// مؤشرات فنية مكتوبة بالكود بالكامل (بدون مكتبات) — كلها ترجع مصفوفات بنفس طول الشموع
const arr = (n) => new Array(n).fill(null);

export function sma(values, p) {
  const out = arr(values.length);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i] ?? 0;
    if (i >= p) sum -= values[i - p] ?? 0;
    if (i >= p - 1) out[i] = sum / p;
  }
  return out;
}

export function ema(values, p) {
  const out = arr(values.length);
  const k = 2 / (p + 1);
  let prev = null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined) continue;
    if (i < p - 1) {
      sum += v;
      continue;
    }
    if (prev === null) {
      sum += v;
      prev = sum / p;
    } else {
      prev = v * k + prev * (1 - k);
    }
    out[i] = prev;
  }
  return out;
}

export function rsi(closes, p = 14) {
  const out = arr(closes.length);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const g = Math.max(diff, 0);
    const l = Math.max(-diff, 0);
    if (i <= p) {
      gain += g;
      loss += l;
      if (i === p) {
        gain /= p;
        loss /= p;
        out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      }
    } else {
      gain = (gain * (p - 1) + g) / p;
      loss = (loss * (p - 1) + l) / p;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
  }
  return out;
}

export function macd(closes, fast = 12, slow = 26, signalP = 9) {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => (f[i] !== null && s[i] !== null ? f[i] - s[i] : null));
  const valid = line.filter((v) => v !== null);
  const sigValid = ema(valid, signalP);
  const signal = arr(closes.length);
  let k = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== null) signal[i] = sigValid[k++];
  }
  const hist = line.map((v, i) => (v !== null && signal[i] !== null ? v - signal[i] : null));
  return { line, signal, hist };
}

export function trueRange(candles) {
  return candles.map((c, i) =>
    i === 0 ? c.h - c.l : Math.max(c.h - c.l, Math.abs(c.h - candles[i - 1].c), Math.abs(c.l - candles[i - 1].c))
  );
}

export function atr(candles, p = 14) {
  const tr = trueRange(candles);
  const out = arr(tr.length);
  let prev = null;
  let sum = 0;
  for (let i = 0; i < tr.length; i++) {
    if (i < p) {
      sum += tr[i];
      if (i === p - 1) {
        prev = sum / p;
        out[i] = prev;
      }
    } else {
      prev = (prev * (p - 1) + tr[i]) / p;
      out[i] = prev;
    }
  }
  return out;
}

export function bollinger(closes, p = 20, k = 2) {
  const mid = sma(closes, p);
  const upper = arr(closes.length);
  const lower = arr(closes.length);
  for (let i = p - 1; i < closes.length; i++) {
    let s = 0;
    for (let j = i - p + 1; j <= i; j++) s += (closes[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / p);
    upper[i] = mid[i] + k * sd;
    lower[i] = mid[i] - k * sd;
  }
  return { mid, upper, lower };
}

export function adx(candles, p = 14) {
  const n = candles.length;
  const plusDM = arr(n);
  const minusDM = arr(n);
  for (let i = 1; i < n; i++) {
    const up = candles[i].h - candles[i - 1].h;
    const down = candles[i - 1].l - candles[i].l;
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const tr = trueRange(candles);
  const smooth = (vals) => {
    const out = arr(n);
    let sum = 0;
    let prev = null;
    for (let i = 1; i < n; i++) {
      if (i <= p) {
        sum += vals[i] ?? 0;
        if (i === p) {
          prev = sum;
          out[i] = prev;
        }
      } else {
        prev = prev - prev / p + (vals[i] ?? 0);
        out[i] = prev;
      }
    }
    return out;
  };
  const trS = smooth(tr);
  const pS = smooth(plusDM);
  const mS = smooth(minusDM);
  const dx = arr(n);
  for (let i = 0; i < n; i++) {
    if (trS[i] && pS[i] !== null && mS[i] !== null) {
      const pdi = (100 * pS[i]) / trS[i];
      const mdi = (100 * mS[i]) / trS[i];
      const sum = pdi + mdi;
      dx[i] = sum ? (100 * Math.abs(pdi - mdi)) / sum : 0;
    }
  }
  const out = arr(n);
  let prev = null;
  let sum = 0;
  let count = 0;
  for (let i = p; i < n; i++) {
    if (dx[i] === null) continue;
    if (prev === null) {
      sum += dx[i];
      count++;
      if (count === p) {
        prev = sum / p;
        out[i] = prev;
      }
    } else {
      prev = (prev * (p - 1) + dx[i]) / p;
      out[i] = prev;
    }
  }
  return out;
}

export function obv(candles) {
  const out = arr(candles.length);
  let v = 0;
  for (let i = 0; i < candles.length; i++) {
    if (i > 0) v += candles[i].c >= candles[i - 1].c ? candles[i].v : -candles[i].v;
    out[i] = v;
  }
  return out;
}

export function rollingVWAP(candles, p = 20) {
  const out = arr(candles.length);
  for (let i = p - 1; i < candles.length; i++) {
    let pv = 0;
    let vol = 0;
    for (let j = i - p + 1; j <= i; j++) {
      const tp = (candles[j].h + candles[j].l + candles[j].c) / 3;
      pv += tp * candles[j].v;
      vol += candles[j].v;
    }
    out[i] = vol ? pv / vol : candles[i].c;
  }
  return out;
}

export function relativeVolume(candles, p = 20) {
  const vols = candles.map((c) => c.v);
  const avg = sma(vols, p);
  return candles.map((c, i) => (avg[i] ? c.v / avg[i] : null));
}

export function avgTurnover(candles, p = 20) {
  const turn = candles.map((c) => c.c * c.v);
  return sma(turn, p);
}

export function slopePct(values, i, lookback) {
  if (i - lookback < 0) return null;
  const a = values[i - lookback];
  const b = values[i];
  if (a === null || b === null || !a) return null;
  return (b - a) / a;
}

export function highest(values, i, lookback) {
  let m = -Infinity;
  for (let j = Math.max(0, i - lookback + 1); j <= i; j++) if (values[j] > m) m = values[j];
  return m === -Infinity ? null : m;
}

export function lowest(values, i, lookback) {
  let m = Infinity;
  for (let j = Math.max(0, i - lookback + 1); j <= i; j++) if (values[j] < m) m = values[j];
  return m === Infinity ? null : m;
}
