import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { attachTimesheetUsage, AUTH_INCLUDE, guard, serializeAuthorization } from "@/lib/authorizationApi";

/**
 * Every child's authorizations in one list, for the clinic-wide
 * Authorizations page. Same permission as the per-client tab
 * (`smartsteps.clients.view.all`). Archived clients are left out unless
 * `?includeArchived=1`.
 */
export async function GET(req: Request) {
  const g = await guard("view");
  if (g.denied) return g.denied;
  const includeArchived = new URL(req.url).searchParams.get("includeArchived") === "1";

  const rows = await prisma.clientAuthorization.findMany({
    where: includeArchived ? {} : { client: { isArchived: false } },
    include: { ...AUTH_INCLUDE, client: { select: { id: true, name: true, isArchived: true, timesheetClientId: true } } },
    orderBy: [{ isActive: "desc" }, { endDate: "desc" }],
  });

  const list = rows.map(({ client, ...a }) => ({
    ...serializeAuthorization(a),
    clientName: client.name,
    clientArchived: client.isArchived,
  }));
  const children = Array.from(new Map(rows.map((r) => [r.client.id, r.client])).values());
  return NextResponse.json(await attachTimesheetUsage(list, children));
}
