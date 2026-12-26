"use client";

/**
 * Drains the device queue into the server.
 *
 * The rules it exists to enforce:
 *  - A visit is never dropped because of the network. Only the server saying
 *    "no, and here is why" retires a record.
 *  - The server is never hammered. One drain at a time, per-record exponential
 *    backoff, and a drain only starts on a real signal (app opened, tab
 *    focused, connection returned, a new visit queued).
 *  - Nothing technical ever reaches the employee. Failures come back as one of
 *    a handful of written-for-humans sentences.
 */

import { syncVisit } from "@/app/actions/visit";
import {
  listDue, markRejected, markRetry, markSynced, markSyncing, purgeSynced,
  type QueuedVisit,
} from "./offlineQueue";

export interface SyncSummary {
  synced: number;
  /** Still owed to the server; will be retried. */
  pending: number;
  /** Refused by the server — needs a person to look at it. */
  rejected: number;
  /** True when nothing was attempted because the device is offline. */
  skippedOffline: boolean;
}

const EMPTY: SyncSummary = { synced: 0, pending: 0, rejected: 0, skippedOffline: false };

export function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

/** One drain at a time, process-wide — two tabs each get their own, and the
 *  idempotency key makes that harmless. */
let inFlight: Promise<SyncSummary> | null = null;

/** One follow-up drain, queued behind a running one. */
let followUp: Promise<SyncSummary> | null = null;

export function syncPendingVisits(): Promise<SyncSummary> {
  if (inFlight) {
    // A drain already running listed the queue BEFORE a visit queued just now,
    // so returning it would neither deliver the new visit nor report on it.
    // Run exactly one more drain once it finishes.
    followUp ??= inFlight.then(() => { followUp = null; return syncPendingVisits(); });
    return followUp;
  }
  inFlight = drain().finally(() => { inFlight = null; });
  return inFlight;
}

/** How many records one drain will attempt, so a long queue cannot stall the UI. */
const BATCH = 10;

/**
 * After this many transient failures (backoff caps at 30 min, so roughly a
 * day) a visit stops retrying on its own and is shown as needing attention —
 * still kept on the device, never deleted. Without a cap a deterministic
 * server fault retried forever with no way for the employee to see why.
 */
export const MAX_RETRY_ATTEMPTS = 40;
const GAVE_UP_MESSAGE =
  "This visit could not be synced after many attempts. It is still saved on this phone — please show it to your administrator.";

async function drain(): Promise<SyncSummary> {
  if (!isOnline()) return { ...EMPTY, skippedOffline: true };

  let due: QueuedVisit[];
  try {
    due = (await listDue()).slice(0, BATCH);
  } catch {
    return EMPTY; // no queue on this device — nothing to do
  }
  if (!due.length) {
    void purgeSynced();
    return EMPTY;
  }

  const summary: SyncSummary = { synced: 0, pending: 0, rejected: 0, skippedOffline: false };
  /** Employees whose earlier visit must retry — their later visits wait for it. */
  const blocked = new Set<string>();

  /** A transient failure: retry later, or give up visibly once over the cap. */
  const retryOrGiveUp = async (visit: QueuedVisit, message?: string) => {
    blocked.add(visit.employeeId);
    if (visit.attempts + 1 >= MAX_RETRY_ATTEMPTS) {
      await markRejected(visit.clientVisitId, GAVE_UP_MESSAGE, visit.attempts).catch(() => {});
      summary.rejected++;
      return;
    }
    await markRetry(visit.clientVisitId, visit.attempts, message).catch(() => {});
    summary.pending++;
  };

  // Sequential on purpose: legs chain to one another, so their order is part
  // of the data. Parallel syncing would scramble a day's journey.
  for (const visit of due) {
    if (blocked.has(visit.employeeId)) continue; // keep this employee's order
    // Guard: a record missing required fields cannot be delivered and will
    // crash the whole drain loop if we let it through. Permanently reject it
    // so the employee sees a clear message instead of a silent loop.
    if (!visit.destination || typeof visit.destination !== "object" || !("kind" in visit.destination)) {
      console.warn("[visitSync] skipping malformed record (missing destination)", visit.clientVisitId);
      await markRejected(visit.clientVisitId, "This visit record is incomplete and cannot be synced. Please dismiss it.", visit.attempts).catch(() => {});
      summary.rejected++;
      continue;
    }

    try {
      await markSyncing(visit.clientVisitId);
    } catch {
      /* the record is still there; carry on */
    }

    let outcome: Awaited<ReturnType<typeof syncVisit>>;
    try {
      outcome = await syncVisit({
        employeeId: visit.employeeId,
        destination: visit.destination,
        mode: visit.mode,
        fareActual: visit.fareActual,
        manualDistanceKm: visit.manualDistanceKm,
        manualReason: visit.manualReason,
        gps: visit.gps,
        clientVisitId: visit.clientVisitId,
        visitAt: visit.visitAt,
      });
    } catch (e) {
      // The request never completed: offline mid-drain, a dropped connection,
      // a 500 from the edge. The visit stays exactly where it is.
      console.warn("[visitSync] delivery failed, will retry", e);
      await retryOrGiveUp(visit);
      // If the connection has gone, stop rather than burning the whole batch.
      if (!isOnline()) { summary.skippedOffline = true; break; }
      continue;
    }

    if (outcome.status === "SYNCED" || outcome.status === "DUPLICATE") {
      await markSynced(visit.clientVisitId, outcome.serverId ?? undefined).catch(() => {});
      summary.synced++;
    } else if (outcome.status === "REJECTED") {
      await markRejected(visit.clientVisitId, outcome.reason, visit.attempts).catch(() => {});
      summary.rejected++;
    } else {
      await retryOrGiveUp(visit, outcome.reason);
    }
  }

  void purgeSynced();
  return summary;
}
