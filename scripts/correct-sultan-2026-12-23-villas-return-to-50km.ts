import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const JOURNEY_ID = "cmy038cj40002jp07fmcr5qt2";
const NEW_DISTANCE_KM = 50;
const REASON = "Distance corrected to 50 km as requested by administrator on 23 December 2026.";

async function findTarget(db: PrismaClient | Prisma.TransactionClient) {
  const journey = await db.journey.findUnique({
    where: { id: JOURNEY_ID },
    include: {
      employee: { select: { name: true, employeeCode: true } },
      distanceCorrection: { select: { id: true, status: true } },
      claimItem: { select: { claimId: true } },
    },
  });
  if (!journey || journey.employee.name !== "Sultan" || journey.employee.employeeCode !== "WAT-0026" ||
      journey.workDate !== "2026-12-23" || journey.fromName !== "The Villas, Gurgaon" || journey.toName !== "Watcon International — Head Office" ||
      journey.vehicleType !== "BIKE") {
    throw new Error("The expected Sultan journey is missing or has changed.");
  }
  if (journey.claimItem) throw new Error(`Journey is attached to claim ${journey.claimItem.claimId}; refusing to alter it.`);
  if (journey.distanceCorrection) throw new Error(`Journey has a ${journey.distanceCorrection.status} correction; review before changing it.`);
  const alreadyCorrected = journey.distanceKm === NEW_DISTANCE_KM && journey.manualReason === REASON;
  if (!alreadyCorrected && (journey.distanceKm !== 37.37 || journey.amount !== 149.48)) {
    throw new Error(`Journey no longer has screenshot values (found ${journey.distanceKm} km / ${journey.amount}); no update made.`);
  }
  return { journey, alreadyCorrected };
}

async function main() {
  const { journey, alreadyCorrected } = await findTarget(prisma);
  const amount = computeLegAmount(NEW_DISTANCE_KM, "BIKE", (await getSettings()).rates);
  console.table([{
    employee: `${journey.employee.name} (${journey.employee.employeeCode})`,
    date: journey.workDate, route: `${journey.fromName} -> ${journey.toName}`,
    previousKm: journey.distanceKm, correctedKm: NEW_DISTANCE_KM,
    previousAmount: journey.amount, correctedAmount: amount,
    action: alreadyCorrected ? "already corrected" : "update",
  }]);
  if (alreadyCorrected) return;

  await prisma.$transaction(async (tx) => {
    const current = await findTarget(tx);
    if (current.alreadyCorrected) return;
    await tx.journey.update({ where: { id: JOURNEY_ID }, data: {
      distanceKm: NEW_DISTANCE_KM, amount,
      source: "MANUAL", manualDistance: true, manualReason: REASON,
      roadKm: null, durationMin: null,
      submittedDistanceKm: null, verifiedDistanceKm: null,
      verifiedDiscrepancyKm: null, verifiedRouteMatch: null,
      distanceUpdated: true, distanceUpdatedAt: new Date(),
    } });
    await tx.auditLog.create({ data: {
      action: "UPDATE", entity: "Journey", entityId: JOURNEY_ID,
      meta: JSON.stringify({ source: "admin-distance-correction-script",
        employeeId: current.journey.employeeId, workDate: current.journey.workDate,
        route: `${current.journey.fromName} -> ${current.journey.toName}`,
        previousDistanceKm: current.journey.distanceKm, correctedDistanceKm: NEW_DISTANCE_KM,
        previousAmount: current.journey.amount, correctedAmount: amount, reason: REASON }),
    } });
  }, { isolationLevel: "Serializable" });

  const verified = await findTarget(prisma);
  if (!verified.alreadyCorrected || verified.journey.amount !== amount) throw new Error("Saved correction verification failed.");
  console.log("Verified Sultan's 23 December The Villas -> Head Office return entry at 50 km.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
