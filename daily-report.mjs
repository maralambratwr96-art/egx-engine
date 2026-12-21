// التقرير اليومي: مسح كامل للسوق + خطة اليوم اللي بعده محفوظة على القرص
// التشغيل: node daily-report.mjs
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { scanMarket } from "./lib/scanner.mjs";
import { buildPlan, planToMarkdown } from "./lib/plan.mjs";
import { logPlanDecisions } from "./lib/journal.mjs";

const scan = await scanMarket("1d", { force: true });
const plan = buildPlan(scan);
const dir = path.resolve(process.cwd(), "reports");
await mkdir(dir, { recursive: true });
await writeFile(path.join(dir, `plan-${plan.date}.json`), JSON.stringify(plan, null, 2), "utf8");
await writeFile(path.join(dir, `plan-${plan.date}.md`), planToMarkdown(plan), "utf8");
await writeFile(path.join(dir, "latest.json"), JSON.stringify(plan, null, 2), "utf8");
await logPlanDecisions(plan);

const counts = plan.counts;
console.log(`\nخطة EGX لجلسة ${plan.date}`);
console.log(`السوق: ${plan.market.label} · مؤشر السوق (متساوي الأوزان): ${plan.market.price} · نسبة الأسهم فوق متوسط 20: ${plan.market.breadthPct ?? "—"}%`);
console.log(`ممسوح: ${counts.total} سهم · شراء: ${counts.buy} · مراقبة: ${counts.watch} · تجنب: ${counts.avoid}`);
console.log(`\nأفضل ${Math.min(8, plan.buys.length)} فرص شراء:`);
for (const r of plan.buys.slice(0, 8)) {
  console.log(`  ${r.symbol.padEnd(6)} ${String(r.score).padStart(3)}${r.grade}  سعر ${r.price}  وقف ${r.stop}  هدف ${r.tp1}  R:R ${r.rr1}`);
}
if (!plan.buys.length) console.log("  مفيش فرصة شراء مطابقة للقواعد النهارده.");
console.log(`\nاتحفظت في: ${path.join(dir, `plan-${plan.date}.md`)}\n`);
