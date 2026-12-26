/** Add Bheem's 21 December 2026 New Friends Colony West round trip. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const WORK_DATE = "2026-12-21";
const KEY = "admin-bheem-20261221-new-friends-colony-";
const LOCATION = "22, New Friends Colony West";
const REASON = "Administrator requested: 17 km each way, up and down.";
const APPLY = process.argv.includes("--apply");

async function main() {
  const employees = await prisma.employee.findMany({ where: { name: { equals: "Bheem", mode: "insensitive" }, status: "ACTIVE", deletedAt: null } });
  if (employees.length !== 1) throw new Error("Expected exactly one active Bheem.");
  const employee = employees[0];
  if (employee.vehicleType !== "BIKE" || !employee.defaultOriginSiteId) throw new Error("Bheem's vehicle or starting point changed.");
  const origin = await prisma.site.findUniqueOrThrow({ where: { id: employee.defaultOriginSiteId } });
  const settings = await getSettings();
  const existing = await prisma.journey.findMany({ where: { employeeId: employee.id, workDate: WORK_DATE }, orderBy: { sequence: "asc" } });
  const tagged = existing.filter((row) => row.clientVisitId?.startsWith(KEY));
  if (tagged.length === 2 && tagged.every((row) => row.distanceKm === 17 && [row.fromName, row.toName].includes(LOCATION))) {
    console.log("Both requested legs already exist; no changes made."); return;
  }
  if (existing.length) throw new Error("Bheem already has entries for 21 December; review before adding this trip.");
  if (await prisma.claim.findUnique({ where: { employeeId_periodMonth: { employeeId: employee.id, periodMonth: "2026-12" } } })) {
    throw new Error("December claim exists; review its totals before adding trips.");
  }
  const legs = [
    { fromName: origin.name, fromAddress: origin.address, toName: LOCATION, toAddress: LOCATION },
    { fromName: LOCATION, fromAddress: LOCATION, toName: origin.name, toAddress: origin.address },
  ].map((leg) => ({ ...leg, km: 17, amount: computeLegAmount(17, "BIKE", settings.rates) }));
  console.table(legs.map((leg) => ({ date: WORK_DATE, employee: employee.name, from: leg.fromName, to: leg.toName, km: leg.km, amount: leg.amount })));
  if (!APPLY) { console.log("Dry run; use --apply to save."); return; }

  await prisma.$transaction(async (tx) => {
    const current = await tx.journey.findMany({ where: { employeeId: employee.id, workDate: WORK_DATE } });
    if (current.length) throw new Error("Day changed before save; refusing to add duplicate trips.");
    const custom = await tx.userCustomLocation.create({ data: { employeeId: employee.id, locationName: LOCATION, source: "MANUAL" } });
    for (const [i, leg] of legs.entries()) {
      const data = {
        employeeId: employee.id, workDate: WORK_DATE, sequence: i,
        fromSiteId: i === 0 ? origin.id : null, toSiteId: i === 0 ? null : origin.id,
        fromCustomLocationId: i === 0 ? null : custom.id, toCustomLocationId: i === 0 ? custom.id : null,
        fromName: leg.fromName, toName: leg.toName, fromAddress: leg.fromAddress, toAddress: leg.toAddress,
        fromLat: i === 0 ? origin.latitude : null, fromLng: i === 0 ? origin.longitude : null,
        toLat: i === 0 ? null : origin.latitude, toLng: i === 0 ? null : origin.longitude,
        locationType: i === 0 ? "CUSTOM" : "MASTER", distanceKm: leg.km, roadKm: null, haversineKm: 0,
        source: "MANUAL", manualDistance: true, manualReason: REASON, vehicleType: "BIKE", amount: leg.amount,
        clientVisitId: `${KEY}${i}`,
      };
      const row = await tx.journey.create({ data });
      await tx.auditLog.create({ data: { action: "CREATE", entity: "Journey", entityId: row.id, meta: JSON.stringify({ ...data }) } });
    }
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 20000 });
  console.log("Saved and verified two 17 km legs (34 km total).");
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
