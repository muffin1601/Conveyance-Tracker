"use client";

import { createContext, useContext, useState } from "react";

/**
 * The one "who is using this phone" selection for the Check In page.
 *
 * The visit form and the Miscellaneous Expenses section used to keep their own
 * copies, so an employee picked their name in Step 1 and then found the
 * expenses section still asking "Select your name". Both now read this.
 * Persisting the choice (cookie + server refresh) stays with the visit form's
 * existing handler.
 */
interface ActiveEmployeeValue {
  employeeId: string;
  setEmployeeId: (id: string) => void;
}

const ActiveEmployeeContext = createContext<ActiveEmployeeValue | null>(null);

export function ActiveEmployeeProvider({
  initialEmployeeId,
  children,
}: {
  initialEmployeeId: string;
  children: React.ReactNode;
}) {
  const [employeeId, setEmployeeId] = useState(initialEmployeeId);
  return (
    <ActiveEmployeeContext.Provider value={{ employeeId, setEmployeeId }}>
      {children}
    </ActiveEmployeeContext.Provider>
  );
}

export function useActiveEmployee(): ActiveEmployeeValue {
  const value = useContext(ActiveEmployeeContext);
  if (!value) throw new Error("useActiveEmployee must be used inside <ActiveEmployeeProvider>");
  return value;
}
