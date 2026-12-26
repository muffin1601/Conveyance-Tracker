import "server-only";
import { audit } from "./audit";
import { deleteObject } from "./storage";

/**
 * Internal bill-storage helpers.
 *
 * These used to be exported from app/actions/bills.ts — a "use server" module,
 * where EVERY export is a publicly callable endpoint. That made
 * `purgeBillObject(path)` an unauthenticated "delete any file in the bucket"
 * API, and `auditBill` a way to write arbitrary audit rows. They are server-only
 * library code now, reachable only from inside other server actions.
 */

/** Delete a stored object during a delete/replace cascade. */
export async function purgeBillObject(path: string | null | undefined): Promise<void> {
  if (path) await deleteObject(path);
}

/** Audit a bill lifecycle event. */
export async function auditBill(params: {
  employeeId: string | null;
  action: "BILL_UPLOAD" | "BILL_REPLACE" | "BILL_DELETE";
  entity: "MiscellaneousExpense" | "Journey";
  entityId: string;
  path: string | null;
}): Promise<void> {
  // AuditLog.userId is an FK to User — employees are NOT Users in this app,
  // so the actor is recorded in meta (employeeId), never as userId.
  await audit({
    userId: null,
    action: params.action,
    entity: params.entity,
    entityId: params.entityId,
    meta: { employeeId: params.employeeId, path: params.path },
  });
}
