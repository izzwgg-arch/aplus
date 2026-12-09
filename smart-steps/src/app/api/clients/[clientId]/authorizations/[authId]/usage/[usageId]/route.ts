import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { AUTH_INCLUDE, badRequest, guard, parseUsageBody, pickUsageCode, serializeAuthorization } from "@/lib/authorizationApi";

type Params = { params: Promise<{ clientId: string; authId: string; usageId: string }> };

async function findUsage(clientId: string, authId: string, usageId: string) {
  return prisma.clientAuthorizationUsage.findFirst({
    where: { id: usageId, authorizationId: authId, authorization: { clientId } },
    select: {
      id: true,
      codeId: true,
      hours: true,
      date: true,
      billed: true,
      billedAmount: true,
      authorization: { select: { codes: { select: { id: true, minutesPerUnit: true } } } },
    },
  });
}

async function reload(authId: string) {
  const a = await prisma.clientAuthorization.findUniqueOrThrow({ where: { id: authId }, include: AUTH_INCLUDE });
  return serializeAuthorization(a);
}

/** Correct a usage line. Returns the updated authorization. */
export async function PATCH(req: Request, { params }: Params) {
  const { clientId, authId, usageId } = await params;
  const g = await guard("edit", { clientId });
  if (g.denied) return g.denied;

  const existing = await findUsage(clientId, authId, usageId);
  if (!existing) return NextResponse.json({ error: "Entry not found" }, { status: 404 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return badRequest("Invalid request.");
  const code = pickUsageCode(existing.authorization.codes, body.codeId ?? existing.codeId);
  if (!code) return badRequest("Choose which code these hours were for.");
  const input = parseUsageBody(body, code.minutesPerUnit);
  if (typeof input === "string") return badRequest(input);

  await prisma.clientAuthorizationUsage.update({ where: { id: usageId }, data: { ...input, codeId: code.id } });
  await auditLog(g.user.id, "UPDATE_AUTHORIZATION_USAGE", "ClientAuthorizationUsage", usageId, {
    clientId,
    authorizationId: authId,
    before: { codeId: existing.codeId, date: existing.date, hours: existing.hours, billed: existing.billed, billedAmount: existing.billedAmount },
    after: { codeId: code.id, date: input.date, hours: input.hours, billed: input.billed, billedAmount: input.billedAmount },
  });
  return NextResponse.json(await reload(authId));
}

/** Remove a usage line entered by mistake. Returns the updated authorization. */
export async function DELETE(_req: Request, { params }: Params) {
  const { clientId, authId, usageId } = await params;
  const g = await guard("edit", { clientId });
  if (g.denied) return g.denied;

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
