/** Add Balram's Head Office -> Blissville -> Head Office trip at 58 km per leg. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";
import { haversineMeters } from "../src/lib/gps";
import type { VehicleType } from "../src/lib/enums";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const WORK_DATE = "2026-12-19";
const DISTANCE_KM = 58;

async function exactlyOne<T>(rows: T[], label: string): Promise<T> {
  if (rows.length !== 1) throw new Error(`Expected exactly one ${label}; found ${rows.length}.`);
  return rows[0];
}

type Endpoint = {
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  siteId: string | null;
  customLocationId: string | null;
};

async function main() {
  const employee = await exactlyOne(await prisma.employee.findMany({
    where: { name: { equals: "Balram", mode: "insensitive" } },
    select: { id: true, name: true, vehicleType: true },
  }), "employee named Balram");
  const destinationSite = await exactlyOne(await prisma.site.findMany({
      where: { name: { equals: "BLISVILLE - WHITELAND", mode: "insensitive" }, status: "ACTIVE" },
      select: { id: true, name: true, address: true, latitude: true, longitude: true },
    }), "active Blissville site");
  const existing = await prisma.journey.findMany({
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
  const lastLeg = existing.at(-1);
  if (!lastLeg) throw new Error("No existing trip found for Balram on this date; cannot determine the Vasant Kunj starting point.");
  const origin: Endpoint = {
    name: lastLeg.toName ?? "Vasant Kunj, Delhi",
    address: lastLeg.toAddress,
    latitude: lastLeg.toLat ?? 0,
    longitude: lastLeg.toLng ?? 0,
    siteId: lastLeg.toSiteId,
    customLocationId: lastLeg.toCustomLocationId,
  };
  if ((!origin.latitude || !origin.longitude) && origin.siteId) {
    const site = await prisma.site.findUniqueOrThrow({ where: { id: origin.siteId }, select: { address: true, latitude: true, longitude: true } });
    origin.address ??= site.address;
    origin.latitude = site.latitude;
    origin.longitude = site.longitude;
  }
  if (!origin.latitude || !origin.longitude) throw new Error("The last trip does not have coordinates for Vasant Kunj; cannot add accurate route endpoints.");
  const destination: Endpoint = {
    name: destinationSite.name, address: destinationSite.address,
    latitude: destinationSite.latitude, longitude: destinationSite.longitude,
    siteId: destinationSite.id, customLocationId: null,
  };
  const outbound = existing.filter((leg) => leg.fromName === origin.name && leg.toSiteId === destination.siteId);
  const inbound = existing.filter((leg) => leg.fromSiteId === destination.siteId && leg.toName === origin.name);
  if (outbound.length === 1 && inbound.length === 1 &&
      Math.abs(outbound[0].distanceKm - DISTANCE_KM) < 0.001 &&
      Math.abs(inbound[0].distanceKm - DISTANCE_KM) < 0.001 &&
      inbound[0].sequence === outbound[0].sequence + 1) {
    console.log(`The ${WORK_DATE} 58 km-per-leg round trip already exists; no changes made.`);
    return;
  }
  if (outbound.length || inbound.length) {
    throw new Error(`One or both requested legs already exist with different details; refusing to duplicate them:\n${JSON.stringify(existing, null, 2)}`);
  }
  const firstSequence = lastLeg.sequence + 1;
  const vehicleType = employee.vehicleType as VehicleType;
  const settings = await getSettings();
  const amount = computeLegAmount(DISTANCE_KM, vehicleType, settings.rates);
  const legs = [
    { from: origin, to: destination, sequence: firstSequence },
    { from: destination, to: origin, sequence: firstSequence + 1 },
  ];
  console.table(legs.map((leg) => ({ date: WORK_DATE, employee: employee.name, route: `${leg.from.name} -> ${leg.to.name}`, distanceKm: DISTANCE_KM, amount, vehicleType, totalRoundTripKm: 2 * DISTANCE_KM })));
  if (!APPLY) return console.log("Dry run only. Re-run with --apply to add both legs.");

  const reason = "Manual distance confirmed by admin: 58 km each way (116 km round trip).";
  const entries = legs.map((leg) => ({
    employeeId: employee.id, workDate: WORK_DATE,
    fromSiteId: leg.from.siteId, toSiteId: leg.to.siteId,
    fromCustomLocationId: leg.from.customLocationId, toCustomLocationId: leg.to.customLocationId,
    fromName: leg.from.name, toName: leg.to.name, fromAddress: leg.from.address, toAddress: leg.to.address,
    fromLat: leg.from.latitude, fromLng: leg.from.longitude, toLat: leg.to.latitude, toLng: leg.to.longitude,
    locationType: "MASTER", sequence: leg.sequence, loginAt: lastLeg?.loginAt ?? null,
    distanceKm: DISTANCE_KM, roadKm: null,
    haversineKm: Math.round(haversineMeters(
      { lat: leg.from.latitude, lng: leg.from.longitude },
      { lat: leg.to.latitude, lng: leg.to.longitude },
    ) / 10) / 100,
    durationMin: null, source: "MANUAL", manualDistance: true, manualReason: reason,
    vehicleType: employee.vehicleType, amount,
  }));
  await prisma.$transaction(entries.map((data) => prisma.journey.create({ data })));
  console.log(`Added both ${WORK_DATE} 58 km legs for Balram (116 km total).`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
