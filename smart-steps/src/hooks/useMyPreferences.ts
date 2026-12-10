"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

export type MyPreferences = {
  /** After "Generate BT Note": open the new note (true) or stay on Sessions (false). */
  openNoteAfterGenerate: boolean;
};

const DEFAULTS: MyPreferences = { openNoteAfterGenerate: true };
const KEY = ["my-preferences"] as const;

/**
 * The signed-in person's OWN preferences (GET/PATCH /api/users/me/preferences).
 * Set once in Settings and read wherever they apply, e.g. the Session Snapshot
 * drawer's "Generate BT Note".
 */
export function useMyPreferences() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<MyPreferences>({
    queryKey: KEY,
    queryFn: async () => {
      const res = await fetch("/smart-steps/api/users/me/preferences");
      if (!res.ok) return DEFAULTS;
      return { ...DEFAULTS, ...(await res.json()) };
    },
    staleTime: 5 * 60_000,
  });
  const prefs = data ?? DEFAULTS;

  async function update(patch: Partial<MyPreferences>): Promise<boolean> {
    const before = prefs;
    qc.setQueryData<MyPreferences>(KEY, { ...before, ...patch });
    const res = await fetch("/smart-steps/api/users/me/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => null);
    if (!res?.ok) {
      qc.setQueryData<MyPreferences>(KEY, before);
      toast.error("Your choice could not be saved. Please try again.");
      return false;
    }
    return true;
  }

  return { prefs, isLoading, update };
}
