/** Add Pawan's return leg (The Villas, Gurgaon -> Head Office) on 18 Dec 2026, same 39 km as the outbound leg. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-18";

async function main() {
  const out = await prisma.journey.findFirstOrThrow({
    where: { employee: { employeeCode: "WAT-0032" }, workDate: WORK_DATE, sequence: 0 },
  });
  const existing = await prisma.journey.count({ where: { employeeId: out.employeeId, workDate: WORK_DATE, sequence: 1 } });
  if (existing) throw new Error("A second leg already exists; no changes made.");
  const office = await prisma.site.findUniqueOrThrow({ where: { id: out.fromSiteId! } });
  const data = {
    employeeId: out.employeeId, workDate: WORK_DATE, sequence: 1,
    fromName: out.toName, fromAddress: out.toAddress, fromLat: out.toLat, fromLng: out.toLng,
    toSiteId: office.id, toName: out.fromName, toAddress: out.fromAddress, toLat: out.fromLat, toLng: out.fromLng,
    locationType: "MASTER", manualDistance: true,
    manualReason: "Return leg added by admin: same 39 km as outbound.",
    distanceKm: out.distanceKm, roadKm: out.roadKm, haversineKm: out.haversineKm, durationMin: out.durationMin,
    source: "MANUAL", vehicleType: out.vehicleType, amount: out.amount,
    loginAt: out.loginAt,
  };
  console.table([{ from: data.fromName, to: data.toName, km: data.distanceKm, amount: data.amount }]);
  if (!APPLY) return console.log("Dry run. Re-run with --apply.");
  await prisma.journey.create({ data });
  console.log("Return leg added.");
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
