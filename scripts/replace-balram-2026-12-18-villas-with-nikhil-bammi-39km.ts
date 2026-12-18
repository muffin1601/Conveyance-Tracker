/** Replace Balram's 18 Dec 2026 Okhla Phase-II -> "The Villas, Gurgaon" GPS leg with
 *  Okhla Phase-II -> NIKHIL BAMMI at 39 km, and add NIKHIL BAMMI -> Head Office at 39 km. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";
import { haversineMeters } from "../src/lib/gps";
import type { VehicleType } from "../src/lib/enums";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-18";
const KM = 39;
const REASON = "Administrator confirmed the Nikhil Bammi trip at 39 km each way (78 km round trip); replaces the GPS 'The Villas, Gurgaon' leg.";
const hav = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) =>
  Math.round(haversineMeters({ lat: a.latitude, lng: a.longitude }, { lat: b.latitude, lng: b.longitude }) / 10) / 100;

async function main() {
  const emps = await prisma.employee.findMany({ where: { name: { equals: "Balram", mode: "insensitive" } }, select: { id: true, name: true, vehicleType: true } });
  if (emps.length !== 1) throw new Error(`Expected one Balram; found ${emps.length}.`);
  const employee = emps[0];
  const office = await prisma.site.findFirstOrThrow({ where: { isOffice: true, status: "ACTIVE" } });
  const sites = await prisma.site.findMany({ where: { name: { equals: "NIKHIL BAMMI", mode: "insensitive" }, status: "ACTIVE" } });
  if (sites.length !== 1) throw new Error(`Expected one NIKHIL BAMMI site; found ${sites.length}.`);
  const site = sites[0];

  const day = await prisma.journey.findMany({
    where: { employeeId: employee.id, workDate: WORK_DATE }, orderBy: { sequence: "asc" },
    include: { claimItem: { select: { id: true } }, distanceCorrection: { select: { id: true } } },
  });
  const done = day.filter((l) => l.toSiteId === site.id || l.fromSiteId === site.id);
  if (done.length === 2 && done.every((l) => l.distanceKm === KM)) { console.log("Already applied; no changes made."); return; }
  if (done.length) throw new Error("Partial Nikhil Bammi entries exist; refusing.");

  const villas = day.filter((l) => l.toName === "The Villas, Gurgaon");
  if (villas.length !== 1) throw new Error(`Expected one 'The Villas, Gurgaon' leg; found ${villas.length}.`);
  const leg = villas[0];
  if (day.at(-1)!.id !== leg.id) throw new Error("The Villas leg is not the last leg of the day; refusing.");
  if (leg.claimItem) throw new Error("Leg is on a claim; refusing.");
  if (leg.distanceCorrection) throw new Error("Leg has a distance correction; refusing.");
  if (leg.arrivalVisitId) throw new Error("Leg is linked to a site visit; refusing.");
  if (leg.fromLat == null || leg.fromLng == null) throw new Error("Leg has no origin coordinates.");

  const amount = computeLegAmount(KM, employee.vehicleType as VehicleType, (await getSettings()).rates);
  const from = { latitude: leg.fromLat, longitude: leg.fromLng };
  const s = { latitude: site.latitude, longitude: site.longitude };
  const o = { latitude: office.latitude, longitude: office.longitude };
  console.table([
    { change: "replace", route: `${leg.fromName} -> ${leg.toName}`, km: leg.distanceKm, amount: leg.amount },
    { change: "  with", route: `${leg.fromName} -> ${site.name}`, km: KM, amount },
    { change: "add", route: `${site.name} -> ${office.name}`, km: KM, amount },
  ]);
  if (!APPLY) { console.log("Dry run only. Re-run with --apply."); return; }

  await prisma.$transaction(async (tx) => {
    const updated = await tx.journey.update({ where: { id: leg.id }, data: {
      toSiteId: site.id, toName: site.name, toAddress: site.address, toLat: site.latitude, toLng: site.longitude,
      locationType: "MASTER", distanceKm: KM, roadKm: null, haversineKm: hav(from, s), durationMin: null,
      source: "MANUAL", manualDistance: true, manualReason: REASON, amount,
    } });
    const ret = await tx.journey.create({ data: {
      employeeId: employee.id, workDate: WORK_DATE, fromSiteId: site.id, toSiteId: office.id,
      fromName: site.name, toName: office.name, fromAddress: site.address, toAddress: office.address,
      fromLat: site.latitude, fromLng: site.longitude, toLat: office.latitude, toLng: office.longitude,
      locationType: "MASTER", sequence: leg.sequence + 1, loginAt: leg.loginAt,
      distanceKm: KM, roadKm: null, haversineKm: hav(s, o), durationMin: null,
      source: "MANUAL", manualDistance: true, manualReason: REASON, vehicleType: employee.vehicleType, amount,
    } });
    await tx.auditLog.create({ data: { action: "UPDATE", entity: "Journey", entityId: updated.id,
      meta: JSON.stringify({ source: "admin-correction-script", employeeId: employee.id, workDate: WORK_DATE,
        previousRoute: `${leg.fromName} -> ${leg.toName}`, previousDistanceKm: leg.distanceKm, previousAmount: leg.amount,
        newRoute: `${leg.fromName} -> ${site.name}`, newDistanceKm: KM, newAmount: amount, addedReturnJourneyId: ret.id, reason: REASON }) } });
  });
  console.log(`Replaced the Villas leg and added the return leg (${KM} km each) for ${employee.name}.`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
