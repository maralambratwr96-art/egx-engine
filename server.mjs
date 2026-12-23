// سيرفر EGXON: ملفات ثابتة + API للتحليل والمسح والخطة والباك تست
import http from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { UNIVERSE, findSymbol, yahooSymbol } from "./lib/universe.mjs";
import { fetchChart, searchYahoo, mapLimit } from "./lib/yahoo.mjs";
import { analyze } from "./lib/engine.mjs";
import { runBacktest, aggregateRuns, runPortfolioBacktest } from "./lib/backtest.mjs";
import { researchSweep } from "./lib/research.mjs";
import { buildPlan, planToMarkdown } from "./lib/plan.mjs";
import { EGX, sessionState } from "./lib/egx.mjs";
import { sma } from "./lib/indicators.mjs";
import { loadIntradayCandles } from "./lib/intraday.mjs";
import { loadMacro } from "./lib/macro.mjs";
import { readJournal, logPlanDecisions, evaluateEntry, summarizeJournal } from "./lib/journal.mjs";
import { TF, scanMarket, marketContext } from "./lib/scanner.mjs";
import { storagePath } from "./lib/storage.mjs";

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, "public");
const REPORTS_DIR = storagePath("reports");
const PORT = Number(process.env.PORT || 4310);
const HOST = process.env.HOST || "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8",
  ".woff2": "font/woff2",
};

const json = (res, data, status = 200) => {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
};
const fail = (res, message, status = 400) => json(res, { ok: false, error: message }, status);

// حد بسيط للطلبات الغالية عشان السيرفر يفضل شغال لو اتعرض على الإنترنت
const rateBuckets = new Map();
function rateLimit(ip, key, max, windowMs) {
  const k = `${ip}:${key}`;
  const now = Date.now();
  let b = rateBuckets.get(k);
  if (!b || now - b.start > windowMs) {
    b = { start: now, count: 0 };
    rateBuckets.set(k, b);
  }
  b.count++;
  if (rateBuckets.size > 5000) rateBuckets.clear();
  return b.count <= max;
}
const clientIp = (req) =>
  String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "?").split(",")[0].trim();

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("الطلب أكبر من المسموح"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error("JSON غير صالح"));
      }
    });
    req.on("error", reject);
  });
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === "/" ? "/index.html" : pathname;
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return fail(res, "مسار غير صالح", 400);
  }
  const filePath = path.resolve(PUBLIC_DIR, "." + decoded);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) return fail(res, "ممنوع", 403);
  if (!existsSync(filePath)) return fail(res, "الملف غير موجود", 404);
  try {
    const buf = await readFile(filePath);
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream" });
    res.end(buf);
  } catch (e) {
    fail(res, e.message, 500);
  }
}

// ── تحميل بيانات رمز واحد ──────────────────────────────────────────
async function loadSymbol(symbol, tf = "1d", rangeOverride = null) {
  const cfg = TF[tf] || TF["1d"];
  const range = rangeOverride || cfg.range;
  const info = findSymbol(symbol);
  if (!info) throw new Error(`الرمز ${symbol} مش في قائمة السوق`);
  if (cfg.minutes) {
    const imported = await loadIntradayCandles(info.symbol, cfg.minutes);
    if (imported && imported.length) {
      return { info, data: { candles: imported, price: imported[imported.length - 1].c, currency: "EGP", imported: true } };
    }
  }
  const data = await fetchChart(yahooSymbol(info.symbol), { range, interval: cfg.interval });
  return { info, data };
}

// ── الخطة اليومية ────────────────────────────────────────────────
const LATEST_PLAN = () => path.join(REPORTS_DIR, "latest.json");

async function getPlan({ refresh = false } = {}) {
  if (!refresh && existsSync(LATEST_PLAN())) {
    try {
      return JSON.parse(await readFile(LATEST_PLAN(), "utf8"));
    } catch {
      // لو الملف تلف نعيد توليده
    }
  }
  const scan = await scanMarket("1d", { force: refresh });
  const plan = buildPlan(scan);
  await mkdir(REPORTS_DIR, { recursive: true });
  const stamp = plan.date;
  await writeFile(path.join(REPORTS_DIR, `plan-${stamp}.json`), JSON.stringify(plan, null, 2), "utf8");
  await writeFile(path.join(REPORTS_DIR, `plan-${stamp}.md`), planToMarkdown(plan), "utf8");
  await writeFile(LATEST_PLAN(), JSON.stringify(plan, null, 2), "utf8");
  await logPlanDecisions(plan);
  return plan;
}

// ── الراوتر ──────────────────────────────────────────────────────
async function handleApi(req, res, url) {
  const p = url.pathname;
  const q = url.searchParams;

  if (p === "/api/health" && req.method === "GET") {
    return json(res, { ok: true, name: "egxon", uptime: Math.round(process.uptime()) });
  }

  const expensive =
    (p === "/api/backtest" && req.method === "POST") ||
    (["/api/scan", "/api/plan", "/api/live"].includes(p) && q.get("refresh") === "1");
  if (expensive && !rateLimit(clientIp(req), p, p === "/api/backtest" ? 6 : 4, 60000)) {
    return fail(res, "طلبات كتير بسرعة — استنى دقيقة وجرب تاني", 429);
  }

  if (p === "/api/config" && req.method === "GET") {
    return json(res, {
      ok: true,
      name: "EGXON",
      version: "1.0.0",
      egx: EGX,
      macro: await loadMacro(),
      ads: { adsenseClient: process.env.ADSENSE_CLIENT || null },
      universeCount: UNIVERSE.length,
      session: sessionState(),
      tfs: Object.keys(TF),
    });
  }

  if (p === "/api/universe" && req.method === "GET") {
    return json(res, { ok: true, universe: UNIVERSE });
  }

  if (p === "/api/market" && req.method === "GET") {
    const symbol = q.get("symbol") || "COMI";
    const tf = q.get("tf") || "1d";
    const range = q.get("range");
    const { info, data } = await loadSymbol(symbol, tf, range);
    const closes = data.candles.map((c) => c.c);
    const e20 = sma(closes, 20);
    const e50 = sma(closes, 50);
    const last = closes.length - 1;
    const prev = last > 0 ? closes[last - 1] : null;
    return json(res, {
      ok: true,
      symbol: info.symbol,
      name: info.name,
      sector: info.sector,
      currency: data.currency,
      price: closes[last],
      prevClose: prev,
      changePct: prev ? Math.round((closes[last] / prev - 1) * 10000) / 100 : null,
      tf,
      candles: data.candles.slice(-260),
      ema20: e20.slice(-260),
      ema50: e50.slice(-260),
    });
  }

  if (p === "/api/analyze" && req.method === "GET") {
    const symbol = q.get("symbol") || "COMI";
    const tf = q.get("tf") || "1d";
    const { info, data } = await loadSymbol(symbol, tf);
    const market = await marketContext();
    const a = analyze(data.candles, market);
    return json(res, { ok: a.ok, symbol: info.symbol, name: info.name, sector: info.sector, tf, price: data.price, market, ...a });
  }

  if (p === "/api/scan" && req.method === "GET") {
    const tf = q.get("tf") || "1d";
    const data = await scanMarket(tf, { force: q.get("refresh") === "1" });
    return json(res, data);
  }

  if (p === "/api/overview" && req.method === "GET") {
    const scan = await scanMarket("1d");
    const ok = scan.results.filter((r) => r.ok);
    const movers = [...ok].sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0));
    const sectors = {};
    for (const r of ok) {
      sectors[r.sector] ||= { sector: r.sector, count: 0, score: 0, change: 0 };
      sectors[r.sector].count++;
      sectors[r.sector].score += r.score;
      sectors[r.sector].change += r.changePct ?? 0;
    }
    const sectorRows = Object.values(sectors)
      .map((s) => ({ sector: s.sector, count: s.count, avgScore: Math.round(s.score / s.count), avgChange: Math.round((s.change / s.count) * 100) / 100 }))
      .sort((a, b) => b.avgScore - a.avgScore);
    const radar = (pred) =>
      ok
        .filter(pred)
        .map((r) => ({
          symbol: r.symbol,
          name: r.name,
          changePct: r.changePct,
          score: r.score,
          decision: r.decision,
          limit: r.quality?.limit || null,
          issues: (r.quality?.issues || []).map((x) => x.text),
        }));
    return json(res, {
      ok: true,
      session: scan.session,
      market: scan.market,
      summary: scan.summary,
      index: { symbol: "EW-EGX", name: scan.index.name, price: scan.index.price, change5dPct: scan.index.change5dPct, candles: scan.index.candles },
      limitRadar: {
        up: radar((r) => r.quality?.limit === "up"),
        down: radar((r) => r.quality?.limit === "down"),
        nearUp: radar((r) => r.quality?.limit === "near-up"),
        nearDown: radar((r) => r.quality?.limit === "near-down"),
        locked: radar((r) => r.quality?.locked),
        qualityWarnings: radar((r) => r.quality && !r.quality.ok),
      },
      topGainers: movers.slice(0, 6).map((r) => ({ symbol: r.symbol, name: r.name, changePct: r.changePct, score: r.score, decision: r.decision })),
      topLosers: movers.slice(-6).reverse().map((r) => ({ symbol: r.symbol, name: r.name, changePct: r.changePct, score: r.score, decision: r.decision })),
      topScores: ok.slice(0, 8).map((r) => ({ symbol: r.symbol, name: r.name, score: r.score, grade: r.grade, decision: r.decision })),
      sectors: sectorRows,
      rotation: scan.rotation,
      heat: ok.map((r) => ({
        symbol: r.symbol,
        name: r.name,
        sector: r.sector,
        price: r.price,
        changePct: r.changePct,
        score: r.score,
        grade: r.grade,
        decision: r.decision,
        rsPercentile: r.rotation?.percentile ?? null,
      })),
      generatedAt: scan.generatedAt,
    });
  }

  if (p === "/api/live" && req.method === "GET") {
    const data = await scanMarket("15m", { force: q.get("refresh") === "1" });
    return json(res, data);
  }

  if (p === "/api/plan" && req.method === "GET") {
    const plan = await getPlan({ refresh: q.get("refresh") === "1" });
    return json(res, { ok: true, plan });
  }

  if (p === "/api/journal" && req.method === "GET") {
    const journal = await readJournal();
    const symbols = [...new Set(journal.entries.map((e) => e.symbol))];
    const candleMap = new Map();
    await mapLimit(symbols, 6, async (sym) => {
      try {
        const d = await fetchChart(yahooSymbol(sym), { range: "1y", interval: "1d" });
        candleMap.set(sym, d.candles);
      } catch {
        // سهم مش متاح → outcome بدون بيانات
      }
    });
    const evaluated = journal.entries.map((e) => ({
      ...e,
      outcome: candleMap.has(e.symbol) ? evaluateEntry(e, candleMap.get(e.symbol)) : { status: "no-data", r: null },
    }));
    return json(res, { ok: true, riskPerTradePct: 1, ...summarizeJournal(evaluated) });
  }

  if (p === "/api/search" && req.method === "GET") {
    const query = (q.get("q") || "").trim();
    if (!query) return json(res, { ok: true, results: [] });
    const ql = query.toLowerCase();
    const local = UNIVERSE.filter(
      (u) => u.symbol.toLowerCase().includes(ql) || u.name.includes(query) || u.sector.includes(query)
    ).map((u) => ({ ...u, source: "local" }));
    let yahoo = [];
    try {
      yahoo = await searchYahoo(query);
    } catch {
      yahoo = [];
    }
    const extra = yahoo
      .map((y) => {
        const u = findSymbol(String(y.symbol).split(".")[0]);
        return u ? { ...u, source: "yahoo", yahoo: y.yahoo } : y;
      })
      .filter((y) => !local.some((l) => l.symbol === y.symbol));
    return json(res, { ok: true, results: [...local, ...extra] });
  }

  if (p === "/api/backtest" && req.method === "POST") {
    const body = await readBody(req);
    // مؤشر السوق المبني من نفس الأسهم (متساوي الأوزان) لمحاذاة حالة السوق يوم بيوم
    let indexCandles = null;
    try {
      const scan = await scanMarket("1d");
      indexCandles = (scan.market.series || []).map((pt) => ({ t: pt.t, o: pt.c, h: pt.c, l: pt.c, c: pt.c, v: 0 }));
    } catch {
      indexCandles = null;
    }
    const params = {
      capital: Number(body.capital) || EGX.portfolio.capitalEGP,
      riskPerTradePct: Number(body.riskPerTradePct) || EGX.portfolio.riskPerTradePct,
      minScore: Number(body.minScore) || 65,
      maxBars: Number(body.maxBars) || 25,
      tpMode: body.tpMode === "tp2" ? "tp2" : "tp1",
      feesPct: body.feesPct !== undefined ? Number(body.feesPct) : undefined,
      slippagePct: body.slippagePct !== undefined ? Number(body.slippagePct) : undefined,
    };
    const macro = await loadMacro();

    if (body.scope === "research") {
      const datasets = [];
      const failures = [];
      for (const u of UNIVERSE) {
        try {
          const data = await fetchChart(yahooSymbol(u.symbol), { range: "1y", interval: "1d" });
          datasets.push({ symbol: u.symbol, name: u.name, candles: data.candles });
        } catch (e) {
          failures.push({ symbol: u.symbol, error: e.message });
        }
      }
      const out = researchSweep({ datasets, indexCandles, baseParams: params, macro });
      return json(res, { ok: true, ...out, symbols: datasets.length, failures, params });
    }

    if (body.scope === "portfolio") {
      const datasets = [];
      const failures = [];
      for (const u of UNIVERSE) {
        try {
          const data = await fetchChart(yahooSymbol(u.symbol), { range: "1y", interval: "1d" });
          datasets.push({ symbol: u.symbol, name: u.name, candles: data.candles });
        } catch (e) {
          failures.push({ symbol: u.symbol, error: e.message });
        }
      }
      const bt = runPortfolioBacktest(datasets, { ...params, indexCandles, macro });
      return json(res, { ok: true, ...bt, failures });
    }

    if (body.scope === "universe") {
      const runs = [];
      const failures = [];
      for (const u of UNIVERSE) {
        try {
          const data = await fetchChart(yahooSymbol(u.symbol), { range: "1y", interval: "1d" });
          const bt = runBacktest(data.candles, { ...params, symbol: u.symbol, indexCandles, macro });
          runs.push({ symbol: u.symbol, name: u.name, ...bt });
        } catch (e) {
          failures.push({ symbol: u.symbol, error: e.message });
        }
      }
      const agg = aggregateRuns(runs, macro);
      return json(res, { ok: true, ...agg, failures, params });
    }

    const symbol = body.symbol || "COMI";
    const { info, data } = await loadSymbol(symbol, "1d");
    const bt = runBacktest(data.candles, { ...params, symbol: info.symbol, indexCandles, macro });
    return json(res, { ok: true, symbol: info.symbol, name: info.name, sector: info.sector, candles: data.candles.length, ...bt });
  }

  return fail(res, "المسار غير موجود", 404);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  try {
    if (url.pathname === "/healthz") return json(res, { ok: true, name: "egxon", uptime: Math.round(process.uptime()) });
    // SEO: robots و sitemap بيتولدا بنفس الدومين اللي الطلب جاي منه
    if (url.pathname === "/robots.txt") {
      const origin = `${req.headers["x-forwarded-proto"] || "http"}://${req.headers.host}`;
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
    }
    if (url.pathname === "/sitemap.xml") {
      const origin = `${req.headers["x-forwarded-proto"] || "http"}://${req.headers.host}`;
      res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8" });
      return res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${origin}/</loc><changefreq>daily</changefreq><priority>1.0</priority></url>\n</urlset>\n`);
    }
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (req.method === "GET" || req.method === "HEAD") return await serveStatic(req, res, url.pathname);
    return fail(res, "طريقة غير مسموحة", 405);
  } catch (e) {
    console.error("[EGX] خطأ:", e.message);
    return fail(res, e.message || "خطأ داخلي", 500);
  }
});

if (!process.env.VERCEL) {
  server.listen(PORT, HOST, () => {
    console.log(`\n  EGXON شغال على http://${HOST}:${PORT}\n  ${UNIVERSE.length} سهم مصري · بيانات حقيقية من السوق\n`);
  });
}

export { handleApi };
