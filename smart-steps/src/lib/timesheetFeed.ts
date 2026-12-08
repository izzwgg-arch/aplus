/**
 * Server-only: fetches timesheet hours from the Smart Steps ABA Management
 * platform (GET /api/public/tracker/timesheet-usage on app.smartstepsabapc.org).
 *
 * Configured by two env vars in the server's .env.local:
 *   TIMESHEET_API_URL    e.g. https://app.smartstepsabapc.org
 *   TIMESHEET_API_TOKEN  shared secret; the same value is TRACKER_API_TOKEN
 *                        in the Management platform's .env
 * Without them the Authorizations pages show hand-entered hours only.
 *
 * Responses are cached in memory for CACHE_MS per (window, clients), and a
 * failure never throws: callers get { ok: false } and keep working.
 */
import type { TimesheetFeed } from "@/lib/timesheetUsage";

const CACHE_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export type FeedResult =
  | { ok: true; feed: TimesheetFeed }
  | { ok: false; reason: "not_configured" | "unavailable" };

const cache = new Map<string, { at: number; promise: Promise<FeedResult> }>();

export function timesheetFeedConfigured(): boolean {
  return !!(process.env.TIMESHEET_API_URL && process.env.TIMESHEET_API_TOKEN);
}

async function load(from: string, to: string, clientIds: string[]): Promise<FeedResult> {
  const base = (process.env.TIMESHEET_API_URL || "").replace(/\/+$/, "");
  const token = process.env.TIMESHEET_API_TOKEN || "";
  const url = new URL(`${base}/api/public/tracker/timesheet-usage`);
  url.searchParams.set("from", from);
  url.searchParams.set("to", to);
  if (clientIds.length) url.searchParams.set("clientIds", clientIds.join(","));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      console.error(`[timesheetFeed] ${res.status} from timesheet app`);
      return { ok: false, reason: "unavailable" };
    }
    const feed = (await res.json()) as TimesheetFeed;
    if (!Array.isArray(feed?.rows) || !Array.isArray(feed?.clients)) {
      console.error("[timesheetFeed] unexpected response shape");
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, feed };
  } catch (err) {
    console.error("[timesheetFeed] request failed:", err instanceof Error ? err.message : err);
    return { ok: false, reason: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Timesheet rows between `from` and `to` (YYYY-MM-DD) for the given
 * Management client ids (all children when empty).
 */
export function getTimesheetFeed(from: string, to: string, clientIds: string[] = []): Promise<FeedResult> {
  if (!timesheetFeedConfigured()) return Promise.resolve({ ok: false, reason: "not_configured" });
  const ids = Array.from(new Set(clientIds)).sort();
  const key = `${from}|${to}|${ids.join(",")}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.promise;

  const promise = load(from, to, ids);
  cache.set(key, { at: now, promise });
  // Don't keep a failure around for the full window.
  promise.then((r) => {
    if (!r.ok) cache.delete(key);
  });
  if (cache.size > 200) {
    for (const [k, v] of cache) if (now - v.at >= CACHE_MS) cache.delete(k);
  }
  return promise;
}

/** Drops cached feeds, e.g. after a child's timesheet link changes. */
export function clearTimesheetFeedCache() {
  cache.clear();
}
