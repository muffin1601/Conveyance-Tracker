/** Correct Sultan's 11 December South Delhi -> Head Office leg to 28 km. */
import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const JOURNEY_ID = "cmxix81aj0002lb08iwwangxp";
const WORK_DATE = "2026-12-11";
const OLD_DISTANCE_KM = 25;
const NEW_DISTANCE_KM = 28;
const REASON = "Distance corrected to 28 km as requested by administrator on 11 December 2026.";

async function target(db: PrismaClient | Prisma.TransactionClient) {
  const journey = await db.journey.findUnique({
    where: { id: JOURNEY_ID },
    include: {
      employee: { select: { name: true, employeeCode: true } },
      distanceCorrection: { select: { id: true } },
      claimItem: { select: { claimId: true } },
    },
  });
  if (!journey || journey.employee.name !== "Sultan" || journey.workDate !== WORK_DATE ||
      journey.fromName !== "South, Delhi" || journey.toName !== "Watcon International — Head Office" ||
      journey.vehicleType !== "BIKE" || journey.sequence !== 2) {
    throw new Error("The expected Sultan journey is missing or has changed.");
  }
  if (journey.distanceCorrection || journey.claimItem) {
    throw new Error("The journey has a correction or claim; review before changing it.");
  }
  const alreadyCorrected = journey.distanceKm === NEW_DISTANCE_KM && journey.manualReason === REASON;
  if (!alreadyCorrected && journey.distanceKm !== OLD_DISTANCE_KM) {
    throw new Error("The journey distance changed; no update made.");
  }
  return { journey, alreadyCorrected };
}

async function main() {
  const { journey, alreadyCorrected } = await target(prisma);
  const amount = computeLegAmount(NEW_DISTANCE_KM, "BIKE", (await getSettings()).rates);
  console.table([{
    employee: `${journey.employee.name} (${journey.employee.employeeCode})`,
    date: WORK_DATE, route: `${journey.fromName} -> ${journey.toName}`,
    previousKm: journey.distanceKm, correctedKm: NEW_DISTANCE_KM,
    previousAmount: journey.amount, correctedAmount: amount,
    action: alreadyCorrected ? "already corrected" : APPLY ? "update" : "dry run",
  }]);
  if (alreadyCorrected || !APPLY) return;

  await prisma.$transaction(async (tx) => {
    const current = await target(tx);
    if (current.alreadyCorrected) return;
    await tx.journey.update({
      where: { id: JOURNEY_ID },
      data: {
        distanceKm: NEW_DISTANCE_KM, amount,
        source: "MANUAL", manualDistance: true, manualReason: REASON,
        roadKm: null, durationMin: null,
        submittedDistanceKm: null, verifiedDistanceKm: null,
        verifiedDiscrepancyKm: null, verifiedRouteMatch: null,
        distanceUpdated: true, distanceUpdatedAt: new Date(),
      },
    });
    await tx.auditLog.create({ data: {
      action: "UPDATE", entity: "Journey", entityId: JOURNEY_ID,
      meta: JSON.stringify({ source: "admin-distance-correction-script",
        employeeId: current.journey.employeeId, workDate: WORK_DATE,
        previousDistanceKm: current.journey.distanceKm, correctedDistanceKm: NEW_DISTANCE_KM,
        previousAmount: current.journey.amount, correctedAmount: amount, reason: REASON }),
    } });
  });
  const verified = await target(prisma);
  if (!verified.alreadyCorrected || verified.journey.amount !== amount) throw new Error("Saved correction verification failed.");
  console.log("Updated Sultan's 11 December South Delhi -> Head Office leg to 28 km.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
