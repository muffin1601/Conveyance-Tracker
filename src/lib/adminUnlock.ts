import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { prisma } from "./prisma";
import { getSettings } from "./settings";

/**
 * The admin PIN unlock.
 *
 * The cookie used to be the literal string "1", so anyone could type
 * `watcon_settings_ok=1` into their browser's devtools and get the whole admin
 * surface — every employee's payroll export, deletes, rate changes — without
 * knowing the PIN. It is now an HMAC token:
 *
 *   value = "<expiresAtMs>.<hex hmac>"
 *   hmac  = HMAC-SHA256(AUTH_SECRET, "admin-unlock.v1|<expiresAtMs>|<sha256(PIN)>")
 *
 * Binding the PIN into the signature means (a) forging a token needs the PIN
 * even if AUTH_SECRET were ever left at its default, and (b) changing the PIN
 * immediately logs every other unlocked browser out.
 */

export const UNLOCK_COOKIE = "watcon_settings_ok";
const UNLOCK_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours, as before

/** Failed PIN attempts allowed per IP in the window, and across all IPs. */
const MAX_FAILS_PER_IP = 5;
const MAX_FAILS_GLOBAL = 30;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const FAIL_ACTION = "ADMIN_PIN_FAILED";

function signingKey(): string {
  return process.env.AUTH_SECRET || "dev-secret-change-me-to-a-long-random-string-min-32";
}

function sign(expiresAt: number, pin: string): string {
  const pinHash = createHash("sha256").update(pin).digest("hex");
  return createHmac("sha256", signingKey())
    .update(`admin-unlock.v1|${expiresAt}|${pinHash}`)
    .digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Pure verification, exported for tests. */
export function verifyUnlockToken(token: string | undefined, pin: string, now = Date.now()): boolean {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const expiresAt = Number(token.slice(0, dot));
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + UNLOCK_TTL_MS + 60_000) return false;
  return safeEqual(token.slice(dot + 1), sign(expiresAt, pin));
}

/** Pure token minting, exported for tests. */
export function mintUnlockToken(pin: string, now = Date.now()): string {
  const expiresAt = now + UNLOCK_TTL_MS;
  return `${expiresAt}.${sign(expiresAt, pin)}`;
}

export async function hasValidUnlock(): Promise<boolean> {
  const jar = await cookies();
  const token = jar.get(UNLOCK_COOKIE)?.value;
  if (!token) return false;
  const { settingsPin } = await getSettings();
  return verifyUnlockToken(token, settingsPin);
}

export async function setUnlockCookie(pin: string): Promise<void> {
  const jar = await cookies();
  jar.set(UNLOCK_COOKIE, mintUnlockToken(pin), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: UNLOCK_TTL_MS / 1000,
  });
}

async function clientIp(): Promise<string> {
  try {
    const h = await headers();
    return (h.get("x-forwarded-for")?.split(",")[0] || h.get("x-real-ip") || "unknown").trim();
  } catch {
    return "unknown";
  }
}

export type PinCheck = { ok: true } | { ok: false; reason: "WRONG_PIN" | "TOO_MANY_ATTEMPTS" };

/**
 * Check a PIN with brute-force protection. Failed attempts are recorded in the
 * audit log (durable across serverless instances, unlike an in-memory counter)
 * and counted per IP and globally over a 15-minute window.
 */
export async function checkPinAttempt(pin: string): Promise<PinCheck> {
  const ip = await clientIp();
  const since = new Date(Date.now() - FAIL_WINDOW_MS);
  const [ipFails, allFails] = await Promise.all([
    prisma.auditLog.count({ where: { action: FAIL_ACTION, ip, createdAt: { gte: since } } }),
    prisma.auditLog.count({ where: { action: FAIL_ACTION, createdAt: { gte: since } } }),
  ]);
  if (ipFails >= MAX_FAILS_PER_IP || allFails >= MAX_FAILS_GLOBAL) {
    return { ok: false, reason: "TOO_MANY_ATTEMPTS" };
  }

  const { settingsPin } = await getSettings();
  if (safeEqual(pin.trim(), settingsPin)) return { ok: true };

  await prisma.auditLog
    .create({ data: { action: FAIL_ACTION, entity: "Settings", ip } })
    .catch(() => {}); // never turn a wrong PIN into a server error
  return { ok: false, reason: "WRONG_PIN" };
}
