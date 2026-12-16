/** Correct Bheem's 16 December 2026 legs: 18 km and 8 km are per direction, not round-trip totals. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const KEY = "admin-bheem-20261216-";
const FIX = [
  { old: 9, km: 18, reason: "Administrator requested: Sainik Farm 18 km each way, up and down." },
  { old: 9, km: 18, reason: "Administrator requested: Sainik Farm 18 km each way, up and down." },
  { old: 4, km: 8, reason: "Administrator requested: Utsav Bhasin farm 8 km each way, up and down." },
  { old: 4, km: 8, reason: "Administrator requested: Utsav Bhasin farm 8 km each way, up and down." },
];

async function main() {
  const { rates } = await getSettings();
  await prisma.$transaction(async (tx) => {
    for (const [i, { old, km, reason }] of FIX.entries()) {
      const row = await tx.journey.findUniqueOrThrow({ where: { clientVisitId: `${KEY}${i}` }, include: { claimItem: true } });
      if (row.distanceKm === km) continue;
      if (row.distanceKm !== old || row.claimItem) throw new Error(`Leg ${i} changed or was claimed; nothing updated.`);
      const data = { distanceKm: km, amount: computeLegAmount(km, "BIKE", rates), manualReason: reason };
      await tx.journey.update({ where: { id: row.id }, data });
      await tx.auditLog.create({ data: { action: "UPDATE", entity: "Journey", entityId: row.id, meta: JSON.stringify({ source: "admin-journey-script", before: { distanceKm: row.distanceKm, amount: row.amount, manualReason: row.manualReason }, after: data }) } });
    }
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 20000 });
  const employeeId = (await prisma.journey.findUniqueOrThrow({ where: { clientVisitId: `${KEY}0` } })).employeeId;
  const day = await prisma.journey.findMany({ where: { employeeId, workDate: "2026-12-16" }, orderBy: { sequence: "asc" } });
  console.table(day.map((r) => ({ seq: r.sequence, from: r.fromName, to: r.toName, km: r.distanceKm, amount: r.amount })));
  console.log("Total", day.reduce((n, r) => n + r.distanceKm, 0), "km, INR", day.reduce((n, r) => n + r.amount, 0));
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
