"use client";

import {
  useCallback, useEffect, useMemo, useRef, useState, useTransition,
} from "react";
import {
  Loader2, Check, ArrowDown, MapPin, Bike, Car, TrainFront,
  LocateFixed, X, Save, AlertTriangle, RotateCcw, Undo2, CloudOff,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  previewVisit, getJourneyState, resetJourney, undoJourneyReset,
  type JourneyState,
} from "@/app/actions/visit";
import { geocodeCoords, listMyLocations, saveCustomLocation } from "@/app/actions/locations";
import { setActiveEmployee } from "@/app/actions/session";
import { Combobox, type ComboOption } from "@/components/Combobox";
import { NavigateButton } from "@/components/NavigateButton";
import { VerifyLocation, type VerifiedLocation } from "./VerifyLocation";
import { ConnectionStatus } from "./ConnectionStatus";
import { useActiveEmployee } from "./ActiveEmployee";
import { useVisitQueue } from "@/hooks/useVisitQueue";
import { enqueueVisit, newVisitId, type QueuedDestination } from "@/lib/offlineQueue";
import { isOnline, syncPendingVisits } from "@/lib/visitSync";
import { useRecentLocations } from "@/hooks/useRecentLocations";
import { useRouter } from "next/navigation";
import type { TravelMode } from "@/lib/travel";
// Type-only module: safe in a client component, no provider code is pulled in.
import { isRoadDistance } from "@/lib/routing/types";
import { GPS_FIX_MAX_AGE_MS } from "@/lib/gps";
import { cn, inr, km } from "@/lib/utils";
import { errorMessage } from "@/lib/errors";
import { t, type Lang, type DictKey } from "@/lib/i18n";

interface Employee {
  id: string; name: string; designation: string; department: string;
  defaultOriginSiteId: string | null;
}
interface Site {
  id: string; name: string; city: string | null; address: string;
  landmark: string | null; latitude: number; longitude: number;
  /** Metres the employee must be within to log a visit here. */
  geofenceRadius: number;
  isOffice: boolean;
  /** Head office / showroom — a base staff return to, exempt from the range gate. */
  isStartingPoint: boolean;
}
interface CustomLoc {
  id: string; locationName: string; address: string | null;
  latitude: number | null; longitude: number | null;
  city: string | null; state: string | null; isGlobal: boolean; source: string;
}

const MODES: { key: TravelMode; labelKey: DictKey; Icon: LucideIcon }[] = [
  { key: "BIKE", labelKey: "bike", Icon: Bike },
  { key: "CAR", labelKey: "car", Icon: Car },
  { key: "BUSMETRO", labelKey: "busMetro", Icon: TrainFront },
];

const GROUP_RECENT = "Recent";
const GROUP_SITES = "Master Locations";
const GROUP_SAVED = "My Saved Locations";
const GROUP_ORDER = [GROUP_RECENT, GROUP_SITES, GROUP_SAVED];

/** How long typing/among-inputs settles before the server preview is requested. */
const PREVIEW_DEBOUNCE_MS = 350;

// The active destination the user has chosen.
type Dest =
  | { kind: "SITE"; siteId: string }
  | { kind: "CUSTOM"; customLocationId: string; hasCoords: boolean }
  | { kind: "GPS"; lat: number; lng: number; name: string; address?: string };

/** True when a GPS fix is too old for the server to accept (1 min safety margin). */
function fixIsStale(capturedAt: number): boolean {
  return Date.now() - capturedAt > GPS_FIX_MAX_AGE_MS - 60_000;
}

interface Preview {
  fromName: string; toName: string; km: number; amount: number;
  durationMin?: number | null; source?: string;
  /** The routed distance, shown next to a hand-entered one. */
  measuredKm?: number | null;
  /** The typed distance is far enough from the route that a reason is required. */
  manualNeedsReason?: boolean;
  /** Metres between this leg's stated origin and where the last trip actually ended. */
  originMismatchM?: number | null;
  tripNumber: number; alreadyHere: boolean;
  /** No road route could be measured — nothing is priced on a straight-line guess. */
  routeUnavailable?: boolean;
  verifiedRoute?: {
    isVerified: boolean;
    verifiedDistanceKm: number;
    approvalCount: number;
    matchesWithinTolerance: boolean;
    exceedsTolerance: boolean;
    differenceKm: number;
    toleranceKm: number;
    submittedDistanceKm: number;
    willAutoCorrect: boolean;
  } | null;
}

export function CheckinForm({
  employees, sites, rates, officeName, initialEmployeeId = "", lang, companyRadius,
}: {
  /** Restored from the device cookie so a returning user is already selected. */
  initialEmployeeId?: string;
  employees: Employee[];
  sites: Site[];
  rates: Record<TravelMode, number>;
  officeName: string;
  lang: Lang;
  /** Company-wide geofence radius (Settings) — used where a location has none. */
  companyRadius: number;
}) {
  // Shared with the Miscellaneous Expenses section (see ActiveEmployee.tsx).
  // `initialEmployeeId` seeds the provider on the server-rendered page.
  void initialEmployeeId;
  const { employeeId, setEmployeeId } = useActiveEmployee();
  const [myLocations, setMyLocations] = useState<CustomLoc[]>([]);
  const [journey, setJourney] = useState<JourneyState | null>(null);
  const [journeyLoading, setJourneyLoading] = useState(false);
  const [dest, setDest] = useState<Dest | null>(null);
  const [mode, setMode] = useState<TravelMode>("BIKE");
  const [fare, setFare] = useState("");
  const [manualKm, setManualKm] = useState("");
  const [useManual, setUseManual] = useState(false);
  /** Why the typed distance differs from the measured route (only asked past the tolerance). */
  const [manualReason, setManualReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [fieldError, setFieldError] = useState<
    "employee" | "dest" | "manualKm" | "manualReason" | "fare" | null
  >(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  /** The estimate is unavailable because there is no connection — not an error. */
  const [previewOffline, setPreviewOffline] = useState(false);
  const [pending, start] = useTransition();
  const [switchingEmployee, startEmployeeSwitch] = useTransition();
  const [resetting, startReset] = useTransition();
  const [panel, setPanel] = useState<"none" | "gps">("none");
  /**
   * The verified device fix for the CURRENT destination. Cleared by
   * VerifyLocation whenever the destination changes, so a fix taken at one
   * site can never authorise a visit to another.
   */
  const [verified, setVerified] = useState<VerifiedLocation | null>(null);
  /** Synchronous re-entry guard for submit — see the comment in `submit`. */
  const submitting = useRef(false);

  const { recent, remember } = useRecentLocations(employeeId);
  const router = useRouter();
  /** Connectivity + anything still waiting to reach the server. */
  const queue = useVisitQueue();

  const fareNum = parseFloat(fare);
  const fareInvalid = fare.trim() !== "" && !(fareNum >= 0);
  const useActual = mode === "BUSMETRO" && fareNum > 0;
  const manualKmNum = parseFloat(manualKm);
  const manualInvalid = useManual && manualKm.trim() !== "" && !(manualKmNum > 0);
  const manualActive = useManual && manualKmNum > 0;
  /** Manual entry is still required but not yet filled in — hold the preview. */
  const manualPendingInput = useManual && !manualActive;

  // ── Server state for the selected employee ────────────────────────────
  // Returns what it fetched (not just void) so callers like doReset can read
  // the just-refreshed origin instead of quoting a hardcoded office name —
  // origin varies per employee now, so that name would often be wrong.
  // The employee these loads are for. Switching A→B quickly used to let A's
  // slower responses land last and show A's starting point and saved
  // locations under B's name.
  const currentEmp = useRef(employeeId);
  // Declared before the load effect below, so it runs first on each change.
  useEffect(() => { currentEmp.current = employeeId; }, [employeeId]);

  const refreshJourney = useCallback(async (empId: string): Promise<JourneyState | null> => {
    if (!empId) { setJourney(null); return null; }
    setJourneyLoading(true);
    try {
      const j = await getJourneyState(empId);
      if (currentEmp.current === empId) setJourney(j);
      return j;
    } catch {
      if (currentEmp.current === empId) setJourney(null); // supplementary — never block logging
      return null;
    } finally {
      if (currentEmp.current === empId) setJourneyLoading(false);
    }
  }, []);

  const refreshLocations = useCallback((empId: string) => {
    if (!empId) { setMyLocations([]); return; }
    listMyLocations(empId)
      .then((locs) => { if (currentEmp.current === empId) setMyLocations(locs); })
      .catch(() => { if (currentEmp.current === empId) setMyLocations([]); });
  }, []);

  // Both loads are independent — fire them together rather than in sequence.
  // Fetching in response to a changed selection is a legitimate effect; both
  // helpers own their own loading/error state.
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    refreshLocations(employeeId);
    void refreshJourney(employeeId);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [employeeId, refreshLocations, refreshJourney]);

  // ── Dropdown options ──────────────────────────────────────────────────
  const employeeOptions = useMemo<ComboOption[]>(
    () => employees.map((e) => ({
      value: e.id,
      label: e.name,
      sublabel: e.designation,
      keywords: e.department,
    })),
    [employees],
  );

  /** Every selectable destination, keyed "SITE:id" / "CUSTOM:id". */
  const baseDestOptions = useMemo<ComboOption[]>(() => {
    const out: ComboOption[] = sites.map((s) => ({
      value: `SITE:${s.id}`,
      label: s.name,
      sublabel: s.city ?? undefined,
      keywords: [s.address, s.landmark].filter(Boolean).join(" "),
      group: GROUP_SITES,
    }));
    for (const l of myLocations) {
      out.push({
        value: `CUSTOM:${l.id}`,
        label: l.locationName,
        sublabel: l.address ?? ([l.city, l.state].filter(Boolean).join(", ") || undefined),
        group: GROUP_SAVED,
        tag: l.isGlobal ? "shared" : l.latitude == null ? "manual" : undefined,
      });
    }
    return out;
  }, [sites, myLocations]);

  /**
   * Recently-used locations are surfaced as a pinned group at the top. They are
   * copies (not moves) so a location is still findable under its own heading.
   */
  const destOptions = useMemo<ComboOption[]>(() => {
    if (recent.length === 0) return baseDestOptions;
    const byValue = new Map(baseDestOptions.map((o) => [o.value, o]));
    const pinned = recent
      .map((v) => byValue.get(v))
      .filter((o): o is ComboOption => o !== undefined)
      .map((o) => ({ ...o, group: GROUP_RECENT }));
    return pinned.length ? [...pinned, ...baseDestOptions] : baseDestOptions;
  }, [baseDestOptions, recent]);

  // The dropdown value encodes kind+id, e.g. "SITE:abc" / "CUSTOM:xyz".
  const selectValue =
    dest?.kind === "SITE" ? `SITE:${dest.siteId}`
    : dest?.kind === "CUSTOM" ? `CUSTOM:${dest.customLocationId}`
    : "";

  const onSelectDest = useCallback((value: string) => {
    setPanel("none");
    setMsg(null);
    setFieldError(null);
    // Drop the previous estimate immediately — showing the old destination's
    // distance against a new one for the length of the debounce is misleading.
    setPreview(null);
    setPreviewError(null);
    setPreviewOffline(false);
    if (!value) { setDest(null); setUseManual(false); return; }
    const sep = value.indexOf(":");
    const kind = value.slice(0, sep);
    const id = value.slice(sep + 1);
    if (kind === "SITE") {
      setDest({ kind: "SITE", siteId: id });
      setUseManual(false);
    } else {
      const loc = myLocations.find((l) => l.id === id);
      const hasCoords = !!(loc && loc.latitude != null && loc.longitude != null);
      setDest({ kind: "CUSTOM", customLocationId: id, hasCoords });
      // Locations without coordinates can't be auto-measured — force manual km.
      setUseManual(!hasCoords);
    }
  }, [myLocations]);

  const onSelectEmployee = useCallback((id: string) => {
    setEmployeeId(id);
    // Drop the previous person's journey right away — until the fresh fetch
    // lands, the starting point falls back to this employee's assigned origin
    // (see expectedOrigin) instead of showing someone else's data.
    setJourney(null);
    // Persist who this device belongs to, then refresh so Today's Summary
    // re-renders scoped to this employee instead of showing everyone.
    startEmployeeSwitch(async () => {
      try {
        const result = await setActiveEmployee(id);
        if (result.ok) router.refresh();
        else setMsg({ ok: false, text: t(lang, "profileLoadFailed") });
      } catch {
        setMsg({ ok: false, text: t(lang, "profileLoadFailed") });
      }
    });
    setDest(null);
    setPreview(null);
    setPreviewError(null);
    setPreviewOffline(false);
    setMsg(null);
    setFieldError(null);
    setUseManual(false);
    setManualKm(""); setManualReason("");
    setFare("");
    setVerified(null);
  }, [lang, router, setEmployeeId]);

  const destForApi = useCallback((d: Dest) => {
    if (d.kind === "SITE") return { kind: "SITE" as const, siteId: d.siteId };
    if (d.kind === "CUSTOM") return { kind: "CUSTOM" as const, customLocationId: d.customLocationId };
    return { kind: "GPS" as const, lat: d.lat, lng: d.lng, name: d.name, address: d.address };
  }, []);

  // ── Live preview (debounced, cancellable) ─────────────────────────────
  // Previously this fired a server round-trip on every keystroke of the fare
  // and distance fields; each one resolved a route and could take seconds.
  const previewSeq = useRef(0);
  /** Bumped by the "Try again" button to re-request a failed measurement. */
  const [previewNonce, setPreviewNonce] = useState(0);
  useEffect(() => {
    // Nothing to price yet. The clearing of any previous estimate is done by
    // the selection handlers, so this effect never writes state on the way out.
    // The sequence is still bumped, so a request already in flight for the
    // previous inputs cannot land afterwards and resurrect an old amount.
    if (!employeeId || !dest || manualPendingInput) { previewSeq.current++; return; }

    const seq = ++previewSeq.current;
    const timer = setTimeout(() => {
      // Offline the estimate simply is not available — the distance provider
      // and the rate card both live on the server. That is a note, not a
      // failure, and it must never look like the visit cannot be logged.
      if (!isOnline()) {
        setPreview(null);
        setPreviewError(null);
        setPreviewOffline(true);
        setPreviewing(false);
        return;
      }
      setPreviewOffline(false);
      setPreviewing(true);
      setPreviewError(null);
      previewVisit({
        employeeId,
        destination: destForApi(dest),
        mode,
        fareActual: useActual ? fareNum : undefined,
        manualDistanceKm: manualActive ? manualKmNum : undefined,
      })
        .then((r) => {
          if (seq !== previewSeq.current) return; // a newer request superseded this one
          if (!r.ok) { setPreview(null); setPreviewError(r.error); return; }
          setPreview(r.data);
        })
        .catch((e) => {
          if (seq !== previewSeq.current) return;
          setPreview(null);
          // The estimate could not be fetched. If the connection is the reason
          // (which it usually is), say so calmly instead of raising an error —
          // the visit can still be logged and priced on sync.
          if (!isOnline()) { setPreviewOffline(true); setPreviewError(null); return; }
          console.warn("[CheckinForm] preview failed", e);
          setPreviewError(errorMessage(e));
        })
        .finally(() => {
          if (seq === previewSeq.current) setPreviewing(false);
        });
    }, PREVIEW_DEBOUNCE_MS);

    return () => { clearTimeout(timer); };
  }, [
    employeeId, dest, mode, useActual, fareNum, manualActive, manualKmNum,
    manualPendingInput, destForApi,
    // Reconnecting is a reason to fetch the estimate that was skipped while
    // offline, so the fare appears without the user touching anything.
    queue.online,
    previewNonce,
  ]);

  // ── Submit ────────────────────────────────────────────────────────────
  function submit() {
    // A second tap must not start a second visit. `pending` cannot do this on
    // its own: three taps dispatched in the same tick all read the state from
    // before the first one, so all three would queue a visit. A ref flips
    // synchronously, which is the only thing fast enough.
    if (submitting.current || pending) return;
    submitting.current = true;
    let claimed = true;
    /** Release the guard on any path that does not reach the queue. */
    const release = () => { if (claimed) { submitting.current = false; claimed = false; } };

    setMsg(null);
    setFieldError(null);
    if (!employeeId) {
      release(); setFieldError("employee");
      return setMsg({ ok: false, text: t(lang, "selectNameContinue") });
    }
    if (!dest) {
      release(); setFieldError("dest");
      return setMsg({ ok: false, text: t(lang, "chooseDestination") });
    }
    if (!destCoords) {
      release(); setFieldError("dest");
      return setMsg({ ok: false, text: t(lang, "gpsNoCoordsForLocation") });
    }
    // GPS is compulsory: without a verified current fix there is nothing to
    // send, and the server would reject the request anyway.
    if (!verified) {
      release();
      return setMsg({ ok: false, text: t(lang, "verifyBeforeLogging") });
    }
    // The server only accepts a fix taken within 10 minutes of the visit
    // (lib/gps.ts GPS_FIX_MAX_AGE_MS). A check done on arrival and a tap after
    // a long meeting used to queue a visit that was then permanently rejected.
    if (fixIsStale(verified.fix.capturedAt)) {
      release();
      setVerified(null);
      return setMsg({ ok: false, text: t(lang, "gpsFixExpired") });
    }
    if (useManual && !(manualKmNum > 0)) {
      release(); setFieldError("manualKm");
      return setMsg({ ok: false, text: t(lang, "enterDistanceValid") });
    }
    // The server enforces this too (an offline device replays the payload
    // later and must not be a way round it) — catching it here just saves the
    // employee a rejected visit they would have to re-enter.
    if (preview?.manualNeedsReason && !manualReason.trim()) {
      release(); setFieldError("manualReason");
      return setMsg({ ok: false, text: t(lang, "manualReasonRequired") });
    }
    if (fareInvalid) {
      release(); setFieldError("fare");
      return setMsg({ ok: false, text: t(lang, "enterValidFare") });
    }
    if (preview?.alreadyHere) {
      release(); setFieldError("dest");
      return setMsg({ ok: false, text: t(lang, "alreadyHere") });
    }

    const employeeName = employees.find((e) => e.id === employeeId)?.name ?? "";
    const fix = verified.fix;
    const distanceM = verified.distanceM;
    const destination = destForApi(dest) as QueuedDestination;
    const destinationLabel = destLabel ?? t(lang, "destination");
    const rememberValue = selectValue;

    start(async () => {
      // ── 1. Keep the visit, whatever happens next ──────────────────────
      // The employee stood at the site and their location was verified; from
      // this moment the visit belongs to them. It goes onto the device before
      // a single byte is sent, so no amount of network or server trouble can
      // take it away.
      const clientVisitId = newVisitId();
      const visitAt = Date.now();
      try {
        await enqueueVisit({
          clientVisitId,
          employeeId,
          employeeName,
          destination,
          destinationName: destinationLabel,
          mode,
          fareActual: useActual ? fareNum : undefined,
          manualDistanceKm: manualActive ? manualKmNum : undefined,
          manualReason: manualActive && manualReason.trim() ? manualReason.trim() : undefined,
          gps: fix,
          distanceM,
          visitAt,
        });
      } catch (e) {
        // The device itself refused to store it (private browsing, no quota).
        // This is the one case where we must not claim the visit is safe.
        console.error("[CheckinForm] could not queue visit", e);
        release();
        setMsg({ ok: false, text: t(lang, "visitCouldNotSave") });
        return;
      }
      // Past this point the visit exists on the device. The form resets below,
      // which clears `verified` and re-disables the button, so the guard has
      // done its job and can be handed back.
      release();

      // The form is done either way — the visit is recorded.
      if (rememberValue) remember(rememberValue);
      setDest(null); setFare(""); setManualKm(""); setManualReason(""); setUseManual(false); setPreview(null);
      setVerified(null);
      queue.refresh();

      if (!isOnline()) {
        setMsg({ ok: true, text: t(lang, "visitSavedOffline") });
        return;
      }

      // ── 2. Try to deliver it right now ────────────────────────────────
      // Draining the queue (rather than posting this one visit) also clears
      // anything left over from an earlier outage, in the right order.
      setMsg({ ok: true, text: t(lang, "visitSavedWillSync") });
      let summary;
      try {
        summary = await syncPendingVisits();
      } catch (e) {
        console.error("[CheckinForm] sync failed", e);
        setMsg({ ok: true, text: t(lang, "visitSavedOffline") });
        queue.refresh();
        return;
      }

      if (summary.synced > 0 && summary.rejected === 0) {
        setMsg({ ok: true, text: t(lang, "visitLoggedSimple") });
      } else if (summary.rejected > 0) {
        // The server looked at it and said no. The reason is shown against the
        // individual visit in the status strip, which is where it belongs.
        setMsg(null);
      } else {
        // Online but the server asked us to retry (e.g. the distance service
        // is down). Saying "when internet is available" was wrong here; the
        // reason is shown against the waiting visit above.
        setMsg({ ok: true, text: t(lang, isOnline() ? "visitSavedWillSync" : "visitSavedOffline") });
      }
      queue.refresh();
      await refreshJourney(employeeId);
      // Refresh the server-rendered Today's Summary so the newly synced trip
      // and its correction control appear immediately below the form.
      router.refresh();
    });
  }

  /**
   * Put back a restart that was tapped by mistake. Available all day, because
   * the mistake is normally noticed on the next trip rather than immediately.
   */
  function undoReset() {
    if (!employeeId) return;
    startReset(async () => {
      try {
        const r = await undoJourneyReset(employeeId);
        if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
        setDest(null); setPreview(null); setUseManual(false); setManualKm(""); setManualReason(""); setVerified(null);
        const refreshed = await refreshJourney(employeeId);
        setMsg({ ok: true, text: t(lang, "resetUndoneMsg", { from: refreshed?.fromName ?? officeName }) });
      } catch (e) {
        setMsg({ ok: false, text: errorMessage(e) });
      }
    });
  }

  function doReset() {
    if (!employeeId) return;
    if (!confirm(t(lang, "confirmResetJourney"))) return;
    startReset(async () => {
      try {
        const r = await resetJourney(employeeId);
        if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
        setDest(null); setPreview(null); setUseManual(false); setManualKm(""); setManualReason(""); setVerified(null);
        const refreshed = await refreshJourney(employeeId);
        setMsg({ ok: true, text: t(lang, "journeyRestartedMsg", { from: refreshed?.fromName ?? officeName }) });
      } catch (e) {
        setMsg({ ok: false, text: errorMessage(e) });
      }
    });
  }

  // ── Derived display values ────────────────────────────────────────────
  // The employee's assigned day-start site, resolved from data already on the
  // client. Shown the instant a name is selected — previously the starting
  // point read as the head office until getJourneyState's round-trip landed,
  // which for showroom-based staff looked wrong for several seconds.
  const expectedOrigin = useMemo(() => {
    if (!employeeId) return null;
    const emp = employees.find((e) => e.id === employeeId);
    return (
      (emp?.defaultOriginSiteId
        ? sites.find((s) => s.id === emp.defaultOriginSiteId)
        : undefined) ?? sites.find((s) => s.isOffice) ?? null
    );
  }, [employeeId, employees, sites]);

  const tripNumber = preview?.tripNumber ?? journey?.tripNumber ?? 1;
  const fromName = preview?.fromName ?? journey?.fromName ?? expectedOrigin?.name ?? officeName;
  const atOrigin = journey ? journey.atOrigin : true;
  /** A restart happened today and there is a previous destination to go back to. */
  const canUndoReset = journey?.canUndoReset ?? false;
  // The starting point's OWN address — never a fallback to the head office's.
  // Previously this box always showed the head office's address whenever the trip was
  // starting fresh, so an employee whose day starts at another site (e.g. the
  // showroom) saw that site's name paired with the head office's street
  // address underneath. Before the journey loads, the assigned origin's own
  // address stands in — same site, so it can't mismatch the name above it.
  const fromAddress = journey ? journey.fromAddress : expectedOrigin?.address ?? null;
  const destLabel =
    dest?.kind === "GPS" ? dest.name
    : dest?.kind === "CUSTOM" ? myLocations.find((l) => l.id === dest.customLocationId)?.locationName ?? t(lang, "savedLocationLabel")
    : dest?.kind === "SITE" ? sites.find((s) => s.id === dest.siteId)?.name ?? t(lang, "selectedSiteLabel")
    : null;
  const destSub =
    dest?.kind === "SITE" ? sites.find((s) => s.id === dest.siteId)?.address ?? null : null;
  /** Coordinates of the current destination, for its Navigate link — whichever kind it is. */
  const destCoords =
    dest?.kind === "GPS" ? { lat: dest.lat, lng: dest.lng }
    : dest?.kind === "CUSTOM"
      ? (() => {
          const l = myLocations.find((c) => c.id === dest.customLocationId);
          return l?.latitude != null && l?.longitude != null ? { lat: l.latitude, lng: l.longitude } : null;
        })()
    : dest?.kind === "SITE"
      ? (() => {
          const s = sites.find((x) => x.id === dest.siteId);
          return s ? { lat: s.latitude, lng: s.longitude } : null;
        })()
    : null;

  /**
   * The selected location's own geofence, when it has one. Saved and ad-hoc
   * locations have none and fall back to the company-wide radius — the same
   * resolution the server performs (lib/gps.ts).
   */
  const destRadius =
    dest?.kind === "SITE" ? sites.find((s) => s.id === dest.siteId)?.geofenceRadius ?? null : null;

  /**
   * The head office and the showroom (both starting-point sites) are the
   * destinations the server accepts from outside their radius: the end-of-day
   * return leg is normally logged from home, long after the last site.
   * Mirrored here so the live status agrees with the server.
   */
  const destEnforcesRange = !(
    dest?.kind === "SITE" &&
    (() => {
      const s = sites.find((x) => x.id === dest.siteId);
      return !!s && (s.isOffice || s.isStartingPoint);
    })()
  );

  /**
   * Every gate, in order. The button stays disabled until all of them pass —
   * and the server independently re-checks the ones that matter.
   */
  const canSubmit =
    !pending &&
    !!employeeId &&
    !!dest &&
    !!destCoords &&
    !!verified &&
    !preview?.alreadyHere &&
    !manualPendingInput;

  return (
    <div className="space-y-5">
      {/* ── Connection & pending visits ──────────────────────────────── */}
      <ConnectionStatus
        lang={lang}
        online={queue.online}
        pending={queue.pending}
        rejected={queue.rejected}
        syncing={queue.syncing}
        justSynced={queue.justSynced}
        onRetry={() => queue.syncNow(true)}
        onChanged={queue.refresh}
      />

      {/* ── Step 1: who ─────────────────────────────────────────────── */}
      <div>
        <StepHeader n={1} done={!!employeeId} htmlFor="emp" title={t(lang, "step1Title")} />
        <Combobox
          id="emp"
          options={employeeOptions}
          value={employeeId}
          onChange={onSelectEmployee}
          placeholder={t(lang, "selectYourName")}
          searchPlaceholder={t(lang, "searchByName")}
          emptyMessage={t(lang, "noEmployeeMatch")}
          invalid={fieldError === "employee"}
          disabled={switchingEmployee}
        />
        {switchingEmployee && (
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted" role="status">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t(lang, "loadingProfile")}
          </p>
        )}
      </div>

      {employeeId && (
        <>
          {/* ── Trip header + journey summary ─────────────────────────── */}
          <div className="rounded-lg border bg-bg p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="badge border-brand/30 bg-brand/10 text-brand">{t(lang, "trip")} {tripNumber}</span>
                {atOrigin && <span className="text-xs text-muted">{t(lang, "startingNewJourney")}</span>}
              </div>
              <button
                type="button"
                onClick={doReset}
                disabled={resetting || journeyLoading}
                className="btn-ghost h-8 px-2.5 text-xs"
              >
                {resetting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                {t(lang, "resetJourney")}
              </button>
            </div>

            {/* The way back from a mis-tap. Offered for the rest of the day,
                not for a few seconds, because the mistake shows up on the NEXT
                trip — when the starting point reads "office" and the employee
                is standing somewhere else. */}
            {canUndoReset && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2">
                <Undo2 className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span className="text-xs text-amber-700">{t(lang, "undoResetHint")}</span>
                <button
                  type="button"
                  onClick={undoReset}
                  disabled={resetting || journeyLoading}
                  className="btn-ghost h-7 px-2 text-xs font-medium text-amber-700"
                >
                  {resetting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {t(lang, "undoReset")}
                </button>
              </div>
            )}

            {/* The starting point is a long way from where the last trip
                actually ended — almost always a restart tapped by mistake.
                Asked before the trip is logged, because afterwards the wrong
                distance is already priced and in the day's total. */}
            {preview?.originMismatchM != null && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span className="text-xs text-amber-700">
                  {t(lang, "originLooksWrong", {
                    from: preview.fromName,
                    distance: km(preview.originMismatchM / 1000),
                  })}
                </span>
                {canUndoReset && (
                  <button
                    type="button"
                    onClick={undoReset}
                    disabled={resetting || journeyLoading}
                    className="btn-ghost h-7 px-2 text-xs font-medium text-amber-700"
                  >
                    {t(lang, "undoReset")}
                  </button>
                )}
              </div>
            )}

            {/* Starting point → destination flow */}
            <div className="mt-3 space-y-1.5">
              <Endpoint
                caption={t(lang, "startingPoint")}
                name={fromName}
                sub={atOrigin && fromAddress ? fromAddress : undefined}
                locked={!atOrigin}
                lockNote={!atOrigin ? t(lang, "carriedOver") : undefined}
                lat={journey?.fromLat ?? expectedOrigin?.latitude ?? null}
                lng={journey?.fromLng ?? expectedOrigin?.longitude ?? null}
                autoLabel={t(lang, "auto")}
              />
              <div className="flex justify-center">
                <ArrowDown className="h-4 w-4 text-muted" />
              </div>
              <Endpoint
                caption={t(lang, "destination")}
                name={destLabel ?? t(lang, "notSelectedYet")}
                sub={destSub ?? undefined}
                muted={!destLabel}
                lat={destCoords?.lat ?? null}
                lng={destCoords?.lng ?? null}
                autoLabel={t(lang, "auto")}
              />
            </div>

            {/* Today's running totals */}
            <div className="mt-3 grid grid-cols-2 gap-3 border-t pt-3 text-sm">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t(lang, "todaysDistance")}</div>
                <div className="font-semibold tabular-nums">
                  {journeyLoading && !journey ? "—" : km(journey?.totalKm ?? 0)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t(lang, "todaysConveyance")}</div>
                <div className="font-semibold tabular-nums text-brand">
                  {journeyLoading && !journey ? "—" : inr(journey?.totalAmount ?? 0)}
                </div>
              </div>
            </div>
          </div>

          {/* ── Where ─────────────────────────────────────────────────── */}
          <div>
            <StepHeader n={2} done={!!dest} htmlFor="dest" title={t(lang, "step2Title")} />
            {dest?.kind === "GPS" ? (
              <div className="flex items-start gap-2 rounded-md border border-brand/30 bg-brand/5 p-2.5 text-sm">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
                <span className="min-w-0 flex-1">{dest.name}</span>
                <button
                  type="button"
                  aria-label={t(lang, "clearGpsDestination")}
                  onClick={() => { setDest(null); setUseManual(false); }}
                  className="text-muted hover:text-fg"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <Combobox
                id="dest"
                options={destOptions}
                value={selectValue}
                onChange={onSelectDest}
                groupOrder={GROUP_ORDER}
                placeholder={t(lang, "selectLocation")}
                searchPlaceholder={t(lang, "searchLocations")}
                emptyMessage={t(lang, "noLocationMatch")}
                invalid={fieldError === "dest"}
              />
            )}

            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setPanel(panel === "gps" ? "none" : "gps")}
                className="btn-ghost text-xs"
              >
                <LocateFixed className="h-3.5 w-3.5" /> {t(lang, "useCurrentGps")}
              </button>
            </div>
          </div>

          {panel === "gps" && (
            <GpsCapture
              lang={lang}
              employeeId={employeeId}
              fromLat={journey?.fromLat ?? null}
              fromLng={journey?.fromLng ?? null}
              fromName={journey?.fromName ?? null}
              onUse={(d) => {
                setDest(d); setPanel("none"); setUseManual(false);
                setFieldError(null); setPreview(null); setPreviewError(null);
              }}
              onSaved={() => { refreshLocations(employeeId); }}
            />
          )}

          {/* ── Mode of transport ───────────────────────────────────────── */}
          <div role="group" aria-labelledby="step3-title">
            <StepHeader n={3} done={!!dest} id="step3-title" title={t(lang, "step3Title")} />
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {MODES.map((m) => (
                <button
                  type="button"
                  key={m.key}
                  aria-pressed={mode === m.key}
                  onClick={() => setMode(m.key)}
                  className={cn(
                    "rounded-lg border p-3 text-center transition sm:p-4",
                    mode === m.key ? "border-brand bg-brand/10 ring-1 ring-brand" : "bg-surface hover:bg-bg",
                  )}
                >
                  <m.Icon className={cn("mx-auto h-6 w-6", mode === m.key ? "text-brand" : "text-muted")} />
                  <div className="mt-1.5 text-sm font-medium">{t(lang, m.labelKey)}</div>
                  <div className="text-xs text-muted">
                    {m.key === "BUSMETRO"
                      ? `₹${rates[m.key]}${t(lang, "perKm")} ${t(lang, "orActual")}`
                      : `₹${rates[m.key]}${t(lang, "perKm")}`}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {mode === "BUSMETRO" && (
            <div>
              <label className="label" htmlFor="fare">{t(lang, "actualFare")}</label>
              <input
                id="fare"
                type="number"
                min="0"
                step="1"
                inputMode="decimal"
                aria-invalid={fareInvalid || fieldError === "fare" || undefined}
                className={cn("input", (fareInvalid || fieldError === "fare") && "border-red-500")}
                placeholder={t(lang, "leaveBlankAutoCalc")}
                value={fare}
                onChange={(e) => { setFare(e.target.value); setFieldError(null); }}
              />
              {fareInvalid && <p className="mt-1 text-xs text-red-600">{t(lang, "leaveBlankAutoCalc")}</p>}
            </div>
          )}

          {/* Manual distance — for GPS/custom legs when auto-calc is unavailable */}
          {dest && dest.kind !== "SITE" && (
            <div className="rounded-md border p-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={useManual}
                  onChange={(e) => {
                    setUseManual(e.target.checked);
                    setFieldError(null);
                    setPreview(null);
                    setPreviewError(null);
                  }}
                />
                {t(lang, "enterDistanceManually")}
              </label>
              {useManual && (
                <>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    inputMode="decimal"
                    aria-label={t(lang, "distanceInKm")}
                    aria-invalid={manualInvalid || fieldError === "manualKm" || undefined}
                    className={cn("input mt-2", (manualInvalid || fieldError === "manualKm") && "border-red-500")}
                    placeholder={t(lang, "distanceInKm")}
                    value={manualKm}
                    onChange={(e) => { setManualKm(e.target.value); setFieldError(null); }}
                  />
                  {manualInvalid && <p className="mt-1 text-xs text-red-600">{t(lang, "enterDistanceValid")}</p>}

                  {/* What the roads actually say. Shown whenever the leg could be
                      routed, so a typed number is a considered choice rather than
                      the only figure on screen. */}
                  {preview?.measuredKm != null && (
                    <p className="mt-1 text-xs text-muted">
                      {t(lang, "weMeasured", { km: km(preview.measuredKm) })}
                    </p>
                  )}

                  {/* Past the tolerance the difference has to be explained. The
                      employee's number is still what gets paid — this only records
                      why, so a reviewer is not left guessing months later. */}
                  {preview?.manualNeedsReason && (
                    <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2">
                      <p className="text-xs text-amber-700">
                        {t(lang, "manualReasonPrompt", { km: km(preview.measuredKm ?? 0) })}
                      </p>
                      <input
                        type="text"
                        maxLength={200}
                        aria-label={t(lang, "manualReasonLabel")}
                        aria-invalid={fieldError === "manualReason" || undefined}
                        className={cn("input mt-2 text-sm", fieldError === "manualReason" && "border-red-500")}
                        placeholder={t(lang, "manualReasonPlaceholder")}
                        value={manualReason}
                        onChange={(e) => { setManualReason(e.target.value); setFieldError(null); }}
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ── Step 4: compulsory location verification ─────────────── */}
          {dest && (
            <div>
            <StepHeader n={4} done={!!verified} title={t(lang, "step4Title")} />
            <VerifyLocation
              hideTitle
              lang={lang}
              destinationName={destLabel ?? t(lang, "destination")}
              target={destCoords}
              locationRadius={destRadius}
              companyRadius={companyRadius}
              enforceRange={destEnforcesRange}
              disabled={pending}
              onChange={setVerified}
            />
            </div>
          )}
        </>
      )}

      {/* ── Live estimate ───────────────────────────────────────────── */}
      {employeeId && dest && !preview?.alreadyHere && (
        <div className="rounded-lg border bg-bg p-3 text-sm sm:p-4">
          {previewOffline ? (
            <div className="flex items-start gap-2 text-muted">
              <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t(lang, "estimateOffline")}</span>
            </div>
          ) : !preview && !previewError && !manualPendingInput ? (
            <div className="flex items-center gap-2 text-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> {t(lang, "calculating")}
            </div>
          ) : previewError ? (
            <div className="flex items-start gap-2 text-red-600">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{previewError}</span>
            </div>
          ) : preview?.routeUnavailable ? (
            // Never a straight-line guess: say plainly that the road distance is
            // not available, offer a retry, and let the visit be logged anyway.
            <div className="flex items-start gap-2 text-amber-700" role="status">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                <p>{t(lang, "routeUnavailable")}</p>
                {dest.kind !== "SITE" && !useManual && <p>{t(lang, "routeUnavailableManual")}</p>}
                <button
                  type="button"
                  className="btn-ghost px-2 py-1 text-xs"
                  disabled={previewing}
                  onClick={() => { setPreview(null); setPreviewNonce((n) => n + 1); }}
                >
                  {previewing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {t(lang, "retryDistance")}
                </button>
              </div>
            </div>
          ) : preview ? (
            <div className={cn("transition-opacity", previewing && "opacity-50")} aria-live="polite">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                {t(lang, "tripSummaryTitle")}
              </div>
              {/* Full place names — never truncated, so the employee can be
                  sure which two places the amount is for. */}
              <ol className="mt-2 space-y-1.5">
                <li className="flex items-start gap-2.5">
                  <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full border-2 border-muted" aria-hidden />
                  <span className="min-w-0 break-words text-muted">{preview.fromName}</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-brand" aria-hidden />
                  <span className="min-w-0 break-words font-semibold">{preview.toName}</span>
                </li>
              </ol>
              <dl className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-md border bg-surface p-3">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t(lang, "distance")}</dt>
                  <dd className="mt-0.5 text-xl font-semibold tabular-nums sm:text-2xl">{km(preview.km)}</dd>
                  {/* Which kind of number this is. A routed distance and a
                      straight-line estimate must never look the same. */}
                  <dd className="mt-0.5 text-[11px] leading-snug text-muted">
                    {preview.source && preview.km > 0
                      ? preview.source === "VERIFIED_ROUTE"
                        ? t(lang, "verifiedRouteDistanceSource")
                        : preview.source === "MANUAL"
                          ? t(lang, "manualEntry")
                          : isRoadDistance(preview.source)
                            ? t(lang, "roadDistance")
                            : t(lang, "estimatedDistance")
                      : null}
                    {preview.durationMin ? ` · ~${preview.durationMin} min` : ""}
                  </dd>
                </div>
                <div className="rounded-md border border-brand/25 bg-brand/5 p-3">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">{t(lang, "youWillBePaid")}</dt>
                  <dd className="mt-0.5 text-xl font-semibold tabular-nums text-brand sm:text-2xl">{inr(preview.amount)}</dd>
                  <dd className="mt-0.5 text-[11px] leading-snug text-muted">
                    {t(lang, MODES.find((m) => m.key === mode)?.labelKey ?? "bike")}
                    {useActual ? "" : ` · ₹${rates[mode]}${t(lang, "perKm")}`}
                  </dd>
                </div>
              </dl>

              {/* ── Verified Route Memory & Discrepancy Alert ── */}
              {preview.verifiedRoute?.isVerified && (
                <div
                  className={cn(
                    "mt-3 rounded-lg border p-2.5 text-xs transition",
                    preview.verifiedRoute.matchesWithinTolerance || preview.verifiedRoute.willAutoCorrect
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5 font-medium">
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                      <strong>{t(lang, "previouslyVerifiedRoute")}</strong>
                    </span>
                    <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] font-bold tabular-nums shadow-xs">
                      {t(lang, "verifiedDistance")}: {preview.verifiedRoute.verifiedDistanceKm} km
                    </span>
                  </div>

                  {preview.verifiedRoute.matchesWithinTolerance ? (
                    <p className="mt-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                      ✓ {t(lang, "routeVerifiedMatches")} (±{preview.verifiedRoute.toleranceKm} km tolerance)
                    </p>
                  ) : preview.verifiedRoute.willAutoCorrect ? (
                    <p className="mt-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      {t(lang, "verifiedRouteAutoApplied", {
                        submitted: km(preview.verifiedRoute.submittedDistanceKm),
                        verified: km(preview.verifiedRoute.verifiedDistanceKm),
                      })}
                    </p>
                  ) : (
                    <div className="mt-1.5 space-y-1 text-[11px] text-amber-800 dark:text-amber-300">
                      <p className="font-semibold">
                        ⚠ {t(lang, "distanceDiscrepancyWarning")}:
                        <span className="ml-1 font-normal">
                          Entered {preview.verifiedRoute.submittedDistanceKm.toFixed(1)} km vs verified {preview.verifiedRoute.verifiedDistanceKm} km
                          (Difference: {preview.verifiedRoute.differenceKm} km).
                        </span>
                      </p>
                      <p className="text-[10px] text-muted">
                        Entry will be flagged for review.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : manualPendingInput ? (
            <p className="text-muted">{t(lang, "enterDistanceAbove")}</p>
          ) : null}
        </div>
      )}

      {preview?.alreadyHere && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-600">
          {t(lang, "alreadyHere")}
        </p>
      )}

      {msg && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "rounded-md border p-3 text-sm",
            msg.ok
              ? "border-green-500/30 bg-green-500/10 text-green-600"
              : "border-red-500/30 bg-red-500/10 text-red-600",
          )}
        >
          {msg.text}
        </div>
      )}

      {/* Shown once a name is chosen — a large disabled button on an empty
          form read as "something is broken". */}
      {employeeId && (
      <button
        onClick={submit}
        disabled={!canSubmit}
        className="btn-primary w-full py-3.5 text-base"
      >
        {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}
        {pending
          ? t(lang, "loggingInProgress")
          : verified
            ? t(lang, "logVerifiedVisit")
            : t(lang, "logThisVisit")}
      </button>
      )}
      {employeeId && dest && !verified && !pending && (
        <p className="-mt-3 text-center text-xs text-muted">{t(lang, "verifyBeforeLogging")}</p>
      )}

      {/* ── Today's trip timeline ───────────────────────────────────── */}
    </div>
  );
}

/**
 * A numbered step heading: a circle that turns into a tick once the step is
 * complete, so the employee can see at a glance what is left to do.
 */
function StepHeader({
  n, title, done, htmlFor, id,
}: {
  n: number;
  title: string;
  done: boolean;
  htmlFor?: string;
  id?: string;
}) {
  const Tag = htmlFor ? "label" : "div";
  return (
    <Tag htmlFor={htmlFor} id={id} className="mb-2 flex items-center gap-2.5 text-sm font-semibold">
      <span
        aria-hidden
        className={cn(
          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums transition",
          done ? "bg-green-600 text-white" : "bg-brand/10 text-brand",
        )}
      >
        {done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : n}
      </span>
      <span>{title}</span>
    </Tag>
  );
}

/** One labelled endpoint row in the trip flow. */
function Endpoint({
  caption, name, sub, locked, lockNote, muted, lat, lng, autoLabel,
}: {
  caption: string;
  name: string;
  sub?: string;
  locked?: boolean;
  lockNote?: string;
  muted?: boolean;
  lat?: number | null;
  lng?: number | null;
  autoLabel?: string;
}) {
  return (
    <div className="rounded-md border bg-surface p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
          <MapPin className="h-3 w-3" /> {caption}
          {locked && <span className="badge bg-bg text-[10px] normal-case tracking-normal text-muted">{autoLabel ?? "auto"}</span>}
        </div>
        {!muted && <NavigateButton lat={lat} lng={lng} compact />}
      </div>
      <div className={cn("mt-0.5 font-semibold leading-tight", muted ? "text-muted" : "text-fg")}>{name}</div>
      {sub && <div className="mt-0.5 text-xs leading-snug text-muted">{sub}</div>}
      {lockNote && <div className="mt-0.5 text-xs text-muted">{lockNote}</div>}
    </div>
  );
}

// ── GPS capture panel ────────────────────────────────────────────────
/** Good enough to trust without re-checking — matches the default site geofence. */
const GOOD_ACCURACY_M = 100;
/** Total GPS attempts before accepting whatever fix we have (or giving up). */
const MAX_ATTEMPTS = 3;

/** Plain haversine — kept local so this stays a client component with no server import. */
function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Location capture built for someone who has never used a maps app before.
 *
 * No jargon: never shows "GPS", "coordinates", "accuracy" or a raw lat/lng —
 * only a plain address and a plain distance. A poor first fix is retried
 * automatically (silently, up to MAX_ATTEMPTS) rather than surfaced as an
 * error, and only PERMISSION_DENIED — which a retry cannot fix — stops early.
 */
function GpsCapture({
  employeeId, fromLat, fromLng, fromName, lang, onUse, onSaved,
}: {
  employeeId: string;
  /** Where today's trip is starting from, if known — for the "how far away" readout. */
  fromLat: number | null;
  fromLng: number | null;
  fromName: string | null;
  lang: Lang;
  onUse: (d: Dest) => void;
  onSaved: () => void;
}) {
  const [status, setStatus] = useState<"idle" | "working" | "done" | "denied" | "error">("idle");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [detected, setDetected] = useState<{
    lat: number; lng: number; address: string; accuracy: number;
    /** The short name for this point, composed server-side (lib/geocode.ts). */
    label: string;
    city: string | null; state: string | null; country: string | null; postalCode: string | null;
  } | null>(null);
  const [saveName, setSaveName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  function getOneFix(): Promise<GeolocationPosition> {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true, timeout: 15000, maximumAge: 0,
      });
    });
  }

  async function locate() {
    setError(""); setDetected(null); setSaved(false);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus("error");
      setError(t(lang, "browserNoGps"));
      return;
    }
    setStatus("working");

    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      setAttempt(i);
      let pos: GeolocationPosition;
      try {
        pos = await getOneFix();
      } catch (err) {
        const e = err as GeolocationPositionError;
        if (e.code === e.PERMISSION_DENIED) { setStatus("denied"); return; }
        if (i < MAX_ATTEMPTS) continue; // transient miss — silently retry
        setStatus("error");
        setError(t(lang, "gpsUnavailable"));
        return;
      }

      const { latitude, longitude, accuracy } = pos.coords;
      // Good fix, or out of attempts — either way, stop here and use it.
      if (accuracy <= GOOD_ACCURACY_M || i === MAX_ATTEMPTS) {
        try {
          const g = await geocodeCoords(latitude, longitude);
          setDetected({
            lat: latitude, lng: longitude, address: g.address, accuracy,
            label: g.label,
            city: g.city, state: g.state, country: g.country, postalCode: g.postalCode,
          });
          setSaveName(g.area || g.city || g.label || t(lang, "newLocationDefault"));
          setStatus("done");
        } catch (e) {
          setStatus("error"); setError(errorMessage(e));
        }
        return;
      }
      // Otherwise: a fix came back, but it's not precise enough yet — loop
      // around for another attempt rather than accepting a rough guess.
    }
  }

  async function saveThis() {
    if (!detected) return;
    setSaving(true);
    try {
      await saveCustomLocation({
        employeeId, locationName: saveName.trim() || "New location",
        address: detected.address, city: detected.city ?? "", state: detected.state ?? "",
        country: detected.country ?? "", postalCode: detected.postalCode ?? "",
        latitude: detected.lat, longitude: detected.lng, source: "GPS",
      });
      setSaved(true); onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally { setSaving(false); }
  }

  const distanceFromOrigin =
    detected && fromLat != null && fromLng != null
      ? distanceKm({ lat: fromLat, lng: fromLng }, { lat: detected.lat, lng: detected.lng })
      : null;

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        <LocateFixed className="h-4 w-4 text-brand" /> {t(lang, "gpsHeading")}
      </div>

      {status === "idle" && (
        <button type="button" onClick={locate} className="btn-primary w-full py-3.5 text-base">
          <LocateFixed className="h-5 w-5" /> {t(lang, "getMyLocation")}
        </button>
      )}

      {status === "working" && (
        <div className="flex flex-col items-center gap-2 py-3 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-brand" />
          <p className="text-sm font-medium">
            {attempt <= 1 ? t(lang, "findingLocation") : t(lang, "almostReady")}
          </p>
          <p className="text-xs text-muted">{t(lang, "pleaseWait")}</p>
        </div>
      )}

      {status === "denied" && (
        <div className="flex flex-col items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-4 text-center">
          <AlertTriangle className="h-10 w-10 text-amber-600" />
          <p className="text-sm font-semibold">{t(lang, "allowPermissionTitle")}</p>
          <p className="text-sm text-muted">{t(lang, "allowPermissionBody")}</p>
          <button type="button" onClick={locate} className="btn-primary mt-1 w-full py-3">
            {t(lang, "getMyLocation")}
          </button>
        </div>
      )}

      {status === "error" && (
        <div className="flex flex-col items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 p-4 text-center">
          <AlertTriangle className="h-10 w-10 text-red-600" />
          <p className="text-sm text-red-700">{error}</p>
          <button type="button" onClick={locate} className="btn-ghost mt-1 text-sm">{t(lang, "tryAgain")}</button>
        </div>
      )}

      {status === "done" && detected && (
        <div className="space-y-3">
          <div className="rounded-md border border-green-500/30 bg-green-500/10 p-3 text-sm">
            <div className="flex items-center gap-1.5 font-semibold text-green-700">
              <Check className="h-4 w-4" /> {t(lang, "locationFound")}
            </div>
            <p className="mt-1.5 leading-snug">{detected.address}</p>
            {distanceFromOrigin != null && (
              <p className="mt-1 text-xs text-muted">
                {fromName ? `${fromName} · ` : ""}{distanceFromOrigin < 1
                  ? `${Math.round(distanceFromOrigin * 1000)} m ${t(lang, "awayFrom")}`
                  : `${distanceFromOrigin.toFixed(1)} km ${t(lang, "awayFrom")}`}
              </p>
            )}
            <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-green-700">
              <Check className="h-3 w-3" /> {t(lang, "locationVerified")}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onUse({
              kind: "GPS",
              lat: detected.lat,
              lng: detected.lng,
              // The label is neighbourhood-first ("Kirti Nagar, New Delhi").
              // Anything coarser is useless in a report: city + state made
              // every Delhi visit read "Delhi, Delhi".
              name: detected.label,
              // Kept alongside the short name so a reviewer can see the exact
              // street the visit was logged from, not just the neighbourhood.
              address: detected.address,
            })}
            className="btn-primary w-full py-3.5 text-base"
          >
            <Check className="h-5 w-5" /> {t(lang, "confirmLocation")}
          </button>

          <div className="rounded-md border p-2">
            <p className="text-sm font-medium">{t(lang, "saveForNextTime")}</p>
            {saved ? (
              <p className="mt-1 text-sm text-green-600">{t(lang, "savedDone")}</p>
            ) : (
              <div className="mt-2 flex gap-2">
                <input
                  className="input flex-1 text-sm"
                  aria-label={t(lang, "giveItAName")}
                  placeholder={t(lang, "giveItAName")}
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                />
                <button type="button" onClick={saveThis} disabled={saving} className="btn-ghost text-sm">
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {t(lang, "save")}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
