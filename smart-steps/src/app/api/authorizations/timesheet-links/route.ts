import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { badRequest, guard } from "@/lib/authorizationApi";
import { clinicDayKey } from "@/lib/clinicTime";
import { clearTimesheetFeedCache, getTimesheetFeed } from "@/lib/timesheetFeed";
import { resolveLink, suggestMatch, TIMESHEET_OFF } from "@/lib/timesheetUsage";

/**
 * Which Tracker child is which child in the Management platform's timesheets.
 * A child is linked by an exact name match automatically; near-miss spellings
 * ("Kline" / "Klein") need a stored link, which this route saves.
 *
 * GET   → every active Tracker child with its link (or a suggestion), plus the
 *         timesheet app's children for the picker.
 * PATCH { clientId, timesheetClientId } → timesheetClientId is a Management
 *         client id, "NONE" (never link), or null (back to matching by name).
 */
export async function GET() {
  const g = await guard("view", "clinic");
  if (g.denied) return g.denied;

  const today = clinicDayKey(new Date());
  const [children, result] = await Promise.all([
    prisma.client.findMany({
      where: { isArchived: false },
      select: { id: true, name: true, timesheetClientId: true },
      orderBy: { name: "asc" },
    }),
    getTimesheetFeed(today, today),
  ]);

  if (!result.ok) {
    return NextResponse.json({ state: result.reason, children: [], timesheetClients: [] });
  }
  const list = result.feed.clients;

  // Timesheet children already claimed by some Tracker child are not offered
  // as a suggestion to another one.
  const resolved = children.map((c) => ({ child: c, link: resolveLink(c, list) }));
  const claimed = new Set(resolved.map((r) => r.link.client?.id).filter(Boolean));

  return NextResponse.json({
    state: "ok",
    children: resolved
      .map(({ child, link }) => ({
        id: child.id,
        name: child.name,
        linkedTo: link.client ? { id: link.client.id, name: link.client.name } : null,
        how: link.how,
        suggestion:
          link.client || link.how === "off"
            ? null
            : (() => {
                const s = suggestMatch(child.name, list.filter((c) => !claimed.has(c.id)));
                return s ? { id: s.id, name: s.name } : null;
              })(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
    timesheetClients: list
      .map((c) => ({ id: c.id, name: c.name, active: c.active }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
  });
}

export async function PATCH(req: Request) {
  const g = await guard("edit", "clinic");
  if (g.denied) return g.denied;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.clientId !== "string") return badRequest("Invalid request.");
  const raw = body.timesheetClientId;
  if (raw !== null && typeof raw !== "string") return badRequest("Invalid timesheet child.");
  const value = raw === null || raw.trim() === "" ? null : raw.trim();

  if (value && value !== TIMESHEET_OFF) {
    const today = clinicDayKey(new Date());
    const result = await getTimesheetFeed(today, today);
    if (!result.ok) return NextResponse.json({ error: "The timesheet app could not be reached. Try again in a minute." }, { status: 502 });
    if (!result.feed.clients.some((c) => c.id === value)) return badRequest("That child was not found in the timesheet app.");
  }

  const child = await prisma.client.findUnique({ where: { id: body.clientId }, select: { id: true, timesheetClientId: true } });
  if (!child) return NextResponse.json({ error: "Client not found" }, { status: 404 });

  await prisma.client.update({ where: { id: child.id }, data: { timesheetClientId: value } });
  await auditLog(g.user.id, "UPDATE_TIMESHEET_LINK", "Client", child.id, {
    from: child.timesheetClientId,
    to: value,
  });
  clearTimesheetFeedCache();
  return NextResponse.json({ ok: true });
}
