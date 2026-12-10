/** Correct only Sultan's 5 December Sohna entry to the administrator's 48 km. */
import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const JOURNEY_ID = "cmxa388l40003le07zdgb7q2n";
const REASON = "Distance corrected to 48 km as requested by administrator on 5 December 2026.";

async function target(db: PrismaClient | Prisma.TransactionClient) {
  const journey = await db.journey.findUnique({
    where: { id: JOURNEY_ID },
    include: {
      employee: { select: { name: true, employeeCode: true } },
      distanceCorrection: { select: { id: true } },
      claimItem: { select: { claimId: true } },
    },
  });
  if (!journey || journey.employee.name !== "Sultan" || journey.employee.employeeCode !== "WAT-0026" ||
      journey.workDate !== "2026-12-05" || journey.toName !== "Sohna, Haryana" ||
      journey.vehicleType !== "BIKE" || journey.sequence !== 0 || journey.locationType !== "GPS") {
    throw new Error("The expected Sultan Sohna entry is missing or has changed.");
  }
  if (journey.distanceCorrection || journey.claimItem) {
    throw new Error("The entry has a correction or claim; review before changing it.");
  }
  const done = journey.distanceKm === 48 && journey.manualDistance && journey.source === "MANUAL" &&
    journey.manualReason === REASON && journey.submittedDistanceKm === null &&
    journey.verifiedDistanceKm === null && journey.verifiedDiscrepancyKm === null &&
    journey.verifiedRouteMatch === null;
  if (!done && (journey.distanceKm !== 35 || journey.amount !== 140 ||
      journey.submittedDistanceKm !== 29.58 || journey.verifiedDistanceKm !== 35 ||
      journey.source !== "VERIFIED_ROUTE")) {
    throw new Error("The entry's distance or route history changed; no update made.");
  }
  return { journey, done };
}

async function main() {
  const { journey, done } = await target(prisma);
  const amount = computeLegAmount(48, "BIKE", (await getSettings()).rates);
  console.log(JSON.stringify({ id: JOURNEY_ID, employee: journey.employee.name,
    workDate: journey.workDate, destination: journey.toName,
    previousKm: journey.distanceKm, correctedKm: 48,
    previousAmount: journey.amount, correctedAmount: amount,
    action: done ? "already corrected" : APPLY ? "update" : "dry run" }));
  if (!APPLY || done) return;

  await prisma.$transaction(async (tx) => {
    const current = await target(tx);
    if (current.done) return;
    const updated = await tx.journey.updateMany({
      where: { id: JOURNEY_ID, distanceKm: 35, amount: 140, source: "VERIFIED_ROUTE",
        submittedDistanceKm: 29.58, verifiedDistanceKm: 35 },
      data: { distanceKm: 48, amount, source: "MANUAL", manualDistance: true, manualReason: REASON,
        roadKm: null, durationMin: null, submittedDistanceKm: null, verifiedDistanceKm: null,
        verifiedDiscrepancyKm: null, verifiedRouteMatch: null,
        distanceUpdated: true, distanceUpdatedAt: new Date() },
    });
    if (updated.count !== 1) throw new Error("The entry changed concurrently; no correction saved.");
    await tx.auditLog.create({ data: {
      action: "UPDATE", entity: "Journey", entityId: JOURNEY_ID,
      meta: JSON.stringify({ source: "admin-distance-correction-script", reason: REASON,
        employeeId: current.journey.employeeId, workDate: current.journey.workDate,
        previousDistanceKm: current.journey.distanceKm, correctedDistanceKm: 48,
        previousAmount: current.journey.amount, correctedAmount: amount,
        originalSubmittedDistanceKm: current.journey.submittedDistanceKm,
        originalVerifiedDistanceKm: current.journey.verifiedDistanceKm,
        originalRoadKm: current.journey.roadKm, originalDurationMin: current.journey.durationMin,
        originalVerifiedDiscrepancyKm: current.journey.verifiedDiscrepancyKm,
        originalVerifiedRouteMatch: current.journey.verifiedRouteMatch }),
    } });
  }, { maxWait: 10_000, timeout: 20_000 });

  const saved = await target(prisma);
  if (!saved.done || saved.journey.amount !== amount) throw new Error("Saved correction verification failed.");
  console.log(`Verified saved entry: 48 km, amount ${amount}.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
