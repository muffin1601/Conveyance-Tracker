/** Add Vikas's Anupam Garden -> Kirti Nagar -> Anupam Garden trip, 23 km each way by car. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";
import { haversineMeters } from "../src/lib/gps";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-18";
const DISTANCE_KM = 23;
const DESTINATION = { name: "Kirti Nagar, Delhi", address: "Kirti Nagar, New Delhi, Delhi", latitude: 28.6552207, longitude: 77.1436618 };

async function main() {
  const employees = await prisma.employee.findMany({
    where: { name: { equals: "Vikas", mode: "insensitive" }, vehicleType: "CAR" },
    select: { id: true, name: true },
  });
  if (employees.length !== 1) throw new Error(`Expected one Vikas with a car; found ${employees.length}.`);
  const employee = employees[0];
  const rows = await prisma.journey.findMany({
    where: { employeeId: employee.id, workDate: WORK_DATE },
    orderBy: { sequence: "asc" },
    select: {
      id: true, sequence: true, fromSiteId: true, toSiteId: true,
      fromCustomLocationId: true, toCustomLocationId: true,
      fromName: true, toName: true, fromAddress: true, toAddress: true,
      fromLat: true, fromLng: true, toLat: true, toLng: true,
      distanceKm: true, loginAt: true,
    },
  });
  const previous = rows.at(-1);
  if (!previous || !/anupam garden/i.test(previous.toName ?? "")) {
    throw new Error(`Expected Vikas's last 18 Dec entry to end at Anupam Garden; found ${previous?.toName ?? "no entry"}.`);
  }
  const origin = {
    name: previous.toName!, address: previous.toAddress,
    latitude: previous.toLat, longitude: previous.toLng,
    siteId: previous.toSiteId, customLocationId: previous.toCustomLocationId,
  };
  if ((origin.latitude == null || origin.longitude == null) && origin.siteId) {
    const site = await prisma.site.findUniqueOrThrow({ where: { id: origin.siteId }, select: { address: true, latitude: true, longitude: true } });
    origin.address ??= site.address;
    origin.latitude = site.latitude;
    origin.longitude = site.longitude;
  }
  if (origin.latitude == null || origin.longitude == null) throw new Error("Anupam Garden coordinates are missing from the existing entry.");

  const outbound = rows.filter((leg) => /anupam garden/i.test(leg.fromName ?? "") && /kirti nagar/i.test(leg.toName ?? ""));
  const inbound = rows.filter((leg) => /kirti nagar/i.test(leg.fromName ?? "") && /anupam garden/i.test(leg.toName ?? ""));
  if (outbound.length === 1 && inbound.length === 1 &&
      Math.abs(outbound[0].distanceKm - DISTANCE_KM) < 0.001 &&
      Math.abs(inbound[0].distanceKm - DISTANCE_KM) < 0.001) {
    console.log("The 23 km each-way Anupam Garden / Kirti Nagar round trip already exists; no changes made.");
    return;
  }
  if (outbound.length || inbound.length) throw new Error(`One or both route legs already exist with different details:\n${JSON.stringify(rows, null, 2)}`);

  const amount = computeLegAmount(DISTANCE_KM, "CAR", (await getSettings()).rates);
  const sequence = previous.sequence + 1;
  const legs = [
    { from: origin, to: { ...DESTINATION, siteId: null, customLocationId: null }, sequence },
    { from: { ...DESTINATION, siteId: null, customLocationId: null }, to: origin, sequence: sequence + 1 },
  ];
  console.table(legs.map((leg) => ({ date: WORK_DATE, employee: employee.name, route: `${leg.from.name} -> ${leg.to.name}`, distanceKm: DISTANCE_KM, vehicleType: "CAR", amount })));
  if (!APPLY) return console.log("Dry run only. Re-run with --apply to add both legs.");

  const entries = legs.map((leg) => ({
    employeeId: employee.id, workDate: WORK_DATE, sequence: leg.sequence,
    fromSiteId: leg.from.siteId, toSiteId: leg.to.siteId,
    fromCustomLocationId: leg.from.customLocationId, toCustomLocationId: leg.to.customLocationId,
    fromName: leg.from.name, toName: leg.to.name, fromAddress: leg.from.address, toAddress: leg.to.address,
    fromLat: leg.from.latitude, fromLng: leg.from.longitude, toLat: leg.to.latitude, toLng: leg.to.longitude,
    locationType: "GPS", manualDistance: true,
    manualReason: "Manual distance confirmed by admin: 23 km each way (46 km round trip), by car.",
    loginAt: previous.loginAt, distanceKm: DISTANCE_KM, roadKm: null,
    haversineKm: Math.round(haversineMeters(
      { lat: leg.from.latitude!, lng: leg.from.longitude! },
      { lat: leg.to.latitude!, lng: leg.to.longitude! },
    ) / 10) / 100,
    durationMin: null, source: "MANUAL", vehicleType: "CAR", amount,
  }));
  await prisma.$transaction(entries.map((data) => prisma.journey.create({ data })));
  console.log("Added both 23 km legs for Vikas by car, continuing from Anupam Garden.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
