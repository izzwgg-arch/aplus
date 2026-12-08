import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { badRequest, guard, parseUsageBody, serializeAuthorization } from "@/lib/authorizationApi";

type Params = { params: Promise<{ clientId: string; authId: string; usageId: string }> };

async function findUsage(clientId: string, authId: string, usageId: string) {
  return prisma.clientAuthorizationUsage.findFirst({
    where: { id: usageId, authorizationId: authId, authorization: { clientId } },
    select: { id: true, hours: true, date: true, billed: true, billedAmount: true, authorization: { select: { minutesPerUnit: true } } },
  });
}

async function reload(authId: string) {
  const a = await prisma.clientAuthorization.findUniqueOrThrow({ where: { id: authId }, include: { usage: true } });
  return serializeAuthorization(a);
}

/** Correct a usage line. Returns the updated authorization. */
export async function PATCH(req: Request, { params }: Params) {
  const g = await guard("edit");
  if (g.denied) return g.denied;
  const { clientId, authId, usageId } = await params;

  const existing = await findUsage(clientId, authId, usageId);
  if (!existing) return NextResponse.json({ error: "Entry not found" }, { status: 404 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return badRequest("Invalid request.");
  const input = parseUsageBody(body, existing.authorization.minutesPerUnit);
  if (typeof input === "string") return badRequest(input);

  await prisma.clientAuthorizationUsage.update({ where: { id: usageId }, data: input });
  await auditLog(g.user.id, "UPDATE_AUTHORIZATION_USAGE", "ClientAuthorizationUsage", usageId, {
    clientId,
    authorizationId: authId,
    before: { date: existing.date, hours: existing.hours, billed: existing.billed, billedAmount: existing.billedAmount },
    after: { date: input.date, hours: input.hours, billed: input.billed, billedAmount: input.billedAmount },
  });
  return NextResponse.json(await reload(authId));
}

/** Remove a usage line entered by mistake. Returns the updated authorization. */
export async function DELETE(_req: Request, { params }: Params) {
  const g = await guard("edit");
  if (g.denied) return g.denied;
  const { clientId, authId, usageId } = await params;

  const existing = await findUsage(clientId, authId, usageId);
  if (!existing) return NextResponse.json({ error: "Entry not found" }, { status: 404 });

  await prisma.clientAuthorizationUsage.delete({ where: { id: usageId } });
  await auditLog(g.user.id, "DELETE_AUTHORIZATION_USAGE", "ClientAuthorizationUsage", usageId, {
    clientId,
    authorizationId: authId,
    date: existing.date,
    hours: existing.hours,
  });
  return NextResponse.json(await reload(authId));
}
