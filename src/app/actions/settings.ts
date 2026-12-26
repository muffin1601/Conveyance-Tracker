"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSettings, saveSettings } from "@/lib/settings";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/audit";
import { TRAVEL_MODES, visitAmount } from "@/lib/travel";
import { attempt, ok, fail, type ActionResult } from "@/lib/result";
import { UNLOCK_COOKIE, checkPinAttempt, hasValidUnlock, setUnlockCookie } from "@/lib/adminUnlock";

/**
 * True if this browser holds a valid, signed admin unlock token. The token is
 * an HMAC bound to the current PIN (see lib/adminUnlock.ts) — a hand-written
 * cookie no longer unlocks anything.
 */
export async function isSettingsUnlocked(): Promise<boolean> {
  return hasValidUnlock();
}

/** Validate the PIN (rate-limited) and unlock Admin/Settings for this browser. */
export async function unlockSettings(pin: string): Promise<{ ok: boolean; error?: string }> {
  if (typeof pin !== "string" || !pin.trim() || pin.length > 64) return { ok: false };
  const check = await checkPinAttempt(pin);
  if (!check.ok) {
    return check.reason === "TOO_MANY_ATTEMPTS"
      ? { ok: false, error: "Too many incorrect attempts. Please wait 15 minutes and try again." }
      : { ok: false };
  }
  await setUnlockCookie(pin.trim());
  return { ok: true };
}

export async function lockSettings() {
  const jar = await cookies();
  jar.delete(UNLOCK_COOKIE);
}

const schema = z.object({
  companyName: z.string().min(1, "Company name is required."),
  officeAddress: z.string().min(1, "Office address is required."),
  bikePerKm: z.coerce.number().min(0, "Bike rate must be 0 or more."),
  carPerKm: z.coerce.number().min(0, "Car rate must be 0 or more."),
  busMetroPerKm: z.coerce.number().min(0, "Bus/Metro rate must be 0 or more."),
  settingsPin: z.string().trim().min(4, "PIN must be at least 4 characters.").max(32, "PIN must be 32 characters or fewer."),
});

/** Save settings — only allowed once the PIN has been entered. */
export async function saveAppSettings(input: z.infer<typeof schema>) {
  if (!(await isSettingsUnlocked())) throw new Error("Settings are locked.");
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((i) => i.message).join(" "));
  }
  const v = parsed.data;
  const current = await getSettings();
  await saveSettings({
    ...current,
    companyName: v.companyName,
    officeAddress: v.officeAddress,
    settingsPin: v.settingsPin,
    rates: {
      ...current.rates,
      BIKE: v.bikePerKm,
      CAR: v.carPerKm,
      busMetroPerKm: v.busMetroPerKm,
    },
  });
  // The unlock token is bound to the PIN, so a PIN change logs out every other
  // browser. Re-issue this admin's token so they are not locked out mid-save.
  if (v.settingsPin !== current.settingsPin) await setUnlockCookie(v.settingsPin);
  revalidatePath("/app");
  revalidatePath("/app/settings");
  return { ok: true };
}

const entrySchema = z.object({
  id: z.string().optional(),
  employeeId: z.string().min(1, "Select a staff member."),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date."),
  destination: z.string().trim().min(1, "Enter the destination.").max(200),
  address: z.string().trim().max(300).optional(),
  locationType: z.enum(["MASTER", "GPS", "CUSTOM"]),
  // Same three modes (and the same pricing) as the employee Check In form.
  mode: z.enum(TRAVEL_MODES, { errorMap: () => ({ message: "Choose Bike, Car or Bus / Metro." }) }),
  distanceKm: z.coerce
    .number({ invalid_type_error: "Enter the distance in km." })
    .positive("Distance must be greater than 0 km.")
    .max(2000, "Distance must be 2,000 km or less."),
  loginAt: z.string().datetime().optional().or(z.literal("")),
});

/**
 * PIN-gated admin-created or edited conveyance entry for any staff member.
 *
 * Returns its errors instead of throwing (production builds redact thrown
 * messages). Priced with exactly the rule the Check In form uses, so an admin
 * edit can never re-price a Bus/Metro trip as Bike or a Metro trip as a flat fee.
 */
export async function saveStaffEntry(input: z.infer<typeof entrySchema>): Promise<ActionResult> {
  return attempt(async () => {
    if (!(await isSettingsUnlocked())) return fail("Admin is locked. Enter the PIN again and retry.");
    const parsed = entrySchema.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message || "Check the form and try again.");
    const v = parsed.data;
    const employee = await prisma.employee.findFirst({ where: { id: v.employeeId, deletedAt: null } });
    if (!employee) return fail("Select a staff member from the roster.");
    const settings = await getSettings();
    const distanceKm = Math.round(v.distanceKm * 100) / 100;
    const data = {
      employeeId: v.employeeId,
      workDate: v.workDate,
      toName: v.destination,
      toAddress: v.address || null,
      toSiteId: null,
      toCustomLocationId: null,
      locationType: v.locationType,
      vehicleType: v.mode,
      distanceKm,
      haversineKm: distanceKm,
      roadKm: null,
      durationMin: null,
      source: "MANUAL",
      manualDistance: true,
      manualReason: "Admin-entered conveyance record",
      amount: visitAmount(distanceKm, v.mode, settings.rates),
      loginAt: v.loginAt ? new Date(v.loginAt) : null,
    };
    // The admin acts through the PIN, not a user account — there is no User
    // row to attribute (AuditLog.userId is a foreign key), so the actor is
    // recorded as "admin-pin" in meta.
    if (v.id) {
      const existing = await prisma.journey.findUnique({ where: { id: v.id }, select: { id: true } });
      if (!existing) return fail("That entry no longer exists.");
      await prisma.journey.update({ where: { id: v.id }, data });
      await audit({ userId: null, action: "UPDATE", entity: "Journey", entityId: v.id, meta: { adminEntry: true, actor: "admin-pin", employeeId: employee.id } });
    } else {
      // Continue after the day's highest leg. A count collides with an existing
      // sequence whenever a leg was deleted earlier in the day.
      const last = await prisma.journey.findFirst({
        where: { employeeId: v.employeeId, workDate: v.workDate },
        orderBy: { sequence: "desc" },
        select: { sequence: true },
      });
      const created = await prisma.journey.create({ data: { ...data, fromName: "Head Office", sequence: (last?.sequence ?? -1) + 1 } });
      await audit({ userId: null, action: "CREATE", entity: "Journey", entityId: created.id, meta: { adminEntry: true, actor: "admin-pin", employeeId: employee.id } });
    }
    revalidatePath("/app/settings");
    revalidatePath("/app/admin");
    revalidatePath("/app");
    return ok();
  }, "saveStaffEntry");
}
