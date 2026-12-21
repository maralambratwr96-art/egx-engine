// فيد بيانات السوق من Yahoo Finance مع كاش على القرص + احتياطات
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { storagePath } from "./storage.mjs";

const CACHE_DIR = storagePath("data", "cache");
const mem = new Map();
const TTL_MS = { intraday: 4 * 60 * 1000, daily: 30 * 60 * 1000 };

const cacheKey = (symbol, range, interval) =>
  `v2__${symbol.replace(/[^\w.-]/g, "_")}__${range}__${interval}`.toLowerCase();

async function readDiskCache(key) {
  try {
    const file = path.join(CACHE_DIR, `${key}.json`);
    if (!existsSync(file)) return null;
    const raw = JSON.parse(await readFile(file, "utf8"));
    const ttl = raw.ttlMs || TTL_MS.daily;
    if (Date.now() - raw.ts > ttl) return null;
    return raw.data;
  } catch {
    return null;
  }
}

async function writeDiskCache(key, data, ttlMs) {
  try {
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(path.join(CACHE_DIR, `${key}.json`), JSON.stringify({ ts: Date.now(), ttlMs, data }), "utf8");
  } catch {
    // الكاش رفاهية — لو فشل الحفظ نكمل عادي
  }
}

const BASE = "https://query1.finance.yahoo.com/v8/finance/chart/";

function normalize(json) {
  const result = json?.chart?.result?.[0];
  if (!result) {
    const err = json?.chart?.error?.description || "مفيش بيانات";
    throw new Error(err);
  }
  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const candles = [];
  for (let i = 0; i < ts.length; i++) {
    const c = q.close?.[i];
    if (c === null || c === undefined) continue;
    candles.push({
      t: ts[i] * 1000,
      o: q.open?.[i] ?? c,
      h: q.high?.[i] ?? c,
      l: q.low?.[i] ?? c,
      c,
      v: q.volume?.[i] ?? 0,
    });
  }
  if (!candles.length) throw new Error("مفيش شموع صالحة");
  // Yahoo أحيانًا بترجع الأسعار التاريخية معدّلة بمعامل (تجزئة/زيادة رأس مال) مختلف عن السعر الحالي.
  // بنعيد التطبيع على السعر الحالي عشان الأرقام تطابق السوق الحقيقي.
  const lastClose = candles[candles.length - 1].c;
  const ref = result.meta?.regularMarketPrice;
  let scaled = false;
  if (ref && lastClose && Math.abs(ref / lastClose - 1) > 0.005) {
    const k = ref / lastClose;
    for (const cd of candles) {
      cd.o *= k;
      cd.h *= k;
      cd.l *= k;
      cd.c *= k;
    }
    scaled = true;
  }
  return {
    symbol: result.meta?.symbol,
    name: result.meta?.longName || result.meta?.shortName || result.meta?.symbol,
    currency: result.meta?.currency,
    exchange: result.meta?.exchangeName,
    price: result.meta?.regularMarketPrice ?? candles[candles.length - 1].c,
    prevClose: result.meta?.chartPreviousClose ?? null,
    scaled,
    candles,
  };
}

export async function fetchChart(yahooSym, { range = "1y", interval = "1d", force = false } = {}) {
  const key = cacheKey(yahooSym, range, interval);
  const ttl = interval === "1d" ? TTL_MS.daily : TTL_MS.intraday;
  if (!force) {
    const hit = mem.get(key);
    if (hit && Date.now() - hit.ts < ttl) return hit.data;
    const disk = await readDiskCache(key);
    if (disk) {
      mem.set(key, { ts: Date.now(), data: disk });
      return disk;
    }
  }
  const url = `${BASE}${encodeURIComponent(yahooSym)}?range=${range}&interval=${interval}&includePrePost=false`;
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (egx-engine)" },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = normalize(await res.json());
      mem.set(key, { ts: Date.now(), data });
      await writeDiskCache(key, data, ttl);
      return data;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw new Error(`فشل جلب ${yahooSym}: ${lastErr?.message || lastErr}`);
}

export async function searchYahoo(query) {
  const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=15&newsCount=0`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return (json.quotes || [])
    .filter((q) => String(q.symbol || "").endsWith(".CA") || q.exchange === "CAI")
    .map((q) => ({ symbol: String(q.symbol).replace(/\.CA$/, ""), yahoo: q.symbol, name: q.longname || q.shortname, exchange: q.exchange }));
}

// تشغيل مهام بعدد محدود في نفس الوقت
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
