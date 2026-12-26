/** Add Manohar's 19 December 2026 Head Office <-> Stonex Peeragarhi bike round trip, 34 km each way. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";
import { haversineMeters } from "../src/lib/gps";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-19";
const KM = 34;
const KEY = "admin-manohar-20261219-peeragarhi-";
const REASON = "Administrator requested: Head Office to Peeragarhi, 34 km each way, up and down.";

function one<T>(rows: T[], label: string): T {
  if (rows.length !== 1) throw new Error(`Expected exactly one ${label}; found ${rows.length}.`);
  return rows[0];
}

async function main() {
  const employee = one(await prisma.employee.findMany({
    where: { name: { equals: "Manohar", mode: "insensitive" }, status: "ACTIVE", deletedAt: null },
  }), "active Manohar");
  const office = one(await prisma.site.findMany({ where: { isOffice: true, status: "ACTIVE", deletedAt: null } }), "Head Office");
  const site = one(await prisma.site.findMany({
    where: { name: { equals: "STONEX PEERAGARHI", mode: "insensitive" }, status: "ACTIVE", deletedAt: null },
  }), "Stonex Peeragarhi site");
  const existing = await prisma.journey.findMany({ where: { employeeId: employee.id, workDate: WORK_DATE } });
  if (existing.length === 2 && existing.every((row) => row.clientVisitId?.startsWith(KEY))) {
    console.log("Both requested legs already exist; no changes made.");
    return;
  }
  if (existing.length) throw new Error("Manohar already has entries for 19 December; review before adding this trip.");
  if (await prisma.claim.findUnique({ where: { employeeId_periodMonth: { employeeId: employee.id, periodMonth: "2026-12" } } })) {
    throw new Error("December claim exists; review its totals before adding trips.");
  }

  const amount = computeLegAmount(KM, "BIKE", (await getSettings()).rates);
  const haversineKm = Math.round(haversineMeters(
    { lat: office.latitude, lng: office.longitude }, { lat: site.latitude, lng: site.longitude },
  ) / 10) / 100;
  const legs = [{ from: office, to: site }, { from: site, to: office }].map(({ from, to }, sequence) => ({
    employeeId: employee.id, workDate: WORK_DATE, sequence,
    fromSiteId: from.id, toSiteId: to.id, fromName: from.name, toName: to.name,
    fromAddress: from.address, toAddress: to.address,
    fromLat: from.latitude, fromLng: from.longitude, toLat: to.latitude, toLng: to.longitude,
    locationType: "MASTER", distanceKm: KM, roadKm: null, haversineKm, durationMin: null,
    source: "MANUAL", manualDistance: true, manualReason: REASON, vehicleType: "BIKE", amount,
    clientVisitId: `${KEY}${sequence}`,
  }));
  console.table(legs.map((leg) => ({ date: WORK_DATE, employee: employee.name, from: leg.fromName, to: leg.toName, km: leg.distanceKm, amount: leg.amount })));
  if (!APPLY) return console.log("Dry run; use --apply to save.");

  await prisma.$transaction(async (tx) => {
    if (await tx.journey.count({ where: { employeeId: employee.id, workDate: WORK_DATE } })) {
      throw new Error("Day changed before save; no entries were added.");
    }
    for (const data of legs) {
      const row = await tx.journey.create({ data });
      await tx.auditLog.create({ data: { action: "CREATE", entity: "Journey", entityId: row.id, meta: JSON.stringify(data) } });
    }
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 20000 });
  const saved = await prisma.journey.findMany({ where: { employeeId: employee.id, workDate: WORK_DATE }, orderBy: { sequence: "asc" } });
  console.log("Saved:");
  console.table(saved.map((row) => ({ seq: row.sequence, from: row.fromName, to: row.toName, km: row.distanceKm, amount: row.amount, vehicle: row.vehicleType })));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
