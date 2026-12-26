/**
 * Regression tests for the December 2026 audit fixes. Run with:  npm test
 *
 * Pure-logic tests need nothing. The routing tests need a DATABASE_URL for the
 * DistanceCache table — point it at a throwaway database, never production —
 * and the network for the "provider recovers" case (skipped when offline).
 */
import assert from "node:assert/strict";
import test, { describe } from "node:test";

import { csvCell } from "../src/lib/csv";
import { repriceLeg, toTravelMode, visitAmount } from "../src/lib/travel";
import { DEFAULT_RATES } from "../src/lib/settings";
import { mintUnlockToken, verifyUnlockToken } from "../src/lib/adminUnlock";
import { selectDue, type QueuedVisit } from "../src/lib/offlineQueue";
import { memo } from "../src/lib/cache";
import { calculateRoadDistance } from "../src/lib/routing";
import { routeViaOsrm } from "../src/lib/routing/providers";
import { routingConfig } from "../src/lib/routing/config";

/** Restore an env var exactly — assigning undefined would store "undefined". */
function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

const RATES = { ...DEFAULT_RATES, BIKE: 4, CAR: 11, busMetroPerKm: 3 };

describe("routing without a Google key", () => {
  const cfg = (provider?: string, key?: string) => {
    const saved = { p: process.env.ROUTING_PROVIDER, k: process.env.GOOGLE_MAPS_API_KEY };
    try {
      restoreEnv("ROUTING_PROVIDER", provider);
      restoreEnv("GOOGLE_MAPS_API_KEY", key);
      return routingConfig();
    } finally {
      restoreEnv("ROUTING_PROVIDER", saved.p);
      restoreEnv("GOOGLE_MAPS_API_KEY", saved.k);
    }
  };
  test("no key → OSRM with estimates allowed, even if google is requested", () => {
    for (const c of [cfg(), cfg(undefined, ""), cfg("google")]) {
      assert.equal(c.provider, "osrm");
      assert.equal(c.allowEstimate, true);
    }
  });
  test("adding a key switches to Google and turns estimates off", () => {
    const c = cfg(undefined, "test-key");
    assert.equal(c.provider, "google");
    assert.equal(c.allowEstimate, false);
  });
});

describe("admin unlock token (forged cookie fix)", () => {
  test("the old literal cookie value '1' no longer unlocks", () => {
    assert.equal(verifyUnlockToken("1", "482913"), false);
  });
  test("a token minted with the PIN verifies", () => {
    assert.equal(verifyUnlockToken(mintUnlockToken("482913"), "482913"), true);
  });
  test("changing the PIN invalidates existing tokens", () => {
    assert.equal(verifyUnlockToken(mintUnlockToken("482913"), "111111"), false);
  });
  test("a tampered expiry or signature is rejected", () => {
    const t = mintUnlockToken("482913");
    const [exp, sig] = t.split(".");
    assert.equal(verifyUnlockToken(`${Number(exp) + 1000}.${sig}`, "482913"), false);
    assert.equal(verifyUnlockToken(`${exp}.${sig.slice(0, -1)}0`, "482913"), sig.endsWith("0"));
  });
  test("an expired token is rejected", () => {
    const old = mintUnlockToken("482913", Date.now() - 9 * 3600_000);
    assert.equal(verifyUnlockToken(old, "482913"), false);
  });
  test("garbage never throws", () => {
    for (const v of ["", ".", "abc", "1.2.3", "NaN.x", undefined]) assert.equal(verifyUnlockToken(v, "1234"), false);
  });
});

describe("CSV export cells (formula injection fix)", () => {
  test("formula-looking text is neutralised", () => {
    assert.equal(csvCell('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`);
    assert.equal(csvCell("+91 cmd"), "'+91 cmd");
    assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
    assert.equal(csvCell("-2+3"), "'-2+3");
  });
  test("numbers, plain text and quoting are unchanged", () => {
    assert.equal(csvCell("123.45"), "123.45");
    assert.equal(csvCell("-12.5"), "-12.5");
    assert.equal(csvCell(42), "42");
    assert.equal(csvCell("Okhla, Phase II"), '"Okhla, Phase II"');
    assert.equal(csvCell(null), "");
  });
});

describe("leg pricing is the same everywhere", () => {
  test("per-km for every current mode", () => {
    assert.equal(visitAmount(12.5, "BIKE", RATES), 50);
    assert.equal(visitAmount(12.5, "CAR", RATES), 137.5);
    assert.equal(visitAmount(12.5, "BUSMETRO", RATES), 37.5);
  });
  test("decimal precision: rounded to paise, no float drift", () => {
    assert.equal(visitAmount(0.1 + 0.2, "BIKE", RATES), 1.2);
    assert.equal(visitAmount(33.337, "CAR", RATES), 366.71);
  });
  test("legacy modes map onto current ones (admin edit no longer turns Bus/Metro into Bike)", () => {
    assert.equal(toTravelMode("BUSMETRO"), "BUSMETRO");
    assert.equal(toTravelMode("METRO"), "BUSMETRO");
    assert.equal(toTravelMode("BUS"), "BUSMETRO");
    assert.equal(toTravelMode("CAB"), null);
  });
  test("an approved correction re-prices a per-km Bus/Metro leg (was left at the old amount)", () => {
    assert.equal(repriceLeg({ vehicleType: "BUSMETRO", distanceKm: 10, amount: 30 }, 14, RATES), 42);
  });
  test("an actual-fare Bus/Metro leg keeps its fare", () => {
    assert.equal(repriceLeg({ vehicleType: "BUSMETRO", distanceKm: 10, amount: 55 }, 14, RATES), 55);
    // Production runs with busMetroPerKm = 0 and typed fares.
    assert.equal(repriceLeg({ vehicleType: "BUSMETRO", distanceKm: 10, amount: 40 }, 14, { ...RATES, busMetroPerKm: 0 }), 40);
  });
  test("bike/car always follow the corrected distance", () => {
    assert.equal(repriceLeg({ vehicleType: "BIKE", distanceKm: 10, amount: 99 }, 14, RATES), 56);
    assert.equal(repriceLeg({ vehicleType: "CAR", distanceKm: 10, amount: 110 }, 7.5, RATES), 82.5);
  });
  test("legacy CAB/AUTO legs keep their amount", () => {
    assert.equal(repriceLeg({ vehicleType: "CAB", distanceKm: 10, amount: 250 }, 14, RATES), 250);
  });
});

describe("offline queue delivery order", () => {
  const now = 1_000_000_000;
  const v = (id: string, emp: string, createdAt: number, extra: Partial<QueuedVisit> = {}) =>
    ({ clientVisitId: id, employeeId: emp, createdAt, status: "PENDING", nextAttemptAt: 0, attempts: 0, ...extra }) as QueuedVisit;

  test("a visit still backing off blocks that employee's LATER visits (no out-of-order chaining)", () => {
    const due = selectDue([
      v("A1", "A", 1, { nextAttemptAt: now + 60_000, attempts: 1 }),
      v("A2", "A", 2),
      v("B1", "B", 3),
    ], now);
    assert.deepEqual(due.map((d) => d.clientVisitId), ["B1"]);
  });
  test("a rejected (FAILED) visit does not block later ones", () => {
    const due = selectDue([v("A1", "A", 1, { status: "FAILED", nextAttemptAt: Number.MAX_SAFE_INTEGER }), v("A2", "A", 2)], now);
    assert.deepEqual(due.map((d) => d.clientVisitId), ["A2"]);
  });
  test("an in-flight visit blocks; an abandoned one (>2 min) is retried first", () => {
    assert.deepEqual(selectDue([v("A1", "A", 1, { status: "SYNCING", lastAttemptAt: now - 10_000 }), v("A2", "A", 2)], now), []);
    const stale = selectDue([v("A1", "A", 1, { status: "SYNCING", lastAttemptAt: now - 5 * 60_000 }), v("A2", "A", 2)], now);
    assert.deepEqual(stale.map((d) => d.clientVisitId), ["A1", "A2"]);
  });
  test("everything due is returned oldest first", () => {
    const due = selectDue([v("A1", "A", 1), v("B1", "B", 2), v("A2", "A", 3)], now);
    assert.deepEqual(due.map((d) => d.clientVisitId), ["A1", "B1", "A2"]);
  });
});

describe("memo can decline to cache", () => {
  test("a value rejected by shouldCache is recomputed next time", async () => {
    let calls = 0;
    const load = async () => ++calls;
    await memo("t:nocache", 60_000, load, () => false);
    await memo("t:nocache", 60_000, load, () => false);
    assert.equal(calls, 2);
    await memo("t:cache", 60_000, load);
    await memo("t:cache", 60_000, load);
    assert.equal(calls, 3);
  });
});

describe("routing failure is never a silent road distance", () => {
  // Real coordinates: Okhla HQ → Connaught Place, jittered by a few metres per
  // run so a route cached in the DistanceCache by an earlier run cannot answer.
  const jitter = () => Math.round(Math.random() * 300) / 1e5;
  const from = { latitude: 28.5355 + jitter(), longitude: 77.2732 + jitter() };
  const to = { latitude: 28.6315 + jitter(), longitude: 77.2167 + jitter() };

  test("provider down → labelled estimate (routeAvailable=false), then real route once it recovers", async () => {
    if (!process.env.DATABASE_URL?.includes("localhost")) {
      // Never write cache rows into a shared database from a test.
      return test.skip("needs a local throwaway DATABASE_URL");
    }
    const saved = { p: process.env.ROUTING_PROVIDER, u: process.env.OSRM_BASE_URL, t: process.env.ROUTING_TIMEOUT_MS };
    try {
      process.env.ROUTING_PROVIDER = "osrm";
      process.env.OSRM_BASE_URL = "http://127.0.0.1:9"; // nothing listens here
      process.env.ROUTING_TIMEOUT_MS = "1500";
      const down = await calculateRoadDistance({ origin: from, destination: to });
      assert.equal(down.routeAvailable, false);
      assert.equal(down.source, "HAVERSINE");

      process.env.OSRM_BASE_URL = saved.u ?? "https://router.project-osrm.org";
      process.env.ROUTING_TIMEOUT_MS = "6000";
      const reachable = await routeViaOsrm([from, to], routingConfig()).then(Boolean, () => false);
      if (!reachable) return; // offline: the "no stale estimate" half needs the network
      const up = await calculateRoadDistance({ origin: from, destination: to });
      // Before the fix this returned the memoised estimate for 10 minutes.
      assert.equal(up.routeAvailable, true);
      assert.equal(up.source, "OSRM");
      assert.ok(up.distanceKm > down.distanceKm / 1.3, "road distance is longer than the straight line");
    } finally {
      restoreEnv("ROUTING_PROVIDER", saved.p);
      restoreEnv("OSRM_BASE_URL", saved.u);
      restoreEnv("ROUTING_TIMEOUT_MS", saved.t);
    }
  });
});

describe("Google routing (Routes API) — stubbed, no key or network needed", () => {
  const A = { latitude: 28.5355, longitude: 77.2732 };
  const B = { latitude: 28.6315, longitude: 77.2167 };
  const baseConfig = () => ({ ...routingConfig(), provider: "google" as const, googleApiKey: "test-key", googleTravelMode: "DRIVE" as const, googleBikeMode: "TWO_WHEELER" as const, allowOsrmFallback: false, timeoutMs: 2000 });

  test("sends the right request and reads metres + seconds", async () => {
    const real = globalThis.fetch;
    let sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | null = null;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      sent = { url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ routes: [{ distanceMeters: 17321, duration: "1840s" }] }), { status: 200 });
    }) as typeof fetch;
    try {
      const { routeViaGoogleRoutes } = await import("../src/lib/routing/providers");
      const r = await routeViaGoogleRoutes(A, B, baseConfig());
      assert.deepEqual(r, { distanceMeters: 17321, durationSeconds: 1840 });
      assert.ok(sent!.url.includes("routes.googleapis.com/directions/v2:computeRoutes"));
      assert.equal(sent!.headers["X-Goog-FieldMask"], "routes.distanceMeters,routes.duration");
      assert.equal(sent!.body.travelMode, "DRIVE");
      assert.equal(sent!.body.routingPreference, "TRAFFIC_UNAWARE");
    } finally { globalThis.fetch = real; }
  });

  test("two-wheeler mode is passed through", async () => {
    const real = globalThis.fetch;
    let mode = "";
    globalThis.fetch = (async (_u: string, init: RequestInit) => {
      mode = JSON.parse(String(init.body)).travelMode;
      return new Response(JSON.stringify({ routes: [{ distanceMeters: 1000, duration: "60s" }] }), { status: 200 });
    }) as typeof fetch;
    try {
      const { routeViaGoogleRoutes } = await import("../src/lib/routing/providers");
      await routeViaGoogleRoutes(A, B, { ...baseConfig(), googleTravelMode: "TWO_WHEELER" });
      assert.equal(mode, "TWO_WHEELER");
    } finally { globalThis.fetch = real; }
  });

  test("Google configured but failing → no silent OSRM fallback (route unavailable)", async () => {
    if (!process.env.DATABASE_URL?.includes("localhost")) return test.skip("needs a local throwaway DATABASE_URL");
    const real = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (url: string) => { urls.push(String(url)); return new Response("{}", { status: 403 }); }) as typeof fetch;
    const saved = { p: process.env.ROUTING_PROVIDER, k: process.env.GOOGLE_MAPS_API_KEY, f: process.env.ROUTING_FALLBACK_OSRM };
    try {
      process.env.ROUTING_PROVIDER = "google";
      process.env.GOOGLE_MAPS_API_KEY = "test-key";
      delete process.env.ROUTING_FALLBACK_OSRM;
      const j = () => Math.round(Math.random() * 300) / 1e5;
      const r = await calculateRoadDistance({ origin: { latitude: A.latitude + j(), longitude: A.longitude + j() }, destination: B });
      assert.equal(r.routeAvailable, false);
      assert.ok(urls.every((u) => u.includes("googleapis.com")), "OSRM must not be called");
    } finally {
      globalThis.fetch = real;
      restoreEnv("ROUTING_PROVIDER", saved.p);
      restoreEnv("GOOGLE_MAPS_API_KEY", saved.k);
      restoreEnv("ROUTING_FALLBACK_OSRM", saved.f);
    }
  });
});

describe("each trip is routed for its own transport mode", () => {
  test("Bike → two-wheeler route, Car/Bus-Metro → car route, and GOOGLE_BIKE_MODE can override", async () => {
    const { googleModeFor } = await import("../src/lib/routing/config");
    const cfg = { ...routingConfig(), googleBikeMode: "TWO_WHEELER" as const };
    assert.equal(googleModeFor("BIKE", cfg), "TWO_WHEELER");
    assert.equal(googleModeFor("CAR", cfg), "DRIVE");
    assert.equal(googleModeFor("BUSMETRO", cfg), "DRIVE");
    assert.equal(googleModeFor(undefined, cfg), "DRIVE");
    assert.equal(googleModeFor("BIKE", { ...cfg, googleBikeMode: "DRIVE" }), "DRIVE");
  });

  test("a Bike trip and a Car trip between the same points ask Google separately (no shared cache)", async () => {
    if (!process.env.DATABASE_URL?.includes("localhost")) return test.skip("needs a local throwaway DATABASE_URL");
    const real = globalThis.fetch;
    const modes: string[] = [];
    globalThis.fetch = (async (_u: string, init: RequestInit) => {
      const mode = JSON.parse(String(init.body)).travelMode;
      modes.push(mode);
      return new Response(JSON.stringify({ routes: [{ distanceMeters: mode === "TWO_WHEELER" ? 9000 : 12000, duration: "900s" }] }), { status: 200 });
    }) as typeof fetch;
    const saved = { p: process.env.ROUTING_PROVIDER, k: process.env.GOOGLE_MAPS_API_KEY, b: process.env.GOOGLE_BIKE_MODE };
    try {
      process.env.ROUTING_PROVIDER = "google";
      process.env.GOOGLE_MAPS_API_KEY = "test-key";
      delete process.env.GOOGLE_BIKE_MODE;
      const j = () => Math.round(Math.random() * 300) / 1e5;
      const origin = { latitude: 28.5355 + j(), longitude: 77.2732 + j() };
      const destination = { latitude: 28.6315 + j(), longitude: 77.2167 + j() };
      const bike = await calculateRoadDistance({ origin, destination, vehicle: "BIKE" });
      const car = await calculateRoadDistance({ origin, destination, vehicle: "CAR" });
      assert.deepEqual(modes, ["TWO_WHEELER", "DRIVE"]);
      assert.equal(bike.distanceKm, 9);
      assert.equal(car.distanceKm, 12);
      assert.equal(bike.source, "GOOGLE");
    } finally {
      globalThis.fetch = real;
      restoreEnv("ROUTING_PROVIDER", saved.p);
      restoreEnv("GOOGLE_MAPS_API_KEY", saved.k);
      restoreEnv("GOOGLE_BIKE_MODE", saved.b);
    }
  });
});

describe("GPS trips ask Google once, not twice", () => {
  // ~0.00001° latitude ≈ 1.11 m
  const preview = { lat: 28.60001, lng: 77.20001 };
  const near = { lat: 28.60001 + 0.00015, lng: 77.20001 }; // ≈ 17 m away
  const far = { lat: 28.60001 + 0.0006, lng: 77.20001 }; // ≈ 67 m away

  test("Step 4 fix within 30 m → the preview point is reused", async () => {
    const { gpsDestinationPoint } = await import("../src/lib/gps");
    assert.deepEqual(gpsDestinationPoint(preview, near), preview);
  });
  test("employee really moved (> 30 m) → the verified fix is used", async () => {
    const { gpsDestinationPoint } = await import("../src/lib/gps");
    assert.deepEqual(gpsDestinationPoint(preview, far), far);
  });
  test("missing or invalid preview point → the verified fix is used", async () => {
    const { gpsDestinationPoint } = await import("../src/lib/gps");
    assert.deepEqual(gpsDestinationPoint(null, near), near);
    assert.deepEqual(gpsDestinationPoint({ lat: 0, lng: 0 }, near), near);
  });

  test("preview + save within 30 m = exactly ONE Google request", async () => {
    if (!process.env.DATABASE_URL?.includes("localhost")) return test.skip("needs a local throwaway DATABASE_URL");
    const { gpsDestinationPoint } = await import("../src/lib/gps");
    const real = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ routes: [{ distanceMeters: 12400, duration: "1500s" }] }), { status: 200 });
    }) as typeof fetch;
    const saved = { p: process.env.ROUTING_PROVIDER, k: process.env.GOOGLE_MAPS_API_KEY };
    try {
      process.env.ROUTING_PROVIDER = "google";
      process.env.GOOGLE_MAPS_API_KEY = "test-key";
      const j = () => Math.round(Math.random() * 300) / 1e5;
      const from = { latitude: 28.5355 + j(), longitude: 77.2732 + j() };
      const p = { lat: 28.6 + j(), lng: 77.2 + j() };
      const fix = { lat: p.lat + 0.00012, lng: p.lng }; // GPS wobble, same spot
      // Preview: priced to the "Use Current GPS" point.
      const first = await calculateRoadDistance({ origin: from, destination: { latitude: p.lat, longitude: p.lng }, vehicle: "BIKE" });
      // Save: Step 4 fix, mapped through the same rule syncVisit uses.
      const point = gpsDestinationPoint(p, fix);
      const second = await calculateRoadDistance({ origin: from, destination: { latitude: point.lat, longitude: point.lng }, vehicle: "BIKE" });
      assert.equal(calls, 1, "the save must reuse the preview's Google answer");
      assert.equal(second.distanceKm, first.distanceKm);
    } finally {
      globalThis.fetch = real;
      restoreEnv("ROUTING_PROVIDER", saved.p);
      restoreEnv("GOOGLE_MAPS_API_KEY", saved.k);
    }
  });
});
