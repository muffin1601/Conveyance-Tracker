import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const WORK_DATE = "2026-12-11";
const CORRECTED_DISTANCE_KM = 41;
const REASON = "Administrator requested both 11 December 2026 (login 09 Dec 10:53 AM) trips to be corrected to 41 km.";
const TARGETS = [
  { toName: "Watcon International — Head Office", originalDistanceKm: 37.4, originalAmount: 149 },
  { toName: "The Villas, Gurgaon", originalDistanceKm: 39.0, originalAmount: 156 },
] as const;

// The table shows distance to 1 dp and amount to the rupee; stored values are unrounded.
function matchesScreenshot(row: { distanceKm: number; amount: number }, target: (typeof TARGETS)[number]) {
  return Math.round(row.distanceKm * 10) / 10 === target.originalDistanceKm && Math.round(row.amount) === target.originalAmount;
}

async function findTargets(db: PrismaClient | Prisma.TransactionClient) {
  const employees = await db.employee.findMany({
    where: { name: { equals: "T. Mohapatra", mode: "insensitive" }, deletedAt: null },
    select: { id: true, name: true, employeeCode: true },
  });
  if (employees.length !== 1) throw new Error(`Expected one active T. Mohapatra; found ${employees.length}.`);
  const employee = employees[0];
  const results = [];

  for (const target of TARGETS) {
    const matches = await db.journey.findMany({
      where: {
        employeeId: employee.id,
        workDate: WORK_DATE,
        toName: { equals: target.toName, mode: "insensitive" },
        vehicleType: "BIKE",
        loginAt: {
          gte: new Date("2026-12-09T05:23:00.000Z"),
          lt: new Date("2026-12-09T05:24:00.000Z"),
        },
      },
      include: {
        claimItem: { select: { claimId: true } },
        distanceCorrection: { select: { id: true, status: true } },
      },
    });
    // Several entries can share a login timestamp and destination. Match the
    // exact distance and amount visible in the administrator's screenshot.
    const exactRows = matches.filter((row) =>
      matchesScreenshot(row, target)
      || (row.distanceKm === CORRECTED_DISTANCE_KM && row.manualReason === REASON));
    if (exactRows.length !== 1) {
      const candidates = matches.map((row) => `${row.id}: ${row.distanceKm} km / ₹${row.amount}`).join("; ");
      throw new Error(`Expected exactly one screenshot-matching 10:53 AM ${target.toName} trip; found ${exactRows.length}. Candidates: ${candidates || "none"}.`);
    }
    const journey = exactRows[0];
    const alreadyCorrected = journey.distanceKm === CORRECTED_DISTANCE_KM && journey.manualReason === REASON;
    if (!alreadyCorrected && !matchesScreenshot(journey, target)) {
      throw new Error(`${target.toName} no longer has the screenshot values; found ${journey.distanceKm} km / ₹${journey.amount}.`);
    }
    if (journey.claimItem) throw new Error(`${target.toName} is attached to claim ${journey.claimItem.claimId}; refusing to alter it.`);
    if (journey.distanceCorrection) throw new Error(`${target.toName} has a ${journey.distanceCorrection.status} correction; refusing a conflicting update.`);
    results.push({ target, journey, alreadyCorrected });
  }
  return { employee, results };
}

async function main() {
  const { employee, results } = await findTargets(prisma);
  const amount = computeLegAmount(CORRECTED_DISTANCE_KM, "BIKE", (await getSettings()).rates);
  console.table(results.map(({ target, journey, alreadyCorrected }) => ({
    employee: `${employee.name} (${employee.employeeCode})`, date: WORK_DATE,
    time: journey.loginAt, destination: target.toName,
    previousKm: journey.distanceKm, correctedKm: CORRECTED_DISTANCE_KM,
    previousAmount: journey.amount, correctedAmount: amount,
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
      await tx.journey.update({ where: { id: journey.id }, data: {
        distanceKm: CORRECTED_DISTANCE_KM,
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
          previousDistanceKm: journey.distanceKm, correctedDistanceKm: CORRECTED_DISTANCE_KM,
          previousAmount: journey.amount, correctedAmount: amount, reason: REASON }),
      } });
    }
  });

  const verified = await findTargets(prisma);
  if (!verified.results.every(({ journey, alreadyCorrected }) => alreadyCorrected && journey.amount === amount)) {
    throw new Error("Post-update verification failed.");
  }
  console.log("Verified both 11 December trips at 41 km each.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
