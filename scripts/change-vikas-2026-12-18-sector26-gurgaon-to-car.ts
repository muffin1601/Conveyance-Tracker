/** Change Vikas's 18 Dec 2026 "Sector 26, Gurgaon" leg (15.8 km, Bike) to Car and re-price it. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-18";

async function main() {
  const emps = await prisma.employee.findMany({ where: { name: { equals: "Vikas", mode: "insensitive" } }, select: { id: true, name: true } });
  const rows = await prisma.journey.findMany({
    where: { employeeId: { in: emps.map((e) => e.id) }, workDate: WORK_DATE, toName: "Sector 26, Gurgaon" },
    include: { claimItem: { select: { id: true } } },
  });
  if (rows.length !== 1) throw new Error(`Expected one Sector 26, Gurgaon leg; found ${rows.length}.`);
  const leg = rows[0];
  if (leg.vehicleType === "CAR") { console.log("Already Car; no changes made."); return; }
  if (Math.round(leg.distanceKm * 10) / 10 !== 15.8 || leg.vehicleType !== "BIKE") throw new Error(`Unexpected leg: ${leg.distanceKm} km ${leg.vehicleType}.`);
  if (leg.claimItem) throw new Error("Leg is on a claim; refusing.");
  const amount = computeLegAmount(leg.distanceKm, "CAR", (await getSettings()).rates);
  console.table([{ route: `${leg.fromName} -> ${leg.toName}`, km: leg.distanceKm, from: `${leg.vehicleType} ₹${leg.amount}`, to: `CAR ₹${amount}` }]);
  if (!APPLY) { console.log("Dry run only. Re-run with --apply."); return; }
  await prisma.$transaction([
    prisma.journey.update({ where: { id: leg.id }, data: { vehicleType: "CAR", amount } }),
    prisma.auditLog.create({ data: { action: "UPDATE", entity: "Journey", entityId: leg.id,
      meta: JSON.stringify({ source: "admin-correction-script", workDate: WORK_DATE, previousVehicleType: leg.vehicleType,
        previousAmount: leg.amount, newVehicleType: "CAR", newAmount: amount, reason: "Administrator changed mode of transport to Car." }) } }),
  ]);
  console.log("Changed to Car.");
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
