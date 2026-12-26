"use server";

import { prisma } from "@/lib/prisma";
import { hasValidUnlock } from "@/lib/adminUnlock";
import { EMP_COOKIE } from "@/lib/auth";
import { cookies } from "next/headers";
import {
  isUploadConfigured,
  validateBillMeta,
  buildBillPath,
  createSignedUploadUrl,
  createSignedDownloadUrl,
  deleteObject,
} from "@/lib/storage";


export interface UploadTicket {
  path: string;
  uploadUrl: string;
}

/**
 * Step 1 of an upload: validate the intended file and mint a one-time signed
 * upload URL scoped to a server-chosen path (employeeCode/YYYY/MM/uuid.ext).
 * Employee-initiated only — the admin panel never calls this.
 */
export async function requestBillUpload(input: {
  employeeId: string;
  filename: string;
  mimeType: string;
  size: number;
}): Promise<UploadTicket> {
  if (!isUploadConfigured()) {
    throw new Error("File uploads are not configured. Contact your administrator.");
  }
  const { employeeId, filename, mimeType, size } = input;
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { employeeCode: true, deletedAt: true, status: true },
  });
  if (!employee || employee.deletedAt || employee.status !== "ACTIVE") {
    throw new Error("Employee not found.");
  }
  const ext = validateBillMeta({ filename, mimeType, size });
  const path = buildBillPath(employee.employeeCode, ext);
  return createSignedUploadUrl(path);
}

/**
 * Return a short-lived signed URL to view/download a bill. Used by both the
 * owning employee and admins (admins may view/download any bill).
 */
export async function getBillUrl(entity: "misc" | "misc-proof" | "conveyance", id: string): Promise<string> {
  const row =
    entity === "misc"
      ? await prisma.miscellaneousExpense.findUnique({ where: { id }, select: { billPath: true, employeeId: true } })
          .then((r) => r && { path: r.billPath, employeeId: r.employeeId })
      : entity === "misc-proof"
        ? await prisma.miscellaneousExpenseProof.findUnique({ where: { id }, select: { path: true, expense: { select: { employeeId: true } } } })
            .then((r) => r && { path: r.path, employeeId: r.expense.employeeId })
        : await prisma.journey.findUnique({ where: { id }, select: { billPath: true, employeeId: true } })
            .then((r) => r && { path: r.billPath, employeeId: r.employeeId });
  if (!row?.path) throw new Error("No bill attached.");
  // Only the employee this device is signed in as, or an unlocked admin, may
  // mint a link. Previously any caller with a record id got a signed URL.
  const activeEmployee = (await cookies()).get(EMP_COOKIE)?.value;
  if (activeEmployee !== row.employeeId && !(await hasValidUnlock())) throw new Error("Not permitted.");
  return createSignedDownloadUrl(row.path, 3600);
}

/**
 * Discard an object that was uploaded but never saved (e.g. the employee
 * cancelled the form). Path ownership is verified against the employee's code
 * prefix to prevent deleting someone else's file.
 */
export async function discardBill(employeeId: string, path: string): Promise<{ ok: boolean }> {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { employeeCode: true },
  });
  if (!employee) throw new Error("Employee not found.");
  const prefix = employee.employeeCode.replace(/[^A-Za-z0-9_-]/g, "");
  if (!path.startsWith(`${prefix}/`)) throw new Error("Not permitted.");
  // Only discard if no saved row references this path (avoid nuking a live bill).
  const [inMisc, inMiscProof, inJourney] = await Promise.all([
    prisma.miscellaneousExpense.count({ where: { billPath: path } }),
    prisma.miscellaneousExpenseProof.count({ where: { path } }),
    prisma.journey.count({ where: { billPath: path } }),
  ]);
  if (inMisc === 0 && inMiscProof === 0 && inJourney === 0) await deleteObject(path);
  return { ok: true };
}

/** Whether bill uploads are configured (server env present). */
export async function uploadsEnabled(): Promise<boolean> {
  return isUploadConfigured();
}
