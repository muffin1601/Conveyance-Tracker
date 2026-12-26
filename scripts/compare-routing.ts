/**
 * READ-ONLY routing comparison: Google vs OSRM vs what the admin approved.
 *
 *   GOOGLE_MAPS_API_KEY=... npx tsx --conditions=react-server scripts/compare-routing.ts [count]
 *
 * Takes the most recent admin-APPROVED distance corrections (each one is a
 * Google Maps screenshot an admin accepted) and re-measures the same two
 * points with both engines. Nothing is written to the database or the
 * distance cache — providers are called directly.
 *
 * Cost: one Google Routes request per trip (default 30 trips).
 */
import { prisma } from "../src/lib/prisma";
import { googleModeFor, routingConfig } from "../src/lib/routing/config";
import { routeViaGoogleAny, routeViaOsrm } from "../src/lib/routing/providers";

const count = Math.min(Number(process.argv[2]) || 30, 200);

function pct(a: number, b: number) {
  return b > 0 ? Math.round((Math.abs(a - b) / b) * 100) : 0;
}
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN;
};

async function main() {
  const config = routingConfig();
  if (!config.googleApiKey) {
    console.error("Set GOOGLE_MAPS_API_KEY to run this comparison.");
    process.exitCode = 1;
    return;
  }
  console.log(`Google mode for Bike trips: ${config.googleBikeMode}; other trips: DRIVE\n`);

  const rows = await prisma.distanceCorrection.findMany({
    where: { status: "APPROVED", finalDistanceKm: { not: null } },
    orderBy: { reviewedAt: "desc" },
    take: count,
    select: {
      originalDistanceKm: true,
      finalDistanceKm: true,
      journey: { select: { fromLat: true, fromLng: true, toLat: true, toLng: true, locationType: true, vehicleType: true } },
    },
  });

  const googleErr: number[] = [];
  const osrmErr: number[] = [];
  console.log("approved  app(OSRM)  google  osrm-now  | google off by  osrm off by");
  for (const r of rows) {
    const j = r.journey;
    if (j.fromLat == null || j.fromLng == null || j.toLat == null || j.toLng == null) continue;
    const a = { latitude: j.fromLat, longitude: j.fromLng };
    const b = { latitude: j.toLat, longitude: j.toLng };
    const [g, o] = await Promise.all([
      routeViaGoogleAny(a, b, { ...config, googleTravelMode: googleModeFor(j.vehicleType, config) }).catch((e: Error) => { console.warn("google error:", e.message); return null; }),
      routeViaOsrm([a, b], config).catch(() => null),
    ]);
    const approved = r.finalDistanceKm!;
    const gKm = g ? g.distanceMeters / 1000 : NaN;
    const oKm = o ? o.distanceMeters / 1000 : NaN;
    if (g) googleErr.push(pct(gKm, approved));
    if (o) osrmErr.push(pct(oKm, approved));
    console.log(
      `${approved.toFixed(1).padStart(7)}  ${r.originalDistanceKm.toFixed(1).padStart(8)}  ${gKm.toFixed(1).padStart(6)}  ${oKm.toFixed(1).padStart(8)}  |  ${String(g ? pct(gKm, approved) : "-").padStart(5)}%  ${String(o ? pct(oKm, approved) : "-").padStart(9)}%   ${j.locationType} ${j.vehicleType}`,
    );
  }
  console.log(`\nMedian difference from the admin-approved distance:`);
  console.log(`  Google: ${median(googleErr)}%   (n=${googleErr.length})`);
  console.log(`  OSRM:   ${median(osrmErr)}%   (n=${osrmErr.length})`);
}

main().finally(() => prisma.$disconnect());
