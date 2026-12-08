import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { attachTimesheetUsage, badRequest, guard, parseAuthorizationBody, serializeAuthorization } from "@/lib/authorizationApi";

type Params = { params: Promise<{ clientId: string }> };

/** All of a client's authorizations (active and inactive) with their usage lines and timesheet hours. */
export async function GET(_req: Request, { params }: Params) {
  const g = await guard("view");
  if (g.denied) return g.denied;
  const { clientId } = await params;

  const [rows, client] = await Promise.all([
    prisma.clientAuthorization.findMany({
      where: { clientId },
      include: { usage: true },
      orderBy: [{ isActive: "desc" }, { endDate: "desc" }],
    }),
    prisma.client.findUnique({ where: { id: clientId }, select: { id: true, name: true, timesheetClientId: true } }),
  ]);
  const list = rows.map(serializeAuthorization);
  return NextResponse.json(client ? await attachTimesheetUsage(list, [client]) : list);
}

export async function POST(req: Request, { params }: Params) {
  const g = await guard("edit");
  if (g.denied) return g.denied;
  const { clientId } = await params;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return badRequest("Invalid request.");
  const input = parseAuthorizationBody(body);
  if (typeof input === "string") return badRequest(input);

  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 404 });

  const created = await prisma.clientAuthorization.create({
    data: { ...input, clientId, createdById: g.user.id },
    include: { usage: true },
  });
  await auditLog(g.user.id, "CREATE_AUTHORIZATION", "ClientAuthorization", created.id, {
    clientId,
    startDate: input.startDate,
    endDate: input.endDate,
    authorizedHours: input.authorizedHours,
    cptCode: input.cptCode,
  });
  return NextResponse.json(serializeAuthorization(created), { status: 201 });
}
