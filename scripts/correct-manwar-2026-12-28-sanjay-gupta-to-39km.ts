/** Correct both legs of Manwar singh Rawat's 28 December 2026 Sanjay Gupta round trip to 39 km each. */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { computeLegAmount } from "../src/lib/conveyance";
import { getSettings } from "../src/lib/settings";

const prisma = new PrismaClient();
const KM = 39;
const KEYS = ["admin-manwar-20261228-sanjay-gupta-0", "admin-manwar-20261228-sanjay-gupta-1"];
const OLD_KM = [24.37, 24.51];
const REASON = "Distance corrected to 39 km each way as requested by administrator on 2 January 2027.";

async function main() {
  const amount = computeLegAmount(KM, "BIKE", (await getSettings()).rates);
  await prisma.$transaction(async (tx) => {
    for (const [i, clientVisitId] of KEYS.entries()) {
      const j = await tx.journey.findUniqueOrThrow({ where: { clientVisitId }, include: { distanceCorrection: true, claimItem: true } });
      if (j.distanceKm === KM && j.manualReason === REASON) continue;
      if (j.workDate !== "2026-12-28" || j.vehicleType !== "BIKE" || j.distanceKm !== OLD_KM[i] || j.distanceCorrection || j.claimItem) {
        throw new Error(`Leg ${i} has changed since it was added; no update made.`);
      }
      await tx.journey.update({ where: { id: j.id }, data: {
        distanceKm: KM, amount, source: "MANUAL", manualDistance: true, manualReason: REASON,
        roadKm: null, durationMin: null, submittedDistanceKm: null, verifiedDistanceKm: null,
        verifiedDiscrepancyKm: null, verifiedRouteMatch: null, distanceUpdated: true, distanceUpdatedAt: new Date(),
      } });
      await tx.auditLog.create({ data: { action: "UPDATE", entity: "Journey", entityId: j.id, meta: JSON.stringify({
        source: "admin-distance-correction-script", employeeId: j.employeeId, workDate: j.workDate,
        route: `${j.fromName} -> ${j.toName}`, previousDistanceKm: j.distanceKm, correctedDistanceKm: KM,
        previousAmount: j.amount, correctedAmount: amount, reason: REASON }) } });
    }
  }, { isolationLevel: "Serializable", maxWait: 10000, timeout: 20000 });
  const [{ employeeId }] = await prisma.journey.findMany({ where: { clientVisitId: KEYS[0] } });
  console.table((await prisma.journey.findMany({ where: { employeeId, workDate: "2026-12-28" }, orderBy: { sequence: "asc" } }))
    .map((r) => ({ seq: r.sequence, from: r.fromName, to: r.toName, km: r.distanceKm, amount: r.amount })));
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
