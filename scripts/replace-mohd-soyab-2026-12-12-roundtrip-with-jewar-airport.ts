/** Replace Mohd Soyab's 12 Dec 2026 Head Office <-> Noida-expressway pin round trip
 *  (wrong pin) with Head Office <-> Noida International Airport, Jewar. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { calculateRoadDistance, isRoadDistance } from "../src/lib/routing";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";
import { haversineMeters } from "../src/lib/gps";
import type { VehicleType } from "../src/lib/enums";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-12";
const WRONG = { latitude: 28.5561095, longitude: 77.3250868 };
const DESTINATION = {
  name: "Noida International Airport, Jewar",
  address: "Kishorpur, Jewar, Gautam Buddha Nagar, Uttar Pradesh, 203135, India",
  latitude: 28.1735767,
  longitude: 77.5965087,
};
const at = (lat: number | null, lng: number | null, p: { latitude: number; longitude: number }) =>
  lat === p.latitude && lng === p.longitude;

async function main() {
  const employees = await prisma.employee.findMany({
    where: { name: { contains: "soyab", mode: "insensitive" } }, select: { id: true, name: true, vehicleType: true } });
  if (employees.length !== 1) throw new Error(`Expected one Soyab; found ${employees.length}.`);
  const employee = employees[0];
  const office = await prisma.site.findFirstOrThrow({ where: { isOffice: true, status: "ACTIVE" } });
  const day = await prisma.journey.findMany({
    where: { employeeId: employee.id, workDate: WORK_DATE }, orderBy: { sequence: "asc" },
    include: { claimItem: { select: { id: true } }, distanceCorrection: { select: { id: true } } },
  });

  const already = day.filter((l) => at(l.toLat, l.toLng, DESTINATION) || at(l.fromLat, l.fromLng, DESTINATION));
  const wrong = day.filter((l) => at(l.toLat, l.toLng, WRONG) || at(l.fromLat, l.fromLng, WRONG));
  if (already.length === 2 && wrong.length === 0) { console.log("Jewar round trip already in place; no changes made."); return; }
  if (already.length) throw new Error("Partial Jewar entries exist; refusing to continue.");

  const outbound = wrong.find((l) => l.fromSiteId === office.id && at(l.toLat, l.toLng, WRONG));
  const inbound = wrong.find((l) => l.toSiteId === office.id && at(l.fromLat, l.fromLng, WRONG));
  if (wrong.length !== 2 || !outbound || !inbound || inbound.sequence !== outbound.sequence + 1)
    throw new Error(`Expected the two wrong-pin legs; found ${wrong.length}.`);
  for (const l of wrong) {
    if (l.claimItem) throw new Error(`Leg ${l.id} is on a claim; refusing.`);
    if (l.distanceCorrection) throw new Error(`Leg ${l.id} has a distance correction; refusing.`);
    if (l.arrivalVisitId) throw new Error(`Leg ${l.id} is linked to a site visit; refusing.`);
  }

  const o = { latitude: office.latitude, longitude: office.longitude };
  const d = { latitude: DESTINATION.latitude, longitude: DESTINATION.longitude };
  const [outRoute, backRoute] = await Promise.all([
    calculateRoadDistance({ origin: o, destination: d }),
    calculateRoadDistance({ origin: d, destination: o }),
  ]);
  if (!isRoadDistance(outRoute.source) || !outRoute.routeAvailable || !isRoadDistance(backRoute.source) || !backRoute.routeAvailable)
    throw new Error("Road route unavailable; nothing changed.");

  const rates = (await getSettings()).rates;
  const vehicleType = employee.vehicleType as VehicleType;
  const legs = [
    { old: outbound, outbound: true, from: o, to: d, route: outRoute, fromName: office.name, toName: DESTINATION.name, fromAddress: office.address, toAddress: DESTINATION.address },
    { old: inbound, outbound: false, from: d, to: o, route: backRoute, fromName: DESTINATION.name, toName: office.name, fromAddress: DESTINATION.address, toAddress: office.address },
  ].map((l) => ({ ...l, amount: computeLegAmount(l.route.distanceKm, vehicleType, rates) }));

  console.table(legs.map((l) => ({ route: `${l.fromName} -> ${l.toName}`, oldKm: l.old.distanceKm, oldAmount: l.old.amount,
    newKm: l.route.distanceKm, newAmount: l.amount, source: l.route.source })));
  if (!APPLY) { console.log("Dry run only. Re-run with --apply."); return; }

  await prisma.$transaction(async (tx) => {
    await tx.journey.deleteMany({ where: { id: { in: wrong.map((l) => l.id) } } });
    for (const l of legs) {
      const created = await tx.journey.create({ data: {
        employeeId: employee.id, workDate: WORK_DATE,
        fromSiteId: l.outbound ? office.id : null, toSiteId: l.outbound ? null : office.id,
        fromName: l.fromName, toName: l.toName, fromAddress: l.fromAddress, toAddress: l.toAddress,
        fromLat: l.from.latitude, fromLng: l.from.longitude, toLat: l.to.latitude, toLng: l.to.longitude,
        locationType: "GPS", sequence: l.old.sequence, loginAt: l.old.loginAt, createdAt: l.old.createdAt,
        distanceKm: l.route.distanceKm, roadKm: l.route.distanceKm,
        haversineKm: Math.round(haversineMeters({ lat: l.from.latitude, lng: l.from.longitude }, { lat: l.to.latitude, lng: l.to.longitude }) / 10) / 100,
        durationMin: Math.round(l.route.durationSeconds / 60), source: l.route.source,
        vehicleType: employee.vehicleType, amount: l.amount,
      } });
      await tx.auditLog.create({ data: { action: "UPDATE", entity: "Journey", entityId: created.id,
        meta: JSON.stringify({ source: "admin-location-correction-script", employeeId: employee.id, workDate: WORK_DATE,
          replacedJourneyId: l.old.id, previousRoute: `${l.old.fromName} -> ${l.old.toName}`,
          previousDistanceKm: l.old.distanceKm, previousAmount: l.old.amount,
          newRoute: `${l.fromName} -> ${l.toName}`, newDistanceKm: l.route.distanceKm, newAmount: l.amount,
          reason: "Administrator supplied the correct location: Noida International Airport, Jewar." }) } });
    }
  });
  console.log("Replaced both legs with the Jewar airport round trip.");
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
