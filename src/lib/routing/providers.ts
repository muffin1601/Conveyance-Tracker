import "server-only";

/**
 * The routing engines themselves. Each function does one thing: ask a provider
 * for a driving route and return metres and seconds, or null if it could not
 * answer. No caching, no fallback logic, no business rules — those belong to
 * the service that calls these.
 */

import { routingConfig, type RoutingConfig } from "./config";
import type { Coordinates } from "./types";

/** The narrow slice of each provider's payload this module actually reads. */
interface OsrmRouteResponse {
  code?: string;
  routes?: { distance: number; duration: number }[];
}
interface GoogleMatrixResponse {
  rows?: { elements?: { status?: string; distance?: { value: number }; duration?: { value: number } }[] }[];
}

export interface ProviderRoute {
  distanceMeters: number;
  durationSeconds: number;
}

async function fetchJson(url: URL, timeoutMs: number): Promise<unknown> {
  // AbortSignal.timeout aborts the socket too, so a stalled provider cannot
  // hold a connection (or a server action) open past the deadline.
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Routing provider responded ${res.status}`);
  return res.json();
}

/**
 * OSRM. Coordinates go in `longitude,latitude` order — the opposite of every
 * other coordinate in this codebase, and the single easiest thing to get wrong
 * here. `overview=false` drops the route geometry, which we do not store.
 *
 * Accepts two or more points: passing the day's stops in one request routes
 * *through* them, which is both more accurate and cheaper than one request per
 * pair.
 */
export async function routeViaOsrm(
  points: Coordinates[],
  config: RoutingConfig = routingConfig(),
): Promise<ProviderRoute | null> {
  if (points.length < 2) return null;
  const path = points.map((p) => `${p.longitude},${p.latitude}`).join(";");
  const url = new URL(`${config.osrmBaseUrl}/route/v1/${config.profile}/${path}`);
  url.searchParams.set("overview", "false");

  const data = (await fetchJson(url, config.timeoutMs)) as OsrmRouteResponse;
  const route = data?.routes?.[0];
  if (data?.code !== "Ok" || !route) return null;
  return { distanceMeters: route.distance, durationSeconds: route.duration };
}

/**
 * Google Distance Matrix. Only reachable when a key is configured; kept because
 * the deployment may already have one, and it routes the same road network.
 */
export async function routeViaGoogle(
  origin: Coordinates,
  destination: Coordinates,
  config: RoutingConfig = routingConfig(),
): Promise<ProviderRoute | null> {
  if (!config.googleApiKey) return null;
  const url = new URL("https://maps.googleapis.com/maps/api/distancematrix/json");
  url.searchParams.set("origins", `${origin.latitude},${origin.longitude}`);
  url.searchParams.set("destinations", `${destination.latitude},${destination.longitude}`);
  url.searchParams.set("mode", config.profile);
  url.searchParams.set("key", config.googleApiKey);

  const data = (await fetchJson(url, config.timeoutMs)) as GoogleMatrixResponse;
  const el = data?.rows?.[0]?.elements?.[0];
  if (el?.status !== "OK" || !el.distance || !el.duration) return null;
  return { distanceMeters: el.distance.value, durationSeconds: el.duration.value };
}

interface GoogleRoutesResponse {
  routes?: { distanceMeters?: number; duration?: string }[];
}

/**
 * Google Routes API (computeRoutes) — the API Google offers to new projects
 * since the Distance Matrix API became "legacy" (March 2025). Same road
 * network and the same default route as the Google Maps app, which is what
 * employees and admins check a trip against.
 *
 * TRAFFIC_UNAWARE: the route a trip is paid on must not change with the time of
 * day it was logged, and it is the cheaper ("Essentials") billing tier.
 * Returns null when Google answers but finds no route; throws on HTTP/network
 * failure so the caller can decide what happens next.
 */
export async function routeViaGoogleRoutes(
  origin: Coordinates,
  destination: Coordinates,
  config: RoutingConfig = routingConfig(),
): Promise<ProviderRoute | null> {
  if (!config.googleApiKey) return null;
  const point = (c: Coordinates) => ({ location: { latLng: { latitude: c.latitude, longitude: c.longitude } } });
  const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    cache: "no-store",
    signal: AbortSignal.timeout(config.timeoutMs),
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": config.googleApiKey,
      // Ask only for what is stored — Google bills by the fields requested.
      "X-Goog-FieldMask": "routes.distanceMeters,routes.duration",
    },
    body: JSON.stringify({
      origin: point(origin),
      destination: point(destination),
      travelMode: config.googleTravelMode,
      routingPreference: "TRAFFIC_UNAWARE",
      units: "METRIC",
    }),
  });
  if (!res.ok) throw new Error(`Google Routes responded ${res.status}`);
  const data = (await res.json()) as GoogleRoutesResponse;
  const route = data?.routes?.[0];
  if (!route || typeof route.distanceMeters !== "number") return null;
  const seconds = Number.parseFloat(String(route.duration ?? "0").replace(/s$/, ""));
  return { distanceMeters: route.distanceMeters, durationSeconds: Number.isFinite(seconds) ? seconds : 0 };
}

/**
 * Google, whichever API this key has enabled: the Routes API first, then the
 * legacy Distance Matrix for older projects. Throws only if both fail.
 */
export async function routeViaGoogleAny(
  origin: Coordinates,
  destination: Coordinates,
  config: RoutingConfig = routingConfig(),
): Promise<ProviderRoute | null> {
  try {
    const route = await routeViaGoogleRoutes(origin, destination, config);
    if (route) return route;
  } catch (routesError) {
    // Legacy Distance Matrix only supports car routing.
    if (config.googleTravelMode !== "DRIVE") throw routesError;
    return routeViaGoogle(origin, destination, config);
  }
  return config.googleTravelMode === "DRIVE" ? routeViaGoogle(origin, destination, config) : null;
}

