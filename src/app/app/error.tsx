"use client";

import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

/**
 * Error boundary for every /app page. Without one, any unexpected error thrown
 * during render or inside a transition replaced the whole app with the
 * framework's blank error screen. Visits already saved on the device are kept
 * in IndexedDB and are not affected by this screen.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app error boundary]", error);
  }, [error]);

  return (
    <div className="mx-auto max-w-md pt-10">
      <div className="rounded-md border bg-white p-5 text-center shadow-sm">
        <AlertTriangle className="mx-auto h-8 w-8 text-amber-600" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold">Something went wrong</h2>
        <p className="mt-1 text-sm text-muted">
          This screen could not be shown. Any visit you already logged is still saved on this phone.
          Try again — if it keeps happening, tell your administrator.
          {error.digest ? <span className="mt-2 block text-xs">Reference: {error.digest}</span> : null}
        </p>
        <button type="button" onClick={reset} className="btn-primary mt-4 inline-flex items-center gap-2">
          <RotateCcw className="h-4 w-4" /> Try again
        </button>
      </div>
    </div>
  );
}
