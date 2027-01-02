/** Add Manwar Singh Rawat's 28 December 2026 Head Office <-> Sanjay Gupta (Gurgaon) bike round trip, at the app's own road distance. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { computeDistance } from "../src/lib/geo";
import { getSettings } from "../src/lib/settings";
import { compareSubmittedToVerifiedRoute } from "../src/lib/verifiedRoutes";
import { applyVerifiedRouteDistance } from "../src/lib/verifiedRouteMath";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-28";
const KEY = "admin-manwar-20261228-sanjay-gupta-";

function one<T>(rows: T[], label: string): T {
  if (rows.length !== 1) throw new Error(`Expected exactly one ${label}; found ${rows.length}.`);
  return rows[0];
}

async function main() {
  const employee = one(await prisma.employee.findMany({
    where: { name: { equals: "Manwar singh Rawat", mode: "insensitive" }, status: "ACTIVE", deletedAt: null },
  }), "active Manwar singh Rawat");
  const office = one(await prisma.site.findMany({ where: { isOffice: true, status: "ACTIVE", deletedAt: null } }), "Head Office");
  const site = one(await prisma.site.findMany({
    where: { name: { equals: "SANJAY GUPTA", mode: "insensitive" }, status: "ACTIVE", deletedAt: null },
  }), "active Sanjay Gupta site");
  const day = { where: { employeeId: employee.id, workDate: WORK_DATE }, orderBy: { sequence: "asc" as const } };
  if ((await prisma.journey.count(day)) > 0) throw new Error("Entries already exist for this day; review before adding.");
  if (await prisma.claim.findUnique({ where: { employeeId_periodMonth: { employeeId: employee.id, periodMonth: "2026-12" } } })) {
    throw new Error("December claim exists; review its totals before adding trips.");
  }

  const { rates } = await getSettings();
  const entries = [];
  for (const [sequence, [from, to]] of [[office, site], [site, office]].entries()) {
    const route = await computeDistance(
      { lat: from.latitude, lng: from.longitude }, { lat: to.latitude, lng: to.longitude }, "BIKE");
    if (!route.routeAvailable) throw new Error("Road distance unavailable; no entries were added.");
    const verified = await compareSubmittedToVerifiedRoute(from.name, to.name, route.distanceKm);
    const applied = applyVerifiedRouteDistance(route.distanceKm, verified);
    entries.push({
      employeeId: employee.id, workDate: WORK_DATE, sequence,
      fromSiteId: from.id, toSiteId: to.id, fromName: from.name, toName: to.name,
      fromAddress: from.address, toAddress: to.address,
      fromLat: from.latitude, fromLng: from.longitude, toLat: to.latitude, toLng: to.longitude,
      locationType: "MASTER", distanceKm: applied.distanceKm, submittedDistanceKm: applied.submittedDistanceKm,
      verifiedDistanceKm: verified.verifiedDistanceKm,
      verifiedDiscrepancyKm: verified.isVerified ? verified.differenceKm : null,
      verifiedRouteMatch: verified.verifiedRouteMatch,
      roadKm: route.roadKm, haversineKm: route.haversineKm, durationMin: route.durationMin,
      source: applied.autoCorrected ? "VERIFIED_ROUTE" : route.source,
      vehicleType: "BIKE", amount: computeLegAmount(applied.distanceKm, "BIKE", rates),
      clientVisitId: `${KEY}${sequence}`,
    });
  }
  console.table(entries.map((e) => ({ seq: e.sequence, from: e.fromName, to: e.toName, km: e.distanceKm, source: e.source, amount: e.amount })));
  if (!APPLY) return console.log("Dry run; use --apply to save.");

  await prisma.$transaction(async (tx) => {
    if ((await tx.journey.count(day)) > 0) throw new Error("Day changed before save; no entries were added.");
    for (const data of entries) {
      const row = await tx.journey.create({ data });
      await tx.auditLog.create({ data: { action: "CREATE", entity: "Journey", entityId: row.id, meta: JSON.stringify({ ...data, note: "Administrator requested up and down entry" }) } });
    }
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 20000 });
  console.log("Saved. Day now reads:");
  console.table((await prisma.journey.findMany(day)).map((r) => ({ seq: r.sequence, from: r.fromName, to: r.toName, km: r.distanceKm, amount: r.amount, vehicle: r.vehicleType })));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
