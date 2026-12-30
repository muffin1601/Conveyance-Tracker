/** Add Lakhan Kumar's 29 December 2026 Head Office <-> Bhatti Kalan, Dera Mandi bike round trip, 24 km each way. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";
import { haversineMeters } from "../src/lib/gps";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-29";
const KM = 24;
const KEY = "admin-lakhan-20261229-bhatti-kalan-";
const LOCATION = "Bhatti Kalan, Dera Mandi";
const POINT = { lat: 28.4270142, lng: 77.1905625 }; // village centre (OpenStreetMap)
const LAST_ID = "cmy9jbzv50005jt08qovouirq"; // the entry these legs follow
const REASON = "Administrator requested: Head Office to Bhatti Kalan, Dera Mandi, 24 km each way, up and down.";

function one<T>(rows: T[], label: string): T {
  if (rows.length !== 1) throw new Error(`Expected exactly one ${label}; found ${rows.length}.`);
  return rows[0];
}

async function main() {
  const employee = one(await prisma.employee.findMany({
    where: { name: { equals: "Lakhan Kumar", mode: "insensitive" }, status: "ACTIVE", deletedAt: null },
  }), "active Lakhan Kumar");
  const office = one(await prisma.site.findMany({ where: { isOffice: true, status: "ACTIVE", deletedAt: null } }), "Head Office");
  const day = { where: { employeeId: employee.id, workDate: WORK_DATE }, orderBy: { sequence: "asc" as const } };
  const existing = await prisma.journey.findMany(day);
  if (existing.some((row) => row.clientVisitId?.startsWith(KEY))) {
    console.log("Requested legs already exist; no changes made.");
    return;
  }
  const last = existing.at(-1);
  if (last?.id !== LAST_ID) throw new Error("The day's last entry is not the expected one; review before adding.");
  if (await prisma.claim.findUnique({ where: { employeeId_periodMonth: { employeeId: employee.id, periodMonth: "2026-12" } } })) {
    throw new Error("December claim exists; review its totals before adding trips.");
  }

  const amount = computeLegAmount(KM, "BIKE", (await getSettings()).rates);
  const haversineKm = Math.round(haversineMeters({ lat: office.latitude, lng: office.longitude }, POINT) / 10) / 100;
  console.table([0, 1].map((i) => ({ seq: last.sequence + 1 + i, from: i ? LOCATION : office.name, to: i ? office.name : LOCATION, km: KM, amount })));
  if (!APPLY) return console.log("Dry run; use --apply to save.");

  await prisma.$transaction(async (tx) => {
    const now = await tx.journey.findMany(day);
    if (now.length !== existing.length || now.at(-1)?.id !== LAST_ID) throw new Error("Day changed before save; no entries were added.");
    const custom = await tx.userCustomLocation.create({ data: { employeeId: employee.id, locationName: LOCATION, source: "MANUAL" } });
    const ho = { siteId: office.id, customId: null, name: office.name, address: office.address, lat: office.latitude, lng: office.longitude };
    const village = { siteId: null, customId: custom.id, name: LOCATION, address: "Bhatti Kalan, Dera Mandi, South Delhi, Delhi, India", ...POINT };
    for (const [i, [from, to]] of [[ho, village], [village, ho]].entries()) {
      const data = {
        employeeId: employee.id, workDate: WORK_DATE, sequence: last.sequence + 1 + i,
        fromSiteId: from.siteId, toSiteId: to.siteId, fromCustomLocationId: from.customId, toCustomLocationId: to.customId,
        fromName: from.name, toName: to.name, fromAddress: from.address, toAddress: to.address,
        fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng,
        locationType: i === 0 ? "CUSTOM" : "MASTER", distanceKm: KM, roadKm: null, haversineKm, durationMin: null,
        source: "MANUAL", manualDistance: true, manualReason: REASON, vehicleType: "BIKE", amount,
        clientVisitId: `${KEY}${i}`,
      };
      const row = await tx.journey.create({ data });
      await tx.auditLog.create({ data: { action: "CREATE", entity: "Journey", entityId: row.id, meta: JSON.stringify(data) } });
    }
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 20000 });
  console.log("Saved. Day now reads:");
  console.table((await prisma.journey.findMany(day)).map((r) => ({ seq: r.sequence, from: r.fromName, to: r.toName, km: r.distanceKm, amount: r.amount, vehicle: r.vehicleType })));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
