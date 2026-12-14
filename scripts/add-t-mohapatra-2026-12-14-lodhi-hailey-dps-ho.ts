/**
 * Add the administrator-requested T. Mohapatra trips for 14 December 2026,
 * continuing from the day's last logged location (South, Delhi):
 *   South, Delhi -> Lodhi Garden 13 km -> Hailey Road 8 km
 *   -> Dharmpal Singhla - DPS (Westend Greens) 20 km -> Head Office 25 km
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";
import { haversineMeters } from "../src/lib/gps";

const prisma = new PrismaClient();
const WORK_DATE = "2026-12-14";
const REASON = "Administrator requested 14 Dec 2026 trips: last location -> Lodhi Garden 13 km, -> Hailey Road 8 km, -> Westend Greens DPS 20 km, -> Head Office 25 km.";
const APPLY = process.argv.includes("--apply");
const HEAD_OFFICE = "Watcon International — Head Office";
const DPS = "DHARMPAL SINGHLA - DPS";

type Point = { siteId: string | null; name: string; address: string | null; lat: number; lng: number; type: string };

async function main() {
  const employees = await prisma.employee.findMany({ where: { name: { equals: "T. Mohapatra", mode: "insensitive" }, deletedAt: null } });
  if (employees.length !== 1) throw new Error(`Expected one active T. Mohapatra; found ${employees.length}.`);
  const employee = employees[0];
  if (employee.vehicleType !== "BIKE") throw new Error("T. Mohapatra's vehicle type changed.");

  const sites = await prisma.site.findMany({ where: { deletedAt: null, name: { in: [HEAD_OFFICE, DPS] } } });
  const ho = sites.find((s) => s.name === HEAD_OFFICE);
  const dps = sites.find((s) => s.name === DPS);
  if (!ho || !dps || sites.length !== 2) throw new Error("Expected unique Head Office and DPS sites.");

  const readDay = (db: Pick<PrismaClient, "journey">) =>
    db.journey.findMany({ where: { employeeId: employee.id, workDate: WORK_DATE }, orderBy: { sequence: "asc" } });
  const existing = await readDay(prisma);
  const already = existing.filter((r) => r.manualReason === REASON);
  if (already.length === 4) { console.log("All four requested entries already exist; no changes made."); return; }
  if (already.length) throw new Error("Some requested entries exist already; refusing partial duplicate.");
  const last = existing[existing.length - 1];
  if (!last || last.toName !== "South, Delhi" || last.toLat == null || last.toLng == null) {
    throw new Error(`Day's last location changed (now ${last?.toName ?? "none"}); review before adding.`);
  }
  if (await prisma.claim.findUnique({ where: { employeeId_periodMonth: { employeeId: employee.id, periodMonth: "2026-12" } } })) {
    throw new Error("December claim exists; review its totals before adding trips.");
  }

  const start: Point = { siteId: last.toSiteId, name: last.toName!, address: last.toAddress, lat: last.toLat, lng: last.toLng, type: last.locationType };
  const lodhi: Point = { siteId: null, name: "Lodhi Garden, New Delhi", address: "Lodhi Garden, Lodhi Road, New Delhi, Delhi 110003", lat: 28.5933, lng: 77.2197, type: "CUSTOM" };
  const hailey: Point = { siteId: null, name: "Hailey Road, New Delhi", address: "Hailey Road, Connaught Place, New Delhi, Delhi 110001", lat: 28.6253, lng: 77.2266, type: "CUSTOM" };
  const dpsPt: Point = { siteId: dps.id, name: dps.name, address: dps.address, lat: dps.latitude, lng: dps.longitude, type: "MASTER" };
  const hoPt: Point = { siteId: ho.id, name: ho.name, address: ho.address, lat: ho.latitude, lng: ho.longitude, type: "MASTER" };
  const legs: [Point, Point, number][] = [[start, lodhi, 13], [lodhi, hailey, 8], [hailey, dpsPt, 20], [dpsPt, hoPt, 25]];

  const rates = (await getSettings()).rates;
  const data = legs.map(([from, to, km], i) => ({
    employeeId: employee.id, workDate: WORK_DATE, sequence: last.sequence + 1 + i,
    fromSiteId: from.siteId, toSiteId: to.siteId, fromName: from.name, toName: to.name,
    fromAddress: from.address, toAddress: to.address,
    fromLat: from.lat, fromLng: from.lng, toLat: to.lat, toLng: to.lng,
    locationType: to.type, loginAt: last.loginAt,
    distanceKm: km, roadKm: null,
    haversineKm: Math.round(haversineMeters({ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng }) / 10) / 100,
    source: "MANUAL", manualDistance: true, manualReason: REASON, vehicleType: "BIKE",
    amount: computeLegAmount(km, "BIKE", rates),
  }));

  console.table(data.map((r) => ({ seq: r.sequence, from: r.fromName, to: r.toName, km: r.distanceKm, amount: r.amount })));
  if (!APPLY) { console.log("Dry run; use --apply to save."); return; }

  await prisma.$transaction(async (tx) => {
    const now = await readDay(tx);
    if (now.length !== existing.length) throw new Error("Day changed before save.");
    for (const entry of data) {
      const row = await tx.journey.create({ data: entry });
      await tx.auditLog.create({ data: { action: "CREATE", entity: "Journey", entityId: row.id, meta: JSON.stringify({ source: "admin-journey-script", ...entry }) } });
    }
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 20000 });

  const saved = (await readDay(prisma)).filter((r) => r.manualReason === REASON);
  if (saved.length !== 4 || saved.some((r, i) => r.distanceKm !== data[i].distanceKm || r.amount !== data[i].amount)) {
    throw new Error("Saved entries did not match the requested trips.");
  }
  console.log(`Verified 4 entries: ${saved.reduce((n, r) => n + r.distanceKm, 0)} km, INR ${saved.reduce((n, r) => n + r.amount, 0)} total.`);
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
