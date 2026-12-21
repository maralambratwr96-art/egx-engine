// قواعد ومواعيد البورصة المصرية (EGX) — كل حاجة قابلة للتعديل من مكان واحد
export const EGX = {
  indexYahoo: null, // مؤشر EGX30 على Yahoo غير موثوق — بنبني مؤشر متساوي الأوزان من الأسهم نفسها
  indexName: "EGX (متساوي الأوزان)",
  timezone: "Africa/Cairo",
  // الجلسة الرئيسية: من الأحد للخميس
  session: { open: "10:00", close: "14:30" },
  tradingDays: [0, 1, 2, 3, 4], // الأحد..الخميس (getDay: 0=الأحد)
  // رسوم تقديرية قابلة للتعديل حسب البروكر
  fees: {
    commissionPct: 0.0015, // عمولة البروكر لكل جهة
    taxPct: 0.0005, // مصاريف/ضرائب تقديرية لكل جهة
    minCommissionEGP: 5,
  },
  priceLimitPct: 0.1, // حد الحركة اليومي التقريبي (معظم الأسهم ±10%)
  minLot: 1, // أقل كمية: سهم واحد
  settlementNote: "التسوية والتحاصيل النهائية حسب البروكر والهيئة العامة للرقابة المالية",
  // إعدادات المحفظة الافتراضية للتخطيط
  portfolio: { capitalEGP: 100000, riskPerTradePct: 0.01 },
};

const cairoParts = (date = new Date()) => {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: EGX.timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday];
  return { wd, hh: Number(parts.hour), mm: Number(parts.minute), y: parts.year, m: parts.month, d: parts.day };
};

const minutes = (hh, mm) => hh * 60 + mm;

export function sessionState(now = new Date()) {
  const p = cairoParts(now);
  const tradingDay = EGX.tradingDays.includes(p.wd);
  const t = minutes(p.hh, p.mm);
  const open = minutes(10, 0);
  const close = minutes(14, 30);
  let status = "closed";
  let label = "السوق مقفول";
  if (!tradingDay) {
    status = "holiday";
    label = p.wd === 5 || p.wd === 6 ? "إجازة (الجمعة/السبت)" : "إجازة";
  } else if (t >= open && t <= close) {
    status = "open";
    label = "السوق مفتوح الآن";
  } else if (t < open && t >= open - 30) {
    status = "pre";
    label = "ما قبل الافتتاح";
  } else if (t < open) {
    status = "before";
    label = "قبل موعد افتتاح السوق";
  } else {
    status = "after";
    label = "السوق قفل — خطة اليوم اللي بعده";
  }
  return {
    status,
    label,
    isTradingDay: tradingDay,
    cairoTime: `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`,
    date: `${p.y}-${p.m}-${p.d}`,
    session: EGX.session,
  };
}

export function roundTripFees(positionValueEGP) {
  const { commissionPct, taxPct, minCommissionEGP } = EGX.fees;
  const perSide = Math.max(positionValueEGP * (commissionPct + taxPct), minCommissionEGP);
  return Math.round(perSide * 2 * 100) / 100;
}

export function fmtEGP(n, digits = 2) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Number(n).toLocaleString("ar-EG", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + " ج.م";
}

// أول يوم تداول بعد تاريخ معين (بيتخطى الجمعة والسبت)
export function nextTradingDay(from = new Date()) {
  const d = typeof from === "string" ? new Date(`${from}T12:00:00Z`) : new Date(from.getTime());
  if (typeof from !== "string") d.setUTCHours(12, 0, 0, 0);
  for (let i = 0; i < 14; i++) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (EGX.tradingDays.includes(d.getUTCDay())) return d.toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}
