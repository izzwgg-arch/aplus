import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { attachTimesheetUsage, AUTH_INCLUDE, badRequest, guard, parseAuthorizationBody, serializeAuthorization } from "@/lib/authorizationApi";

type Params = { params: Promise<{ clientId: string }> };

/** All of a client's authorizations (active and inactive) with their codes, usage lines and timesheet hours. */
export async function GET(_req: Request, { params }: Params) {
  const { clientId } = await params;
  const g = await guard("view", { clientId });
  if (g.denied) return g.denied;

  const [rows, client] = await Promise.all([
    prisma.clientAuthorization.findMany({
      where: { clientId },
      include: AUTH_INCLUDE,
      orderBy: [{ isActive: "desc" }, { endDate: "desc" }],
    }),
    prisma.client.findUnique({ where: { id: clientId }, select: { id: true, name: true, timesheetClientId: true } }),
  ]);
  const list = rows.map(serializeAuthorization);
  return NextResponse.json(client ? await attachTimesheetUsage(list, [client]) : list);
}

export async function POST(req: Request, { params }: Params) {
  const { clientId } = await params;
  const g = await guard("edit", { clientId });
  if (g.denied) return g.denied;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return badRequest("Invalid request.");
  const input = parseAuthorizationBody(body);
  if (typeof input === "string") return badRequest(input);

  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!client) return NextResponse.json({ error: "Client not found" }, { status: 404 });

  const { codes, ...header } = input;
  const created = await prisma.clientAuthorization.create({
    data: {
      ...header,
      clientId,
      createdById: g.user.id,
      codes: { create: codes.map((c) => ({ ...c, id: undefined })) },
    },
    include: AUTH_INCLUDE,
  });
  await auditLog(g.user.id, "CREATE_AUTHORIZATION", "ClientAuthorization", created.id, {
    clientId,
    startDate: input.startDate,
    endDate: input.endDate,
    authNumber: input.authNumber,
    codes: codes.map((c) => ({ cptCode: c.cptCode, serviceType: c.serviceType, authorizedHours: c.authorizedHours })),
  });
  return NextResponse.json(serializeAuthorization(created), { status: 201 });
}
