import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { badRequest, guard, parseUsageBody, serializeAuthorization } from "@/lib/authorizationApi";

type Params = { params: Promise<{ clientId: string; authId: string }> };

/** Add hours used against an authorization. Returns the updated authorization. */
export async function POST(req: Request, { params }: Params) {
  const g = await guard("edit");
  if (g.denied) return g.denied;
  const { clientId, authId } = await params;

  const auth = await prisma.clientAuthorization.findFirst({
    where: { id: authId, clientId },
    select: { id: true, minutesPerUnit: true },
  });
  if (!auth) return NextResponse.json({ error: "Authorization not found" }, { status: 404 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return badRequest("Invalid request.");
  const input = parseUsageBody(body, auth.minutesPerUnit);
  if (typeof input === "string") return badRequest(input);

  const created = await prisma.clientAuthorizationUsage.create({
    data: { ...input, authorizationId: authId, createdById: g.user.id },
  });
  await auditLog(g.user.id, "ADD_AUTHORIZATION_USAGE", "ClientAuthorizationUsage", created.id, {
    clientId,
    authorizationId: authId,
    date: input.date,
    hours: input.hours,
    billed: input.billed,
    billedAmount: input.billedAmount,
  });

  const updated = await prisma.clientAuthorization.findUniqueOrThrow({ where: { id: authId }, include: { usage: true } });
  return NextResponse.json(serializeAuthorization(updated), { status: 201 });
}
