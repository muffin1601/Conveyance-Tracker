/**
 * Add two administrator-requested Bheem round trips for 16 December 2026:
 * Sainik Farm (18 km each way) and Utsav Bhasin Farm (8 km each way).
 * Run without --apply to preview. Re-running after a successful apply is safe.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";
import { haversineMeters } from "../src/lib/gps";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-16";
const KEY = "admin-bheem-20261216-";
const UTSAV = "Utsav Bhasin Farm";

async function main() {
  const employees = await prisma.employee.findMany({ where: { name: { equals: "Bheem", mode: "insensitive" }, status: "ACTIVE", deletedAt: null } });
  if (employees.length !== 1) throw new Error("Expected exactly one active Bheem.");
  const employee = employees[0];
  if (employee.vehicleType !== "BIKE" || !employee.defaultOriginSiteId) throw new Error("Bheem's vehicle or starting point changed.");
  const origin = await prisma.site.findUniqueOrThrow({ where: { id: employee.defaultOriginSiteId } });
  const sainik = await prisma.site.findFirstOrThrow({ where: { name: "Sainik Farm", status: "ACTIVE", deletedAt: null } });
  const settings = await getSettings();

  const saved = await prisma.journey.count({ where: { clientVisitId: { startsWith: KEY } } });
  if (saved === 4) { console.log("All four legs already exist; no changes made."); return; }
  if (saved) throw new Error("Only some of the legs exist; review before continuing.");
  if (await prisma.claim.findUnique({ where: { employeeId_periodMonth: { employeeId: employee.id, periodMonth: "2026-12" } } })) {
    throw new Error("December claim exists; review its totals before adding trips.");
  }

  const base = { siteId: origin.id as string | null, name: origin.name, address: origin.address as string | null, lat: origin.latitude as number | null, lng: origin.longitude as number | null };
  const farm = { siteId: sainik.id, name: sainik.name, address: sainik.address, lat: sainik.latitude, lng: sainik.longitude };
  const utsav: typeof base = { siteId: null, name: UTSAV, address: null, lat: null, lng: null };
  const legs = [
    { from: base, to: farm, km: 18, reason: "Administrator requested: Sainik Farm 18 km each way, up and down." },
    { from: farm, to: base, km: 18, reason: "Administrator requested: Sainik Farm 18 km each way, up and down." },
    { from: base, to: utsav, km: 8, reason: "Administrator requested: Utsav Bhasin farm 8 km each way, up and down." },
    { from: utsav, to: base, km: 8, reason: "Administrator requested: Utsav Bhasin farm 8 km each way, up and down." },
  ].map((leg) => ({ ...leg, amount: computeLegAmount(leg.km, "BIKE", settings.rates) }));
  console.table(legs.map((l) => ({ date: WORK_DATE, from: l.from.name, to: l.to.name, km: l.km, amount: l.amount })));
  if (!APPLY) { console.log("Dry run; use --apply to save."); return; }

  await prisma.$transaction(async (tx) => {
    const last = await tx.journey.findFirst({ where: { employeeId: employee.id, workDate: WORK_DATE }, orderBy: { sequence: "desc" } });
    if (last && last.toSiteId !== origin.id) throw new Error(`Last trip ends at ${last.toName}, not the showroom.`);
    const custom = await tx.userCustomLocation.create({ data: { employeeId: employee.id, locationName: UTSAV, source: "MANUAL" } });
    for (const [i, { from, to, km, reason, amount }] of legs.entries()) {
      const data = {
        employeeId: employee.id, workDate: WORK_DATE, sequence: (last?.sequence ?? -1) + 1 + i,
        fromSiteId: from.siteId, toSiteId: to.siteId,
        fromCustomLocationId: from === utsav ? custom.id : null, toCustomLocationId: to === utsav ? custom.id : null,
        fromName: from.name, toName: to.name, fromAddress: from.address, toAddress: to.address,
        fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng,
        locationType: to === utsav ? "CUSTOM" : "MASTER",
        distanceKm: km, roadKm: null,
        haversineKm: from.lat != null && from.lng != null && to.lat != null && to.lng != null
          ? Math.round(haversineMeters({ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng }) / 10) / 100 : 0,
        source: "MANUAL", manualDistance: true, manualReason: reason,
        vehicleType: "BIKE", amount, loginAt: last?.loginAt ?? null, clientVisitId: `${KEY}${i}`,
      };
      const row = await tx.journey.create({ data });
      await tx.auditLog.create({ data: { action: "CREATE", entity: "Journey", entityId: row.id, meta: JSON.stringify({ source: "admin-journey-script", ...data }) } });
    }
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 20000 });

  const day = await prisma.journey.findMany({ where: { employeeId: employee.id, workDate: WORK_DATE }, orderBy: { sequence: "asc" } });
  console.log("Saved. Full day now:");
  console.table(day.map((r) => ({ seq: r.sequence, from: r.fromName, to: r.toName, km: r.distanceKm, amount: r.amount, source: r.source })));
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
