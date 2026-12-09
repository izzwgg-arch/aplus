"use client";

import { useQuery } from "@tanstack/react-query";
import type { GoalBankEntry } from "@/lib/goalBank";

/** Prefix of every goal-bank query; invalidate it after a goal or template is saved. */
export const GOAL_BANK_KEY = ["goal-bank"] as const;

/**
 * The whole goal bank, fetched once and then searched in the browser, so
 * suggestions keep up with typing. Someone without library access simply gets
 * no suggestions.
 */
export function useGoalBank(opts: { enabled?: boolean; includeInactive?: boolean } = {}) {
  const { enabled = true, includeInactive = false } = opts;
  return useQuery<GoalBankEntry[]>({
    queryKey: [...GOAL_BANK_KEY, includeInactive ? "all" : "active"],
    queryFn: async () => {
      const res = await fetch(`/smart-steps/api/goal-library${includeInactive ? "?isActive=false" : ""}`);
      if (!res.ok) {
        throw new Error(res.status === 403 ? "You do not have access to the goal library." : "Could not load the goal library.");
      }
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    },
    enabled,
    staleTime: 60_000,
    retry: 1,
  });
}

/** Counts a template as used. Call only after the goal is saved on the child. */
export function recordTemplateUse(templateId: string) {
  fetch("/smart-steps/api/goal-library/recently-used", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ itemId: templateId, itemType: "GOAL" }),
  }).catch(() => {});
}
