/** Correct the 09:50 AM South, Delhi entry shown by the administrator. */
import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const ID = "cmwn1l7pf0003l30813jbccva";
const REASON = "Administrator requested 28 km for the 19 November 2026 09:50 AM South, Delhi entry.";

async function target(db: PrismaClient | Prisma.TransactionClient) {
  const row = await db.journey.findUniqueOrThrow({ where: { id: ID }, include: {
    employee: { select: { name: true } }, claimItem: true, distanceCorrection: true,
  } });
  if (row.employee.name !== "T. Mohapatra" || row.workDate !== "2026-11-19" ||
      row.toName !== "South, Delhi" || row.vehicleType !== "BIKE" ||
      row.createdAt.toISOString() !== "2026-11-19T04:20:36.291Z" ||
      row.claimItem || row.distanceCorrection) throw new Error("Target entry changed; stopping.");
  const done = row.distanceKm === 28 && row.manualReason === REASON;
  if (!done && (row.distanceKm !== 21.85 || row.amount !== 87.4)) {
    throw new Error("Original distance or amount changed; stopping.");
  }
  return { row, done };
}

async function main() {
  const { row, done } = await target(prisma);
  const amount = computeLegAmount(28, "BIKE", (await getSettings()).rates);
  console.log(JSON.stringify({ id: ID, employee: row.employee.name, loginAt: row.loginAt,
    previousKm: row.distanceKm, correctedKm: 28, previousAmount: row.amount, amount, done }));
  if (done || !process.argv.includes("--apply")) return;
  await prisma.$transaction(async (tx) => {
    const current = await target(tx);
    if (current.done) return;
    await tx.journey.update({ where: { id: ID }, data: {
      distanceKm: 28, amount, source: "MANUAL", manualDistance: true, manualReason: REASON,
      roadKm: null, durationMin: null, submittedDistanceKm: null, verifiedDistanceKm: null,
      verifiedDiscrepancyKm: null, verifiedRouteMatch: null,
      distanceUpdated: true, distanceUpdatedAt: new Date(),
    } });
    await tx.auditLog.create({ data: { action: "UPDATE", entity: "Journey", entityId: ID,
      meta: JSON.stringify({ source: "admin-distance-correction-script", reason: REASON,
        previousDistanceKm: current.row.distanceKm, correctedDistanceKm: 28,
        previousAmount: current.row.amount, correctedAmount: amount,
        originalRoadKm: current.row.roadKm, originalSubmittedDistanceKm: current.row.submittedDistanceKm,
        originalVerifiedDistanceKm: current.row.verifiedDistanceKm,
        originalVerifiedRouteMatch: current.row.verifiedRouteMatch }),
    } });
  });
  const verified = await target(prisma);
  if (!verified.done || verified.row.amount !== amount) throw new Error("Verification failed.");
  console.log("Verified saved distance: 28 km; reimbursement: " + verified.row.amount);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
