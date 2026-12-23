"use strict";

/* ═══════════════ الحالة والأدوات ═══════════════ */
const state = {
  config: null,
  universe: [],
  overview: null,
  scan: null,
  scanTf: "1d",
  scanFilter: "ALL",
  scanSearch: "",
  anTf: "1d",
  analyzeLoaded: false,
  plan: null,
  bt: null,
  journal: null,
  heatMode: "change",
};

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const fmt = (n, d = 2) =>
  n === null || n === undefined || Number.isNaN(Number(n))
    ? "—"
    : Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtInt = (n) => fmt(n, 0);
const pct = (n, d = 2) => (n === null || n === undefined ? "—" : `${n > 0 ? "+" : ""}${fmt(n, d)}%`);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));

async function api(path, opts) {
  const res = await fetch(path, opts);
  let j;
  try {
    j = await res.json();
  } catch {
    throw new Error(`رد غير صالح من السيرفر (${res.status})`);
  }
  if (!j.ok) throw new Error(j.error || `خطأ ${res.status}`);
  return j;
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 5000);
}

function debounce(fn, ms = 150) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

/* ═══════════════ ساعة القاهرة وحالة الجلسة ═══════════════ */
function cairoNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Cairo",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday];
  return { wd, hh: Number(parts.hour), mm: Number(parts.minute) };
}

function sessionInfo() {
  const { wd, hh, mm } = cairoNow();
  const trading = [0, 1, 2, 3, 4].includes(wd);
  const t = hh * 60 + mm;
  const open = 10 * 60;
  const close = 14 * 60 + 30;
  let status = "closed";
  let label = "السوق مقفول";
  if (!trading) label = wd === 5 || wd === 6 ? "إجازة (الجمعة/السبت)" : "إجازة";
  else if (t >= open && t <= close) {
    status = "open";
    label = "السوق مفتوح";
  } else if (t < open && t >= open - 30) {
    status = "pre";
    label = "ما قبل الافتتاح";
  } else if (t > close) label = "السوق قفل";
  return { status, label, hh, mm };
}

function renderClock() {
  const s = sessionInfo();
  const badge = $("#sessionBadge");
  badge.className = `badge ${s.status === "open" ? "open" : s.status === "pre" ? "pre" : "closed"}`;
  badge.textContent = s.label;
  $("#cairoClock").textContent = `القاهرة ${String(s.hh).padStart(2, "0")}:${String(s.mm).padStart(2, "0")}`;
}

/* ═══════════════ التابات ═══════════════ */
function switchTab(name) {
  $$("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $$(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${name}`));
  if (name === "scan" && !state.scan) loadScan();
  if (name === "analyze" && !state.analyzeLoaded) runAnalyze();
  if (name === "plan" && !state.plan) loadPlan();
  if (name === "journal" && !state.journal) loadJournal();
}

function bindTabs() {
  $$("#tabs button").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $("#refreshAll").addEventListener("click", () => {
    renderClock();
    const active = $("#tabs button.active")?.dataset.tab;
    if (active === "overview") loadOverview();
    else if (active === "scan") loadScan(true);
    else if (active === "analyze") runAnalyze();
    else if (active === "plan") loadPlan(true);
  });
}

/* ═══════════════ الرسومات (Canvas) ═══════════════ */
const chartRegistry = new Map();

function registerChart(canvas, render) {
  chartRegistry.set(canvas, render);
  render();
}

window.addEventListener(
  "resize",
  debounce(() => {
    for (const [canvas, render] of chartRegistry) {
      if (!canvas.isConnected) {
        chartRegistry.delete(canvas);
        continue;
      }
      render();
    }
  }, 200)
);

function fitCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(320, Math.floor(rect.width));
  const h = Math.max(140, Math.floor(rect.height));
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

const dateShort = (t) => new Date(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });

function drawCandles(canvas, candles, ema20 = [], ema50 = []) {
  if (!canvas || !candles?.length) return;
  const render = () => {
    const { ctx, w, h } = fitCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const pad = { l: 10, r: 64, t: 14, b: 24 };
    const plotW = w - pad.l - pad.r;
    const volH = (h - pad.t - pad.b) * 0.16;
    const gap = 10;
    const priceH = h - pad.t - pad.b - volH - gap;
    const n = candles.length;

    const highs = candles.map((c) => c.h);
    const lows = candles.map((c) => c.l);
    for (const v of [...ema20, ...ema50]) {
      if (v !== null && v !== undefined) {
        highs.push(v);
        lows.push(v);
      }
    }
    let max = Math.max(...highs);
    let min = Math.min(...lows);
    const range = max - min || 1;
    max += range * 0.04;
    min -= range * 0.04;

    const x = (i) => pad.l + (i + 0.5) * (plotW / n);
    const y = (p) => pad.t + ((max - p) / (max - min)) * priceH;

    // شبكة وأسعار
    ctx.font = "11px system-ui";
    ctx.textAlign = "right";
    for (let g = 0; g <= 4; g++) {
      const p = min + ((max - min) * g) / 4;
      const yy = y(p);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.beginPath();
      ctx.moveTo(pad.l, yy);
      ctx.lineTo(pad.l + plotW, yy);
      ctx.stroke();
      ctx.fillStyle = "#8b98a8";
      ctx.fillText(p.toFixed(2), w - 8, yy + 4);
    }

    // فوليوم
    const maxVol = Math.max(...candles.map((c) => c.v), 1);
    const volBase = h - pad.b;
    candles.forEach((c, i) => {
      const up = c.c >= c.o;
      ctx.fillStyle = up ? "rgba(34,197,94,.35)" : "rgba(239,68,68,.35)";
      const vh = (c.v / maxVol) * volH;
      const bw = Math.max(1, Math.min(8, (plotW / n) * 0.55));
      ctx.fillRect(x(i) - bw / 2, volBase - vh, bw, vh);
    });

    // الشموع
    const bw = Math.max(1.5, Math.min(9, (plotW / n) * 0.62));
    candles.forEach((c, i) => {
      const up = c.c >= c.o;
      const color = up ? "#22c55e" : "#ef4444";
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      const xi = x(i);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xi, y(c.h));
      ctx.lineTo(xi, y(c.l));
      ctx.stroke();
      const yo = y(c.o);
      const yc = y(c.c);
      ctx.fillRect(xi - bw / 2, Math.min(yo, yc), bw, Math.max(1.2, Math.abs(yc - yo)));
    });

    // متوسطات
    const line = (vals, color) => {
      if (!vals?.length) return;
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      let started = false;
      vals.forEach((v, i) => {
        if (v === null || v === undefined || i >= n) return;
        const xi = x(i);
        const yi = y(v);
        if (!started) {
          ctx.moveTo(xi, yi);
          started = true;
        } else ctx.lineTo(xi, yi);
      });
      ctx.stroke();
    };
    line(ema20, "#f59e0b");
    line(ema50, "#38bdf8");

    // آخر سعر
    const last = candles[n - 1].c;
    const yl = y(last);
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(255,255,255,.25)";
    ctx.beginPath();
    ctx.moveTo(pad.l, yl);
    ctx.lineTo(pad.l + plotW, yl);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = "#e7eef6";
    ctx.fillRect(w - 60, yl - 9, 52, 18);
    ctx.fillStyle = "#060a0f";
    ctx.textAlign = "center";
    ctx.fillText(last.toFixed(2), w - 34, yl + 4);

    // تواريخ
    ctx.fillStyle = "#8b98a8";
    ctx.textAlign = "left";
    ctx.fillText(dateShort(candles[0].t), pad.l, h - 7);
    ctx.textAlign = "right";
    ctx.fillText(dateShort(candles[n - 1].t), pad.l + plotW, h - 7);
  };
  registerChart(canvas, render);
}

function drawLine(canvas, values, color = "#22c55e", secondary = null) {
  if (!canvas || !values?.length) return;
  const render = () => {
    const { ctx, w, h } = fitCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const pts = values.map((v, i) => ({ i, v })).filter((p) => p.v !== null && p.v !== undefined && !Number.isNaN(p.v));
    if (pts.length < 2) return;
    const extra = (secondary?.values || []).filter((v) => v !== null && v !== undefined && !Number.isNaN(v));
    const pad = { l: 8, r: 58, t: 12, b: 20 };
    const plotW = w - pad.l - pad.r;
    const plotH = h - pad.t - pad.b;
    const all = [...pts.map((p) => p.v), ...extra];
    let max = Math.max(...all);
    let min = Math.min(...all);
    const range = max - min || Math.abs(max) * 0.02 || 1;
    max += range * 0.06;
    min -= range * 0.06;
    const x = (idx) => pad.l + (idx / (values.length - 1)) * plotW;
    const y = (v) => pad.t + ((max - v) / (max - min)) * plotH;

    ctx.font = "11px system-ui";
    ctx.textAlign = "right";
    for (let g = 0; g <= 3; g++) {
      const v = min + ((max - min) * g) / 3;
      const yy = y(v);
      ctx.strokeStyle = "rgba(255,255,255,0.055)";
      ctx.beginPath();
      ctx.moveTo(pad.l, yy);
      ctx.lineTo(pad.l + plotW, yy);
      ctx.stroke();
      ctx.fillStyle = "#8b98a8";
      ctx.fillText(v >= 1000 ? Math.round(v).toLocaleString("en-US") : v.toFixed(2), w - 6, yy + 4);
    }

    const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + plotH);
    grad.addColorStop(0, hexToRgba(color, 0.28));
    grad.addColorStop(1, hexToRgba(color, 0));

    ctx.beginPath();
    ctx.moveTo(x(pts[0].i), y(pts[0].v));
    for (const p of pts) ctx.lineTo(x(p.i), y(p.v));
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.lineTo(x(pts[pts.length - 1].i), pad.t + plotH);
    ctx.lineTo(x(pts[0].i), pad.t + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // خط المقارنة (مثلاً الأذون) متقطع
    if (extra.length) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      extra.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
      ctx.strokeStyle = secondary.color || "#eab308";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    const last = pts[pts.length - 1];
    ctx.beginPath();
    ctx.arc(x(last.i), y(last.v), 3, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  registerChart(canvas, render);
}

function hexToRgba(hex, a) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/* ═══════════════ عناصر مشتركة ═══════════════ */
const stat = (label, value, sub = "", tone = "") =>
  `<div class="stat ${tone}"><span class="stat-label">${esc(label)}</span><span class="stat-value">${value}</span><span class="stat-sub">${sub}</span></div>`;

const decisionClass = (d) => (d === "BUY" ? "buy" : d === "WATCH" ? "watch" : "avoid");

function openSymbol(symbol) {
  state.analyzeLoaded = true;
  $("#anSymbol").value = symbol;
  switchTab("analyze");
  runAnalyze();
}

/* ═══════════════ نظرة السوق ═══════════════ */
async function loadOverview() {
  try {
    const d = await api("/api/overview");
    state.overview = d;
    const m = d.market || {};
    const s = d.summary || {};
    $("#overviewStats").innerHTML = [
      stat("أسهم ممسوحة", s.analyzed ?? "—", `من ${s.total ?? "—"} سهم مصري`, ""),
      stat("فرص شراء", s.buy ?? 0, "قرار حتمي = شراء", "green"),
      stat("مراقبة", s.watch ?? 0, "قرب الشروط", "gold"),
      stat("متوسط التقييم", s.avgScore ?? "—", "من 100", "blue"),
      stat("فوق متوسط 20", `${fmt(m.breadthPct, 1)}%`, "اتساع السوق", (m.breadthPct ?? 0) >= 50 ? "green" : "red"),
      stat("متوسط تغير اليوم", pct(m.avgChangePct), `${s.up ?? 0} صاعد · ${s.down ?? 0} هابط`, (m.avgChangePct ?? 0) >= 0 ? "green" : "red"),
    ].join("");

    $("#indexMeta").textContent = `${d.index?.name || "مؤشر السوق"} · ${fmt(d.index?.price)} · ${pct(d.index?.change5dPct)} في 5 جلسات`;
    drawLine($("#indexChart"), (d.index?.candles || []).map((p) => p.c), (d.index?.change5dPct ?? 0) >= 0 ? "#22c55e" : "#ef4444");

    $("#marketState").innerHTML = `
      <div class="ms-regime ${m.regime || "neutral"}">${esc(m.label || "سوق عرضي")}</div>
      <div class="ms-row"><span>الأسهم فوق متوسط 20</span><strong>${fmt(m.breadthPct, 1)}%</strong></div>
      <div class="bar"><i class="${(m.breadthPct ?? 0) >= 50 ? "" : "gold"}" style="width:${Math.max(2, Math.min(100, m.breadthPct ?? 0))}%"></i></div>
      <div class="ms-row"><span>الأسهم فوق متوسط 50</span><strong>${fmt(m.breadth50Pct, 1)}%</strong></div>
      <div class="bar"><i class="${(m.breadth50Pct ?? 0) >= 50 ? "" : "red"}" style="width:${Math.max(2, Math.min(100, m.breadth50Pct ?? 0))}%"></i></div>
      <div class="ms-row"><span>متوسط تغير اليوم</span><strong class="${(m.avgChangePct ?? 0) >= 0 ? "up-text" : "down-text"}">${pct(m.avgChangePct)}</strong></div>
      <div class="ms-row"><span>تغير المؤشر (5 جلسات)</span><strong class="${(m.change5dPct ?? 0) >= 0 ? "up-text" : "down-text"}">${pct(m.change5dPct)}</strong></div>
      <div class="ms-row"><span>الجلسة</span><strong>${esc(d.session?.label || "—")}</strong></div>
    `;

    $("#topScores").innerHTML =
      (d.topScores || [])
        .map(
          (r) => `<div class="list-row" data-symbol="${esc(r.symbol)}">
            <div><span class="sym">${esc(r.symbol)}</span><span class="nm">${esc(r.name)}</span></div>
            <span class="score-pill score-${(r.grade || "d").toLowerCase()}">${r.score}</span>
          </div>`
        )
        .join("") || `<p class="muted">مفيش بيانات.</p>`;

    const moverRow = (r) => `<div class="list-row" data-symbol="${esc(r.symbol)}">
        <div><span class="sym">${esc(r.symbol)}</span><span class="nm">${esc(r.name)}</span></div>
        <span class="${(r.changePct ?? 0) >= 0 ? "up-text" : "down-text"}">${pct(r.changePct)}</span>
      </div>`;
    $("#movers").innerHTML = `
      <div><h3>أعلى ارتفاع</h3><ul class="clean">${(d.topGainers || []).filter((r) => (r.changePct ?? 0) > 0).map(moverRow).join("") || "<li class='muted'>—</li>"}</ul></div>
      <div><h3>أعلى انخفاض</h3><ul class="clean">${(d.topLosers || []).filter((r) => (r.changePct ?? 0) < 0).map(moverRow).join("") || "<li class='muted'>—</li>"}</ul></div>
    `;

    $("#sectors").innerHTML =
      (d.sectors || [])
        .map(
          (s) => `<div class="sector-row">
            <span>${esc(s.sector)} <span class="muted small">(${s.count})</span></span>
            <b class="num">${s.avgScore}</b>
            <div class="bar"><i class="${s.avgScore >= 65 ? "" : s.avgScore >= 50 ? "gold" : "red"}" style="width:${Math.max(2, s.avgScore)}%"></i></div>
          </div>`
        )
        .join("") || `<p class="muted">مفيش بيانات.</p>`;

    const radarRow = (r, tone = "") =>
      `<div class="list-row" data-symbol="${esc(r.symbol)}" title="${esc((r.issues || []).join(" · "))}">
        <div><span class="sym">${esc(r.symbol)}</span><span class="nm">${esc(r.name)}</span></div>
        <span class="${tone}">${r.changePct === null || r.changePct === undefined ? "" : pct(r.changePct)}</span>
      </div>`;
    const lr = d.limitRadar || {};
    const group = (title, rows, tone, empty = "مفيش") =>
      `<div><h3>${title}</h3><ul class="clean">${
        rows.length ? rows.map((r) => radarRow(r, tone)).join("") : `<li class="muted small">${empty}</li>`
      }</ul></div>`;
    const seen = new Set();
    const radarMisc = [...(lr.locked || []), ...(lr.qualityWarnings || [])].filter((r) => {
      if (seen.has(r.symbol)) return false;
      seen.add(r.symbol);
      return true;
    });
    $("#limitRadar").innerHTML = [
      group("حد أعلى / قريب منه", [...(lr.up || []), ...(lr.nearUp || [])], "up-text"),
      group("حد أدنى / قريب منه", [...(lr.down || []), ...(lr.nearDown || [])], "down-text"),
      group("مقفول / تحذيرات بيانات", radarMisc, "warn-dot", "مفيش تحذيرات"),
    ].join("");
    renderRotation(d.rotation);
    renderHeatmap();
  } catch (e) {
    toast(`تعذر تحميل نظرة السوق: ${e.message}`);
  }
}

function renderRotation(rot) {
  if (!rot?.sectors?.length) {
    $("#rotation").innerHTML = `<p class="muted">مفيش بيانات كفاية.</p>`;
    $("#rotationLeaders").innerHTML = "";
    return;
  }
  $("#rotation").innerHTML = rot.sectors
    .map((s) => {
      const w = Math.max(3, Math.min(100, ((s.avgRsPct + 5) / 10) * 100));
      return `<div class="sector-row">
        <span>${esc(s.sector)} <span class="muted small">(${s.count})</span></span>
        <b class="num ${s.avgRsPct >= 0 ? "up-text" : "down-text"}">${s.avgRsPct > 0 ? "+" : ""}${s.avgRsPct}%</b>
        <div class="bar"><i class="${s.avgRsPct >= 0 ? "" : "red"}" style="width:${w}%"></i></div>
      </div>`;
    })
    .join("");
  const row = (r) => `<div class="list-row" data-symbol="${esc(r.symbol)}">
      <div><span class="sym">${esc(r.symbol)}</span><span class="nm">${esc(r.sector)}</span></div>
      <span class="${r.rsPct >= 0 ? "up-text" : "down-text"}">${r.rsPct > 0 ? "+" : ""}${r.rsPct}%</span>
    </div>`;
  $("#rotationLeaders").innerHTML = `
    <div><h3>أقوى نسبيًا</h3><ul class="clean">${rot.leaders.map(row).join("")}</ul></div>
    <div><h3>أضعف نسبيًا</h3><ul class="clean">${rot.laggards.map(row).join("")}</ul></div>`;
}

function renderHeatmap() {
  const heat = state.overview?.heat || [];
  const mode = state.heatMode;
  $("#heatmap").innerHTML =
    heat
      .map((h) => {
        let bg;
        let val;
        if (mode === "change") {
          const v = h.changePct ?? 0;
          const a = 0.12 + 0.6 * Math.min(1, Math.abs(v) / 5);
          bg = v > 0.01 ? `rgba(34,197,94,${a})` : v < -0.01 ? `rgba(239,68,68,${a})` : "rgba(139,152,168,.12)";
          val = pct(h.changePct);
        } else {
          const s = h.score ?? 0;
          const a = 0.12 + 0.6 * (s / 100);
          bg = s >= 65 ? `rgba(34,197,94,${a})` : s >= 50 ? `rgba(234,179,8,${a})` : `rgba(239,68,68,${a})`;
          val = `${h.score} ${h.grade}`;
        }
        return `<div class="heat-tile" data-symbol="${esc(h.symbol)}" style="background:${bg}"
          title="${esc(h.name)} · ${esc(h.sector)} · سعر ${fmt(h.price)} · ${pct(h.changePct)} · تقييم ${h.score} ${h.grade} · ${esc(h.decision)}">
          <b>${esc(h.symbol)}</b><span>${val}</span>
        </div>`;
      })
      .join("") || `<p class="muted">مفيش بيانات.</p>`;
}

/* ═══════════════ مسح السوق ═══════════════ */
async function loadScan(force = false) {
  const tbody = $("#scanTable tbody");
  tbody.innerHTML = `<tr><td colspan="13" class="empty-cell"><span class="loading"></span>جاري مسح السوق وتحميل الشموع الحقيقية… (أول مرة ممكن ياخد دقيقة)</td></tr>`;
  try {
    const d = await api(`/api/scan?tf=${state.scanTf}${force ? "&refresh=1" : ""}`);
    state.scan = d;
    renderScan();
    if (state.scanTf === "15m") renderClock();
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="13" class="empty-cell">تعذر المسح: ${esc(e.message)}</td></tr>`;
    toast(e.message);
  }
}

function renderScan() {
  const d = state.scan;
  if (!d) return;
  $("#scanMeta").textContent = `آخر تحديث ${new Date(d.generatedAt).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })} · ${d.session?.label || ""} · بيانات قد تكون متأخرة ~15 دقيقة`;
  $("#scanSummary").innerHTML = [
    `<span class="chip">ممسوح <strong>${d.summary.analyzed}</strong></span>`,
    `<span class="chip green">شراء <strong>${d.summary.buy}</strong></span>`,
    `<span class="chip gold">مراقبة <strong>${d.summary.watch}</strong></span>`,
    `<span class="chip red">تجنب <strong>${d.summary.avoid}</strong></span>`,
    `<span class="chip">متوسط التقييم <strong>${d.summary.avgScore}</strong></span>`,
    `<span class="chip">السوق <strong>${esc(d.market?.label || "—")}</strong></span>`,
    `<span class="chip">فوق متوسط 20 <strong>${fmt(d.market?.breadthPct, 1)}%</strong></span>`,
    d.summary.imported ? `<span class="chip green">لحظي مستورد <strong>${d.summary.imported}</strong></span>` : "",
  ].join("");

  const f = state.scanFilter;
  const q = state.scanSearch.trim().toLowerCase();
  const rows = (d.results || [])
    .filter((r) => r.ok)
    .filter((r) => f === "ALL" || r.decision === f)
    .filter((r) => !q || `${r.symbol} ${r.name} ${r.sector}`.toLowerCase().includes(q));

  const tbody = $("#scanTable tbody");
  if (!rows.length) {
    const hint =
      state.scanTf !== "1d" && !d.summary.analyzed
        ? `مفيش شموع لحظية كفاية من المصدر المجاني للبورصة المصرية. حط ملفات CSV في data/intraday/ (مثال: COMI.csv) وهتتقرأ تلقائيًا.`
        : "مفيش نتائج مطابقة للفلتر.";
    tbody.innerHTML = `<tr><td colspan="13" class="empty-cell">${hint}</td></tr>`;
    return;
  }
  tbody.innerHTML = rows
    .map((r, i) => {
      const limitLabel = { up: "حد أعلى", down: "حد أدنى", "near-up": "قريب من الحد الأعلى", "near-down": "قريب من الحد الأدنى" }[r.quality?.limit] || "";
      const noteTitle = [limitLabel, ...(r.warnings || [])].filter(Boolean).join(" · ");
      return `<tr data-symbol="${esc(r.symbol)}">
        <td class="muted num">${i + 1}</td>
        <td class="sym-cell">${esc(r.symbol)}${r.quality?.locked ? " 🔒" : ""}<small>${esc(r.name)}</small></td>
        <td class="muted">${esc(r.sector)}</td>
        <td class="num">${fmt(r.price)}</td>
        <td class="num ${(r.changePct ?? 0) >= 0 ? "up" : "down"}">${pct(r.changePct)}</td>
        <td class="num ${(r.rotation?.rsPct ?? 0) >= 0 ? "up" : "down"}">${r.rotation ? r.rotation.percentile : "—"}</td>
        <td><span class="score-pill score-${(r.grade || "d").toLowerCase()}">${r.score} ${r.grade}</span></td>
        <td><span class="badge ${decisionClass(r.decision)}">${esc(r.decisionLabel)}</span></td>
        <td class="num">${fmt(r.plan?.entry)}</td>
        <td class="num">${fmt(r.plan?.stop)}</td>
        <td class="num">${fmt(r.plan?.tp1)}</td>
        <td class="num">${fmt(r.plan?.rr1, 1)}</td>
        <td><span class="warn-dot" title="${esc(noteTitle)}">${r.warnings?.length ? `⚠ ${r.warnings.length}` : "✓"}</span></td>
      </tr>`;
    })
    .join("");
}

function bindScan() {
  $$("#scanTf button").forEach((b) =>
    b.addEventListener("click", () => {
      state.scanTf = b.dataset.tf;
      $$("#scanTf button").forEach((x) => x.classList.toggle("active", x === b));
      loadScan();
    })
  );
  $("#scanRefresh").addEventListener("click", () => loadScan(true));
  $$("#scanFilters button").forEach((b) =>
    b.addEventListener("click", () => {
      state.scanFilter = b.dataset.f;
      $$("#scanFilters button").forEach((x) => x.classList.toggle("active", x === b));
      renderScan();
    })
  );
  $("#scanSearch").addEventListener("input", (e) => {
    state.scanSearch = e.target.value;
    renderScan();
  });
}

/* ═══════════════ تحليل سهم ═══════════════ */
async function runAnalyze() {
  const symbol = $("#anSymbol").value;
  const tf = state.anTf;
  const box = $("#anContent");
  box.className = "empty";
  box.innerHTML = `<span class="loading"></span>جاري تحليل ${esc(symbol)}…`;
  try {
    const [a, m] = await Promise.all([
      api(`/api/analyze?symbol=${encodeURIComponent(symbol)}&tf=${tf}`),
      api(`/api/market?symbol=${encodeURIComponent(symbol)}&tf=${tf}`),
    ]);
    state.analyzeLoaded = true;
    renderAnalysis(a, m);
  } catch (e) {
    box.innerHTML = `<p class="muted">تعذر التحليل: ${esc(e.message)}</p>`;
    toast(e.message);
  }
}

const planCell = (label, value) => `<div class="plan-cell"><span>${esc(label)}</span><strong>${value}</strong></div>`;

const factorRow = (f) => `<div class="factor">
    <span class="muted">${esc(f.label)}</span>
    <div class="bar"><i class="${f.raw >= 0.65 ? "" : f.raw >= 0.4 ? "gold" : "red"}" style="width:${Math.max(2, f.raw * 100)}%"></i></div>
    <b class="num">${f.points}/${f.weight}</b>
  </div>`;

function metricCells(m) {
  const items = [
    ["RSI", m.rsi],
    ["ADX", m.adx],
    ["ATR %", m.atrPct !== null ? `${m.atrPct}%` : "—"],
    ["حجم نسبي", m.relVolume !== null ? `${m.relVolume}×` : "—"],
    ["سيولة يومية", m.turnoverEGP !== null ? `${fmtInt(m.turnoverEGP)} ج.م` : "—"],
    ["دعم", fmt(m.support)],
    ["مقاومة", fmt(m.resistance)],
    ["الهيكل", m.structureTrend],
    ["فريم أسبوعي", m.mtf?.weekly],
    ["فريم شهري", m.mtf?.monthly],
    ["آخر حدث", m.lastEvent ? `${m.lastEvent.type} ${m.lastEvent.dir} (${m.lastEvent.barsAgo} شمعة)` : "—"],
    ["FVG", m.fvg ? `${m.fvg.dir} ${fmt(m.fvg.bottom)}–${fmt(m.fvg.top)}` : "—"],
  ];
  return items.map(([k, v]) => `<div class="metric"><span>${esc(k)}</span><b>${esc(String(v ?? "—"))}</b></div>`).join("");
}

function renderAnalysis(r, m) {
  const box = $("#anContent");
  box.className = "";
  $("#anMeta").textContent = `${r.tf === "1d" ? "يومي" : r.tf === "1h" ? "ساعة" : "15 دقيقة"} · آخر شمعة ${r.date || "—"}`;
  box.innerHTML = `
    <div class="an-head">
      <h2>${esc(r.symbol)}</h2>
      <span class="muted">${esc(r.name)} · ${esc(r.sector)}</span>
      <span class="an-price">${fmt(m.price)} <small class="${(m.changePct ?? 0) >= 0 ? "up-text" : "down-text"}">${pct(m.changePct)}</small></span>
    </div>
    <div class="card">
      <canvas id="anChart" class="chart tall"></canvas>
      <div class="small muted" style="margin-top:8px">EMA20 <span style="color:#f59e0b">━</span> · EMA50 <span style="color:#38bdf8">━</span> · أخضر = شمعة صاعدة · أحمر = هابطة</div>
    </div>
    <div class="card">
      <div class="verdict">
        <div class="score-ring ${(r.grade || "d").toLowerCase()}"><b>${r.score}</b><span>التقييم ${r.grade}</span></div>
        <div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
            <span class="badge ${decisionClass(r.decision)}">${esc(r.decisionLabel)}</span>
            <span class="muted small">${esc(r.reasons?.[0] || "")}</span>
          </div>
          <div class="plan-grid">
            ${planCell("الدخول", fmt(r.plan.entry))}
            ${planCell("الوقف", fmt(r.plan.stop))}
            ${planCell("هدف 1", fmt(r.plan.tp1))}
            ${planCell("هدف 2", fmt(r.plan.tp2))}
            ${planCell("R:R هدف 1", fmt(r.plan.rr1, 1))}
            ${planCell("مخاطرة/سهم", fmt(r.plan.riskPerShare))}
            ${planCell("الكمية", fmtInt(r.plan.shares))}
            ${planCell("قيمة الصفقة", `${fmtInt(r.plan.positionValueEGP)} ج.م`)}
          </div>
        </div>
      </div>
    </div>
    ${r.attribution ? `<div class="card">
      <div class="card-head"><h2>ليه القرار اتغير؟</h2><span class="muted small">مقارنة بآخر شمعة</span></div>
      <div class="chips" style="margin-bottom:10px">${r.attribution.summary.map((s) => `<span class="chip">${esc(s)}</span>`).join("")}</div>
      <div class="metrics-grid">${r.attribution.factors.slice(0, 8).map((f) => `<div class="metric"><span>${esc(f.label)}</span><b class="${f.delta >= 0 ? "up-text" : "down-text"}">${f.delta > 0 ? "+" : ""}${f.delta}</b></div>`).join("") || `<span class="muted small">مفيش تغير في العوامل.</span>`}</div>
    </div>` : ""}
    <div class="two-col">
      <div class="card">
        <div class="card-head"><h2>تحليل العوامل</h2><span class="muted small">كل نقطة محسوبة بالكود</span></div>
        ${Object.values(r.factors).map(factorRow).join("")}
      </div>
      <div class="card">
        <div class="card-head"><h2>القياسات</h2><span class="muted small">من الشموع الحقيقية</span></div>
        <div class="metrics-grid">${metricCells(r.metrics)}</div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>الأسباب والتحذيرات</h2><span class="muted small">${r.warnings?.length || 0} تحذير</span></div>
      <div class="reasons">
        ${(r.reasons || []).map((x) => `<div class="reason good">${esc(x)}</div>`).join("")}
        ${(r.warnings || []).map((x) => `<div class="reason warn">${esc(x)}</div>`).join("")}
      </div>
    </div>
  `;
  drawCandles($("#anChart"), m.candles, m.ema20, m.ema50);
}

function bindAnalyze() {
  $$("#anTf button").forEach((b) =>
    b.addEventListener("click", () => {
      state.anTf = b.dataset.tf;
      $$("#anTf button").forEach((x) => x.classList.toggle("active", x === b));
      runAnalyze();
    })
  );
  $("#anRun").addEventListener("click", runAnalyze);
  $("#anSymbol").addEventListener("change", runAnalyze);
}

/* ═══════════════ خطة بكرة ═══════════════ */
async function loadPlan(force = false) {
  const box = $("#planContent");
  box.className = "empty";
  box.innerHTML = `<span class="loading"></span>${force ? "جاري مسح السوق وتوليد خطة جديدة…" : "جاري تحميل الخطة…"}`;
  try {
    const d = await api(`/api/plan${force ? "?refresh=1" : ""}`);
    state.plan = d.plan;
    renderPlan(d.plan);
  } catch (e) {
    box.innerHTML = `<p class="muted">تعذر توليد الخطة: ${esc(e.message)}</p>`;
    toast(e.message);
  }
}

function renderPlan(p) {
  $("#planMeta").textContent = `خطة ${p.date} · اتولدت ${new Date(p.generatedAt).toLocaleString("ar-EG")}`;
  const box = $("#planContent");
  box.className = "";
  const card = (r, kind) => `<div class="plan-card ${kind}" data-symbol="${esc(r.symbol)}">
      <div class="plan-card-top">
        <div><span class="sym">${esc(r.symbol)}</span> <span class="nm">${esc(r.name)}</span></div>
        <span class="score-pill score-${(r.grade || "d").toLowerCase()}">${r.score} ${r.grade}</span>
      </div>
      <div class="plan-line">
        <span>سعر <b>${fmt(r.price)}</b></span>
        <span>دخول <b>${fmt(r.entry)}</b></span>
        <span>وقف <b>${fmt(r.stop)}</b></span>
        <span>هدف <b>${fmt(r.tp1)}</b></span>
        <span>R:R <b>${fmt(r.rr1, 1)}</b></span>
      </div>
      <div class="small muted">${esc((r.reasons || []).slice(0, 2).join(" · "))}</div>
    </div>`;

  box.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>ملخص الخطة</h2><span class="muted small">${esc(p.market?.label || "")}</span></div>
      <div class="chips">
        <span class="chip">الأسهم فوق متوسط 20 <strong>${fmt(p.market?.breadthPct, 1)}%</strong></span>
        <span class="chip">فوق متوسط 50 <strong>${fmt(p.market?.breadth50Pct, 1)}%</strong></span>
        <span class="chip green">شراء <strong>${p.counts.buy}</strong></span>
        <span class="chip gold">مراقبة <strong>${p.counts.watch}</strong></span>
        <span class="chip red">تجنب <strong>${p.counts.avoid}</strong></span>
      </div>
      <p class="small muted" style="margin:0">${esc(p.note || "")}</p>
    </div>
    <div class="plan-section">
      <h2>فرص شراء</h2>
      <div class="plan-cards">${p.buys.length ? p.buys.map((r) => card(r, "buy")).join("") : `<p class="muted">مفيش فرصة شراء مطابقة للقواعد النهارده — ده قرار حتمي مش عيب.</p>`}</div>
    </div>
    <div class="plan-section">
      <h2>قائمة المراقبة</h2>
      <div class="plan-cards">${p.watch.length ? p.watch.map((r) => card(r, "watch")).join("") : `<p class="muted">فاضية.</p>`}</div>
    </div>
    <details class="card">
      <summary class="muted" style="cursor:pointer">قائمة التجنب (${p.avoid.length})</summary>
      <div class="plan-cards" style="margin-top:12px">${p.avoid.map((r) => card(r, "avoid")).join("")}</div>
    </details>
  `;
}

/* ═══════════════ باك تست ═══════════════ */
function bindBacktest() {
  $("#researchRun").addEventListener("click", async () => {
    const btn = $("#researchRun");
    btn.disabled = true;
    btn.textContent = "جاري البحث…";
    $("#researchResult").innerHTML = `<p class="muted" style="margin-top:12px"><span class="loading"></span>بنجرّب التركيبات على كل السوق…</p>`;
    try {
      const d = await api("/api/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "research", capital: Number($("#btCapital").value), riskPerTradePct: Number($("#btRisk").value) / 100 }),
      });
      renderResearch(d);
    } catch (e) {
      toast(e.message);
      $("#researchResult").innerHTML = `<p class="muted">${esc(e.message)}</p>`;
    } finally {
      btn.disabled = false;
      btn.textContent = "شغّل مختبر البحث";
    }
  });
  $("#btForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = ev.target.querySelector("button");
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = "جاري التشغيل…";
    try {
      const body = {
        scope: $("#btScope").value,
        symbol: $("#btSymbol").value,
        minScore: Number($("#btMinScore").value),
        capital: Number($("#btCapital").value),
        riskPerTradePct: Number($("#btRisk").value) / 100,
        tpMode: $("#btTp").value,
        maxBars: Number($("#btMaxBars").value),
      };
      const d = await api("/api/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      state.bt = d;
      renderBacktest(d);
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  });
}

function renderUniverseBacktest(d) {
  const box = $("#btResult");
  box.className = "";
  const f = d.full;
  const cards = [
    stat("صفقات", f.trades, `على ${d.symbols} سهم`, ""),
    stat("نسبة الكسب", `${f.winRate}%`, "كل الصفقات", f.winRate >= 50 ? "green" : "red"),
    stat("متوسط R", f.avgR, `إجمالي ${f.totalR}R`, f.avgR >= 0 ? "green" : "red"),
    stat("عامل الربح", f.profitFactor ?? "∞", "بالمقياس R", (f.profitFactor ?? 99) >= 1 ? "green" : "red"),
    stat("أقصى تراجع", `${f.maxDrawdownR}R`, "من قمة الأرباح", "gold"),
    stat("متوسط عائد السهم", `${f.avgSymbolReturnPct}%`, `${f.positiveSymbols}/${d.symbols} سهم موجب`, f.avgSymbolReturnPct >= 0 ? "green" : "red"),
    ...(d.real
      ? [
          stat("عائد سنوي", `${d.real.annualizedPct}%`, `على مدى ${d.real.years} سنة`, d.real.annualizedPct >= 0 ? "green" : "red"),
          stat("فايدة زايدة عن الأذون", `${d.real.excessVsTbillPct ?? "—"}%`, `الأذون ${d.real.tbillRatePct}%`, (d.real.excessVsTbillPct ?? 0) >= 0 ? "green" : "red"),
          stat("عائد حقيقي", `${d.real.realAnnualPct ?? "—"}%`, `بعد تضخم ${d.real.inflationPct}%`, (d.real.realAnnualPct ?? 0) >= 0 ? "green" : "red"),
        ]
      : []),
  ].join("");
  const row = (label, x) => `<tr>
      <td>${label}</td><td>${x.trades}</td><td>${x.winRate}%</td><td>${x.avgR}</td>
      <td>${x.profitFactor ?? "∞"}</td><td>${x.totalR}</td>
    </tr>`;
  box.innerHTML = `
    <div class="card-head" style="margin-top:6px">
      <h2>باك تست كل السوق</h2>
      <span class="muted small">${d.symbols} سهم · كل سهم برأس مال منفصل ${fmtInt(d.params.capital)} ج.م · مخاطرة ${(d.params.riskPerTradePct * 100).toFixed(1)}% · هدف ${d.params.tpMode}</span>
    </div>
    <div class="bt-metrics">${cards}</div>
    <div class="card">
      <div class="card-head"><h2>منحنى الأرباح (R تراكمي)</h2><span class="muted small">مرتب زمنيًا بكل الصفقات</span></div>
      <canvas id="btEquity" class="chart equity"></canvas>
    </div>
    ${d.monteCarlo ? `<div class="card"><div class="card-head"><h2>Monte Carlo</h2><span class="muted small">${d.monteCarlo.iterations} إعادة عشوائية · توزيع النتيجة</span></div><div class="metrics-grid">${mcCells(d.monteCarlo)}</div></div>` : ""}
    <div class="card">
      <div class="card-head"><h2>تدريب / تحقق خارج العينة</h2><span class="muted small">تقسيم عند ${d.splitDate}</span></div>
      <div class="table-wrap">
        <table class="oos-table">
          <thead><tr><th>المرحلة</th><th>صفقات</th><th>نسبة الكسب</th><th>متوسط R</th><th>عامل الربح</th><th>إجمالي R</th></tr></thead>
          <tbody>${row("الكل", d.full)}${row("تدريب (70%)", d.train)}${row("تحقق (30%)", d.test)}</tbody>
        </table>
      </div>
    </div>
    <div class="card table-wrap">
      <div class="card-head" style="padding:14px 16px 0"><h2>ترتيب الأسهم</h2><span class="muted small">حسب إجمالي R</span></div>
      <table>
        <thead><tr><th>السهم</th><th>صفقات</th><th>نسبة الكسب</th><th>متوسط R</th><th>إجمالي R</th><th>صافي ج.م</th><th>أقصى تراجع</th></tr></thead>
        <tbody>
          ${d.perSymbol
            .map(
              (s) => `<tr>
                <td class="sym-cell">${esc(s.symbol)}<small>${esc(s.name)}</small></td>
                <td class="num">${s.trades}</td><td class="num">${s.winRate}%</td>
                <td class="num ${s.avgR >= 0 ? "up" : "down"}">${s.avgR}</td>
                <td class="num ${s.totalR >= 0 ? "up" : "down"}">${s.totalR}</td>
                <td class="num ${s.netPnlEGP >= 0 ? "up" : "down"}">${fmtInt(s.netPnlEGP)}</td>
                <td class="num">${s.maxDrawdownPct}%</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
  drawLine($("#btEquity"), d.rCurve.map((p) => p.r), f.totalR >= 0 ? "#22c55e" : "#ef4444");
}

const mcCells = (mc) =>
  [
    ["احتمال الربح", `${mc.probProfit}%`],
    ["أسوأ 5%", `${mc.p5TotalR}R`],
    ["الوسيط", `${mc.p50TotalR}R`],
    ["أفضل 95%", `${mc.p95TotalR}R`],
    ["تراجع وسيط", `${mc.medianMaxDD}R`],
    ["تراجع 95%", `${mc.worstDD95}R`],
  ]
    .map(([k, v]) => `<div class="metric"><span>${k}</span><b>${v}</b></div>`)
    .join("");

function renderResearch(d) {
  const rows = (d.rows || [])
    .map(
      (r) => `<tr>
        <td class="num">${r.config.minScore}</td>
        <td>${r.config.tpMode === "tp2" ? "هدف 2" : "هدف 1"}</td>
        <td class="num">${r.config.maxBars}</td>
        <td class="num">${r.trades}</td>
        <td class="num">${r.avgR}</td>
        <td class="num">${r.totalR}</td>
        <td class="num ${r.oosAvgR >= 0 ? "up" : "down"}">${r.oosAvgR}</td>
        <td class="num">${r.oosTrades}</td>
        <td class="num">${r.pValue}</td>
        <td class="num">${r.pAdjusted}</td>
        <td>${r.significant ? `<span class="badge buy">مقبول</span>` : `<span class="badge avoid">مشبوه</span>`}</td>
      </tr>`
    )
    .join("");
  $("#researchResult").innerHTML = `
    <div class="chips" style="margin-top:12px">
      <span class="chip">اختبارات <strong>${d.tests}</strong></span>
      <span class="chip">حد الدلالة بعد التصحيح <strong>${d.bonferroniThreshold}</strong></span>
      <span class="chip">أحسن إعداد <strong>${d.best ? `${d.best.config.minScore} / ${d.best.config.tpMode} / ${d.best.config.maxBars}` : "—"}</strong></span>
      <span class="chip">أسهم <strong>${d.symbols ?? "—"}</strong></span>
    </div>
    <div class="table-wrap" style="margin-top:10px">
      <table>
        <thead><tr><th>حد التقييم</th><th>الهدف</th><th>أقصى مدة</th><th>صفقات</th><th>متوسط R</th><th>إجمالي R</th><th>OOS R</th><th>OOS صفقات</th><th>p</th><th>p معدل</th><th>الحكم</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p class="small muted">${esc(d.note || "")}</p>`;
}

function renderBacktest(d) {
  if (d.scope === "universe") return renderUniverseBacktest(d);
  if (d.scope === "portfolio") d = { ...d, symbol: "المحفظة", name: "كل السوق برأس مال واحد", candles: null };
  const box = $("#btResult");
  box.className = "";
  const m = d.full;
  const rec = d.real || {};
  const cards = [
    stat("صفقات", m.trades, `متوسط ${m.avgBars} شمعة`, ""),
    stat("نسبة الكسب", `${m.winRate}%`, `${m.trades - Math.round((m.trades * m.winRate) / 100)} خاسرة`, m.winRate >= 50 ? "green" : "red"),
    stat("متوسط R", m.avgR, `إجمالي ${m.totalR}R`, m.avgR >= 0 ? "green" : "red"),
    stat("عامل الربح", m.profitFactor ?? "∞", "أكبر من 1 = موجب", (m.profitFactor ?? 99) >= 1 ? "green" : "red"),
    stat("صافي الربح", `${fmtInt(m.netPnlEGP)} ج.م`, `${m.returnPct}% على رأس المال`, m.netPnlEGP >= 0 ? "green" : "red"),
    stat("أقصى تراجع", `${m.maxDrawdownPct}%`, "من قمة رأس المال", m.maxDrawdownPct > 20 ? "red" : "gold"),
    stat("عائد سنوي", `${rec.annualizedPct ?? "—"}%`, `على مدى ${rec.years ?? "—"} سنة`, (rec.annualizedPct ?? 0) >= 0 ? "green" : "red"),
    stat("فايدة زايدة عن الأذون", `${rec.excessVsTbillPct ?? "—"}%`, `الأذون ${rec.tbillRatePct ?? "—"}% · ${rec.verdict ?? ""}`, (rec.excessVsTbillPct ?? 0) >= 0 ? "green" : "red"),
    stat("عائد حقيقي", `${rec.realAnnualPct ?? "—"}%`, `بعد تضخم ${rec.inflationPct ?? "—"}%`, (rec.realAnnualPct ?? 0) >= 0 ? "green" : "red"),
  ].join("");

  const row = (label, x) => `<tr>
      <td>${label}</td><td>${x.trades}</td><td>${x.winRate}%</td><td>${x.avgR}</td>
      <td>${x.profitFactor ?? "∞"}</td><td class="${x.netPnlEGP >= 0 ? "up-text" : "down-text"}">${fmtInt(x.netPnlEGP)}</td>
      <td>${x.maxDrawdownPct}%</td>
    </tr>`;

  box.innerHTML = `
    <div class="card-head" style="margin-top:6px">
      <h2>نتيجة ${esc(d.symbol)} — ${esc(d.name)}</h2>
      <span class="muted small">${d.candles ? `${d.candles} شمعة يومية · ` : ""}رأس مال ${fmtInt(d.params.capital)} ج.م · مخاطرة ${(d.params.riskPerTradePct * 100).toFixed(1)}% · هدف ${d.params.tpMode}${d.params.maxPositions ? ` · أقصى ${d.params.maxPositions} صفقات` : ""}</span>
    </div>
    <div class="bt-metrics">${cards}</div>
    <div class="card">
      <div class="card-head"><h2>منحنى رأس المال</h2><span class="muted small">المحرك (ملون) · الأذون (أصفر متقطع)</span></div>
      <canvas id="btEquity" class="chart equity"></canvas>
    </div>
    ${d.monteCarlo ? `<div class="card"><div class="card-head"><h2>Monte Carlo</h2><span class="muted small">${d.monteCarlo.iterations} إعادة عشوائية لنفس الصفقات</span></div><div class="metrics-grid">${mcCells(d.monteCarlo)}</div></div>` : ""}
    <div class="card">
      <div class="card-head"><h2>تدريب / تحقق خارج العينة</h2><span class="muted small">تقسيم عند ${d.splitDate}</span></div>
      <div class="table-wrap">
        <table class="oos-table">
          <thead><tr><th>المرحلة</th><th>صفقات</th><th>نسبة الكسب</th><th>متوسط R</th><th>عامل الربح</th><th>صافي ج.م</th><th>أقصى تراجع</th></tr></thead>
          <tbody>
            ${row("الكل", d.full)}
            ${row("تدريب (70%)", d.train)}
            ${row("تحقق (30%)", d.test)}
          </tbody>
        </table>
      </div>
    </div>
    <div class="card table-wrap">
      <div class="card-head" style="padding:14px 16px 0"><h2>آخر الصفقات</h2><span class="muted small">${d.trades.length} محفوظة</span></div>
      <table>
        <thead><tr>${d.scope === "portfolio" ? "<th>السهم</th>" : ""}<th>دخول</th><th>خروج</th><th>سعر الدخول</th><th>سعر الخروج</th><th>الكمية</th><th>R</th><th>ربح ج.م</th><th>السبب</th><th>التقييم</th></tr></thead>
        <tbody>
          ${[...d.trades]
            .reverse()
            .slice(0, 15)
            .map(
              (t) => `<tr>
                ${d.scope === "portfolio" ? `<td class="sym-cell">${esc(t.symbol)}</td>` : ""}
                <td>${t.entryDate}</td><td>${t.exitDate}</td>
                <td class="num">${fmt(t.entry)}</td><td class="num">${fmt(t.exit)}</td>
                <td class="num">${t.qty}</td>
                <td class="num ${t.rMultiple >= 0 ? "up" : "down"}">${fmt(t.rMultiple)}</td>
                <td class="num ${t.pnl >= 0 ? "up" : "down"}">${fmtInt(t.pnl)}</td>
                <td class="muted">${t.reason === "stop" ? "وقف" : t.reason === "tp" ? "هدف" : t.reason === "time" ? "مدة" : "نهاية"}</td>
                <td>${t.score} ${t.grade}</td>
              </tr>`
            )
            .join("") || `<tr><td colspan="10" class="empty-cell">مفيش صفقات في الفترة دي.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
  drawLine(
    $("#btEquity"),
    d.equityCurve.map((p) => p.equity),
    m.netPnlEGP >= 0 ? "#22c55e" : "#ef4444",
    d.benchmarkCurve?.length ? { values: d.benchmarkCurve.map((p) => p.equity), color: "#eab308" } : null
  );
}

/* ═══════════════ السجل والمحفظة الورقية ═══════════════ */
async function loadJournal() {
  const tbody = $("#journalTable tbody");
  tbody.innerHTML = `<tr><td colspan="11" class="empty-cell"><span class="loading"></span>جاري تقييم القرارات السابقة على الشموع الحقيقية…</td></tr>`;
  try {
    const d = await api("/api/journal");
    state.journal = d;
    renderJournal(d);
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="11" class="empty-cell">تعذر تحميل السجل: ${esc(e.message)}</td></tr>`;
    toast(e.message);
  }
}

function renderJournal(d) {
  const s = d.stats;
  $("#journalMeta").textContent = `مخاطرة 1% لكل قرار · العائد الورقي تقديري · آخر تحديث ${new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}`;
  $("#journalStats").innerHTML = [
    stat("قرارات مسجلة", s.total, `${s.closed} مغلقة · ${s.open} مفتوحة`, ""),
    stat("نسبة نجاح", `${s.hitRate}%`, `${s.wins} ربح · ${s.losses} خسارة`, s.hitRate >= 50 ? "green" : "red"),
    stat("إجمالي R", s.totalR, `متوسط ${s.avgR}R`, s.totalR >= 0 ? "green" : "red"),
    stat("عائد ورقي", `${s.paperReturnPct}%`, "1% مخاطرة لكل قرار", s.paperReturnPct >= 0 ? "green" : "red"),
    stat("مفتوحة", s.open, "لسه شغالة", "gold"),
    stat("بدون تقييم", s.pending, "مستنية شموع", "blue"),
  ].join("");

  drawLine($("#journalChart"), (d.curve || []).map((p) => p.r), (d.curve?.at(-1)?.r ?? 0) >= 0 ? "#22c55e" : "#ef4444");

  $("#journalGrades").innerHTML =
    (d.byGrade || [])
      .map(
        (g) => `<div class="sector-row">
          <span>درجة ${g.grade} <span class="muted small">(${g.n} قرار · ${g.closed} مغلق)</span></span>
          <b class="num ${g.r >= 0 ? "up-text" : "down-text"}">${g.r > 0 ? "+" : ""}${g.r}R</b>
          <div class="bar"><i class="${g.r >= 0 ? "" : "red"}" style="width:${Math.max(3, Math.min(100, Math.abs(g.r) * 6))}%"></i></div>
        </div>`
      )
      .join("") || `<p class="muted">مفيش بيانات.</p>`;

  const status = (o) =>
    o?.status === "tp"
      ? `<span class="badge buy">هدف</span>`
      : o?.status === "stop"
        ? `<span class="badge avoid">وقف</span>`
        : o?.status === "open"
          ? `<span class="badge watch">مفتوحة</span>`
          : `<span class="badge">${o?.status === "pending" ? "مستنية" : "بدون بيانات"}</span>`;

  $("#journalTable tbody").innerHTML =
    (d.entries || [])
      .slice(0, 100)
      .map(
        (e) => `<tr data-symbol="${esc(e.symbol)}">
          <td>${e.planDate}</td>
          <td class="sym-cell">${esc(e.symbol)}<small>${esc(e.name)}</small></td>
          <td><span class="badge ${decisionClass(e.decision)}">${e.decision === "BUY" ? "شراء" : "مراقبة"}</span></td>
          <td><span class="score-pill score-${(e.grade || "d").toLowerCase()}">${e.score} ${e.grade}</span></td>
          <td class="num">${fmt(e.entry)}</td>
          <td class="num">${fmt(e.stop)}</td>
          <td class="num">${fmt(e.tp1)}</td>
          <td>${status(e.outcome)}</td>
          <td class="num ${(e.outcome?.r ?? 0) >= 0 ? "up" : "down"}">${e.outcome?.r === null || e.outcome?.r === undefined ? "—" : fmt(e.outcome.r)}</td>
          <td class="num">${e.outcome?.maxR === null || e.outcome?.maxR === undefined ? "—" : fmt(e.outcome.maxR)}</td>
          <td class="num">${e.outcome?.days ?? "—"}</td>
        </tr>`
      )
      .join("") ||
    `<tr><td colspan="11" class="empty-cell">مفيش قرارات مسجلة لسه — أول خطة بتتولد بتسجل قراراتها تلقائيًا.</td></tr>`;
}

/* ═══════════════ مشاركة الموقع ═══════════════ */
function bindShare() {
  const url = location.origin + "/";
  const text = "EGXON — محرك تحليل البورصة المصرية";
  const enc = encodeURIComponent;
  $$("[data-share]").forEach((a) => {
    const net = a.dataset.share;
    a.href =
      net === "wa" ? `https://wa.me/?text=${enc(text + " " + url)}`
        : net === "fb" ? `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`
          : net === "tg" ? `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`
            : net === "x" ? `https://twitter.com/intent/tweet?url=${enc(url)}&text=${enc(text)}`
              : "#";
  });
  $("#copyLink")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast("اتنسخ الرابط ✅");
    } catch {
      toast(url);
    }
  });
}

/* ═══════════════ الإعلانات (تتفعل لما يتضبط ADSENSE_CLIENT) ═══════════════ */
function setupAds() {
  const client = state.config?.ads?.adsenseClient;
  if (!client) return;
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
  script.crossOrigin = "anonymous";
  document.head.appendChild(script);
  for (const id of ["adTop", "adBottom"]) {
    const slot = document.getElementById(id);
    if (!slot) continue;
    slot.hidden = false;
    slot.classList.add("visible");
    slot.innerHTML = `<ins class="adsbygoogle" style="display:block" data-ad-client="${esc(client)}" data-ad-format="auto" data-full-width-responsive="true"></ins>`;
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      // الإعلانات مش حرجة للتطبيق
    }
  }
}

/* ═══════════════ الإقلاع ═══════════════ */
function populateSelects() {
  const options = state.universe
    .map((u) => `<option value="${esc(u.symbol)}">${esc(u.symbol)} — ${esc(u.name)}</option>`)
    .join("");
  $("#anSymbol").innerHTML = options;
  $("#btSymbol").innerHTML = options;
}

async function init() {
  renderClock();
  setInterval(renderClock, 30000);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  bindTabs();
  bindScan();
  bindAnalyze();
  bindBacktest();
  bindShare();
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-symbol]");
    if (el) openSymbol(el.dataset.symbol);
  });
  $$("#heatToggle button").forEach((b) =>
    b.addEventListener("click", () => {
      state.heatMode = b.dataset.mode;
      $$("#heatToggle button").forEach((x) => x.classList.toggle("active", x === b));
      renderHeatmap();
    })
  );
  $("#journalRefresh").addEventListener("click", loadJournal);
  $("#planRefresh").addEventListener("click", () => loadPlan(true));

  try {
    const [cfg, uni] = await Promise.all([api("/api/config"), api("/api/universe")]);
    state.config = cfg;
    state.universe = uni.universe;
    populateSelects();
    setupAds();
  } catch (e) {
    toast(`تعذر تحميل إعدادات السوق: ${e.message}`);
  }
  await loadOverview();
}

init();
