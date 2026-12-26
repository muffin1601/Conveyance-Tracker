import type { ConveyanceRates } from "./settings";

/** Simple per-visit travel modes shown on the Check In form. */
export const TRAVEL_MODES = ["BIKE", "CAR", "BUSMETRO"] as const;
export type TravelMode = (typeof TRAVEL_MODES)[number];

export const TRAVEL_MODE_LABEL: Record<TravelMode, string> = {
  BIKE: "Bike",
  CAR: "Car",
  BUSMETRO: "Bus / Metro",
};

/** Older rows may carry a legacy vehicle type; map it onto the current modes. */
export function toTravelMode(value: string | null | undefined): TravelMode | null {
  if (value === "BIKE" || value === "CAR" || value === "BUSMETRO") return value;
  if (value === "BUS" || value === "METRO") return "BUSMETRO";
  return null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Reimbursable amount for a single office→site trip, by selected mode. */
export function visitAmount(distanceKm: number, mode: TravelMode, rates: ConveyanceRates): number {
  const perKm = mode === "BIKE" ? rates.BIKE : mode === "CAR" ? rates.CAR : rates.busMetroPerKm;
  return round2(distanceKm * perKm);
}

/**
 * The amount a leg should carry after its distance changes (an approved
 * distance correction). The same per-km rule the Check In form uses, so a
 * corrected leg and a freshly logged one are always priced the same way.
 *
 * Returns the existing amount unchanged when the leg was NOT priced per km:
 *  - a Bus/Metro leg paid on the actual ticket fare the employee typed (the
 *    fare does not change because the route was re-measured), detected as an
 *    amount that does not equal oldKm × the current Bus/Metro rate;
 *  - a legacy vehicle type (CAB/AUTO) that has no per-km rule.
 */
export function repriceLeg(
  leg: { vehicleType: string; distanceKm: number; amount: number },
  newKm: number,
  rates: ConveyanceRates,
): number {
  const mode = toTravelMode(leg.vehicleType);
  if (!mode) return leg.amount;
  if (mode === "BUSMETRO" && Math.abs(visitAmount(leg.distanceKm, mode, rates) - leg.amount) > 0.01) {
    return leg.amount; // actual-fare leg
  }
  return visitAmount(newKm, mode, rates);
}
