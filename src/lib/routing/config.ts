import "server-only";

/**
 * Routing configuration, read once from the environment.
 *
 * The provider is deliberately swappable: the public OSRM demo server is fine
 * for the volume this app generates today, but it has no SLA and no support
 * for production traffic. Moving to a self-hosted OSRM (or any other engine)
 * must be an env change, not a code change — which is why no module outside
 * this folder is allowed to know a provider name or a URL.
 */

export type RoutingProvider = "osrm" | "google" | "none";

/**
 * Google travel mode for one request. DRIVE is Google Maps' car route;
 * TWO_WHEELER is its motorbike route for India (the "bike" tab in Google
 * Maps), which can use roads a car cannot. Chosen per trip from the mode the
 * employee selected — see googleModeFor.
 */
export type GoogleTravelMode = "DRIVE" | "TWO_WHEELER";

export interface RoutingConfig {
  provider: RoutingProvider;
  osrmBaseUrl: string;
  /** Set only when Google is configured; never logged, never sent to a client. */
  googleApiKey: string | null;
  /** The mode for THIS request (set per trip by calculateRoadDistance). */
  googleTravelMode: GoogleTravelMode;
  /**
   * The Google mode used for Bike trips. TWO_WHEELER by default, matching the
   * bike route employees see in Google Maps. GOOGLE_BIKE_MODE=DRIVE switches
   * bike trips to the car route — Google bills two-wheeler requests at its
   * higher "Enterprise" rate, so this is the cost lever.
   */
  googleBikeMode: GoogleTravelMode;
  /**
   * Whether a Google failure may fall back to OSRM. Off by default: OSRM's map
   * data routes through gated colonies and across dividers, measuring a median
   * 23% shorter than Google on this business's disputed trips. Quietly mixing
   * the two would bring that error back. Without the fallback, a Google outage
   * makes the visit wait on the phone and sync later on the Google route.
   */
  allowOsrmFallback: boolean;
  /**
   * Whether a leg may be saved on the labelled straight-line estimate when no
   * route could be measured. True while running on free OSRM (no Google key),
   * so an outage never blocks a visit; false with Google, where the visit waits
   * and syncs later on the real route. Adding the key switches it.
   */
  allowEstimate: boolean;
  /** Routing profile. OSRM's public server only serves `driving`. */
  profile: "driving";
  timeoutMs: number;
}

const DEFAULT_OSRM_BASE_URL = "https://router.project-osrm.org";

/**
 * Both providers are public HTTP endpoints with no SLA. Without a deadline a
 * stalled request would hold a server action open (Node's fetch has no default
 * timeout), which is what used to make the live fare preview feel frozen.
 * 4 s is generous for a single route; past that the estimate is the better
 * answer than a spinner.
 */
const DEFAULT_TIMEOUT_MS = 4000;

export function routingConfig(): RoutingConfig {
  const googleApiKey = process.env.GOOGLE_MAPS_API_KEY?.trim() || null;
  const configured = process.env.ROUTING_PROVIDER?.trim().toLowerCase();

  // Unset means "decide from what is available", which keeps every existing
  // deployment working with no new env vars: a Google key wins if one is set,
  // otherwise OSRM. An explicit value always wins over that inference.
  // "google" without a key cannot route anything, so it is treated as unset.
  const provider: RoutingProvider =
    configured === "osrm" || configured === "none" || (configured === "google" && googleApiKey)
      ? configured
      : googleApiKey
        ? "google"
        : "osrm";

  return {
    provider,
    osrmBaseUrl: (process.env.OSRM_BASE_URL?.trim() || DEFAULT_OSRM_BASE_URL).replace(/\/+$/, ""),
    googleApiKey,
    googleTravelMode: "DRIVE",
    googleBikeMode: process.env.GOOGLE_BIKE_MODE?.trim().toUpperCase() === "DRIVE" ? "DRIVE" : "TWO_WHEELER",
    allowOsrmFallback: process.env.ROUTING_FALLBACK_OSRM?.trim().toLowerCase() === "true",
    allowEstimate: provider !== "google",
    profile: "driving",
    timeoutMs: Number(process.env.ROUTING_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS,
  };
}

/**
 * The Google route for a trip's transport mode: Bike → the bike route
 * (unless GOOGLE_BIKE_MODE=DRIVE), everything else → the car route. Bus/Metro
 * uses the car route as the road distance between the two points; an actual
 * ticket fare, when entered, is paid instead anyway.
 */
export function googleModeFor(vehicle: string | null | undefined, config: RoutingConfig): GoogleTravelMode {
  return vehicle === "BIKE" ? config.googleBikeMode : "DRIVE";
}
