import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const WORK_DATE = "2026-12-12";
const REASON = "Administrator requested the 12 December 2026 trips (12:51 PM login) to be corrected: Watcon Showroom 23 km, South, Delhi 27 km.";
const TARGETS = [
  { toName: "Watcon Showroom", originalDistanceKm: 3.7, originalAmount: 15, correctedKm: 23 },
  { toName: "South, Delhi", originalDistanceKm: 3.6, originalAmount: 14, correctedKm: 27 },
] as const;

// The table shows distance to 1 dp and amount to the rupee; stored values are unrounded.
function matchesScreenshot(row: { distanceKm: number; amount: number }, target: (typeof TARGETS)[number]) {
  return Math.round(row.distanceKm * 10) / 10 === target.originalDistanceKm && Math.round(row.amount) === target.originalAmount;
}
function isCorrected(row: { distanceKm: number; manualReason: string | null }, target: (typeof TARGETS)[number]) {
  return row.distanceKm === target.correctedKm && row.manualReason === REASON;
}

async function findTargets(db: PrismaClient | Prisma.TransactionClient) {
  const employees = await db.employee.findMany({
    where: { name: { equals: "Bheem", mode: "insensitive" }, deletedAt: null },
    select: { id: true, name: true, employeeCode: true },
  });
  if (employees.length !== 1) throw new Error(`Expected one active Bheem; found ${employees.length}.`);
  const employee = employees[0];
  const results = [];

  for (const target of TARGETS) {
    const matches = await db.journey.findMany({
      where: {
        employeeId: employee.id,
        workDate: WORK_DATE,
        toName: { equals: target.toName, mode: "insensitive" },
        vehicleType: "BIKE",
        // 04 Dec 2026 12:51 PM IST login shown in the admin table.
        loginAt: { gte: new Date("2026-12-04T07:21:00.000Z"), lt: new Date("2026-12-04T07:22:00.000Z") },
      },
      include: {
        claimItem: { select: { claimId: true } },
        distanceCorrection: { select: { id: true, status: true } },
      },
    });
    const exactRows = matches.filter((row) => matchesScreenshot(row, target) || isCorrected(row, target));
    if (exactRows.length !== 1) {
      const candidates = matches.map((row) => `${row.id}: ${row.distanceKm} km / ₹${row.amount}`).join("; ");
      throw new Error(`Expected exactly one screenshot-matching ${target.toName} trip; found ${exactRows.length}. Candidates: ${candidates || "none"}.`);
    }
    const journey = exactRows[0];
    if (journey.claimItem) throw new Error(`${target.toName} is attached to claim ${journey.claimItem.claimId}; refusing to alter it.`);
    if (journey.distanceCorrection) throw new Error(`${target.toName} has a ${journey.distanceCorrection.status} correction; refusing a conflicting update.`);
    results.push({ target, journey, alreadyCorrected: isCorrected(journey, target) });
  }
  return { employee, results };
}

async function main() {
  const { employee, results } = await findTargets(prisma);
  const rates = (await getSettings()).rates;
  const amountFor = (km: number) => computeLegAmount(km, "BIKE", rates);
  console.table(results.map(({ target, journey, alreadyCorrected }) => ({
    employee: `${employee.name} (${employee.employeeCode})`, date: WORK_DATE,
    route: `${journey.fromName} -> ${target.toName}`,
    previousKm: journey.distanceKm, submittedKm: journey.submittedDistanceKm, correctedKm: target.correctedKm,
    previousAmount: journey.amount, correctedAmount: amountFor(target.correctedKm),
    action: alreadyCorrected ? "already corrected" : process.argv.includes("--apply") ? "update" : "dry run",
  })));
  if (results.every(({ alreadyCorrected }) => alreadyCorrected)) return;
  if (!process.argv.includes("--apply")) {
    console.log("Dry run only. Re-run with --apply to save both corrections.");
    return;
  }

  await prisma.$transaction(async (tx) => {
    const current = await findTargets(tx);
    for (const { target, journey, alreadyCorrected } of current.results) {
      if (alreadyCorrected) continue;
      const amount = amountFor(target.correctedKm);
      await tx.journey.update({ where: { id: journey.id }, data: {
        distanceKm: target.correctedKm,
        amount,
        source: "MANUAL",
        manualDistance: true,
        manualReason: REASON,
        roadKm: null,
        durationMin: null,
        submittedDistanceKm: null,
        verifiedDistanceKm: null,
        verifiedDiscrepancyKm: null,
        verifiedRouteMatch: null,
        distanceUpdated: true,
        distanceUpdatedAt: new Date(),
      } });
      await tx.auditLog.create({ data: {
        action: "UPDATE", entity: "Journey", entityId: journey.id,
        meta: JSON.stringify({ source: "admin-distance-correction-script", employeeId: current.employee.id,
          workDate: WORK_DATE, route: `${journey.fromName} -> ${target.toName}`,
          previousDistanceKm: journey.distanceKm, previousSubmittedDistanceKm: journey.submittedDistanceKm,
          correctedDistanceKm: target.correctedKm, previousAmount: journey.amount, correctedAmount: amount, reason: REASON }),
      } });
    }
  });

  const verified = await findTargets(prisma);
  if (!verified.results.every(({ target, journey, alreadyCorrected }) => alreadyCorrected && journey.amount === amountFor(target.correctedKm))) {
    throw new Error("Post-update verification failed.");
  }
  console.log("Verified: Watcon Showroom 23 km, South, Delhi 27 km.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
