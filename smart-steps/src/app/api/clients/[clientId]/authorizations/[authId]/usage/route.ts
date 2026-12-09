import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { AUTH_INCLUDE, badRequest, guard, parseUsageBody, pickUsageCode, serializeAuthorization } from "@/lib/authorizationApi";

type Params = { params: Promise<{ clientId: string; authId: string }> };

/** Add hours used against one code of an authorization. Returns the updated authorization. */
export async function POST(req: Request, { params }: Params) {
  const { clientId, authId } = await params;
  const g = await guard("edit", { clientId });
  if (g.denied) return g.denied;

  const auth = await prisma.clientAuthorization.findFirst({
    where: { id: authId, clientId },
    select: { id: true, codes: { select: { id: true, minutesPerUnit: true, cptCode: true } } },
  });
  if (!auth) return NextResponse.json({ error: "Authorization not found" }, { status: 404 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return badRequest("Invalid request.");
  const code = pickUsageCode(auth.codes, body.codeId);
  if (!code) return badRequest("Choose which code these hours were for.");
  const input = parseUsageBody(body, code.minutesPerUnit);
  if (typeof input === "string") return badRequest(input);

  const created = await prisma.clientAuthorizationUsage.create({
    data: { ...input, authorizationId: authId, codeId: code.id, createdById: g.user.id },
  });
  await auditLog(g.user.id, "ADD_AUTHORIZATION_USAGE", "ClientAuthorizationUsage", created.id, {
    clientId,
    authorizationId: authId,
    codeId: code.id,
    cptCode: code.cptCode,
    date: input.date,
    hours: input.hours,
    billed: input.billed,
    billedAmount: input.billedAmount,
  });

  const updated = await prisma.clientAuthorization.findUniqueOrThrow({ where: { id: authId }, include: AUTH_INCLUDE });
  return NextResponse.json(serializeAuthorization(updated), { status: 201 });
}
