import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { AUTH_INCLUDE, badRequest, guard, parseAuthorizationBody, serializeAuthorization } from "@/lib/authorizationApi";

type Params = { params: Promise<{ clientId: string; authId: string }> };

const codeName = (c: { cptCode: string | null; serviceType: string | null }) => c.cptCode || c.serviceType || "A code";

/**
 * Edit an authorization. A body of just `{ isActive }` deactivates or
 * reactivates it; any other body is the full edit form (period, auth #,
 * notes and the whole list of codes) and is re-validated. Codes sent with an
 * id are updated, codes without one are added, and codes left out are
 * removed — unless hours were added by hand under them, which would silently
 * vanish with the code.
 */
export async function PATCH(req: Request, { params }: Params) {
  const { clientId, authId } = await params;
  const g = await guard("edit", { clientId });
  if (g.denied) return g.denied;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return badRequest("Invalid request.");
  const existing = await prisma.clientAuthorization.findFirst({
    where: { id: authId, clientId },
    include: { codes: { include: { _count: { select: { usage: true } } } } },
  });
  if (!existing) return NextResponse.json({ error: "Authorization not found" }, { status: 404 });

  if (Object.keys(body).length === 1 && typeof body.isActive === "boolean") {
    const updated = await prisma.clientAuthorization.update({
      where: { id: authId },
      data: { isActive: body.isActive },
      include: AUTH_INCLUDE,
    });
    await auditLog(g.user.id, "UPDATE_AUTHORIZATION", "ClientAuthorization", authId, { clientId, isActive: body.isActive });
    return NextResponse.json(serializeAuthorization(updated));
  }

  const input = parseAuthorizationBody(body);
  if (typeof input === "string") return badRequest(input);

  const existingIds = new Set(existing.codes.map((c) => c.id));
  if (input.codes.some((c) => c.id && !existingIds.has(c.id))) {
    return badRequest("One of these codes is no longer on this authorization. Reload the page and try again.");
  }
  const keptIds = new Set(input.codes.map((c) => c.id).filter(Boolean));
  const removed = existing.codes.filter((c) => !keptIds.has(c.id));
  const blocked = removed.find((c) => c._count.usage > 0);
  if (blocked) {
    return badRequest(
      `${codeName(blocked)} has hours added by hand. Remove those entries first, or keep the code on this authorization.`,
    );
  }

  const { codes, ...header } = input;
  const updated = await prisma.$transaction(async (tx) => {
    await tx.clientAuthorization.update({ where: { id: authId }, data: header });
    if (removed.length) {
      await tx.clientAuthorizationCode.deleteMany({ where: { id: { in: removed.map((c) => c.id) }, authorizationId: authId } });
    }
    for (const { id, ...c } of codes) {
      if (id) await tx.clientAuthorizationCode.update({ where: { id }, data: c });
      else await tx.clientAuthorizationCode.create({ data: { ...c, authorizationId: authId } });
    }
    return tx.clientAuthorization.findUniqueOrThrow({ where: { id: authId }, include: AUTH_INCLUDE });
  });

  await auditLog(g.user.id, "UPDATE_AUTHORIZATION", "ClientAuthorization", authId, {
    clientId,
    startDate: header.startDate,
    endDate: header.endDate,
    authNumber: header.authNumber,
    isActive: header.isActive,
    codes: codes.map((c) => ({ id: c.id, cptCode: c.cptCode, serviceType: c.serviceType, authorizedHours: c.authorizedHours })),
    removedCodes: removed.map((c) => ({ id: c.id, cptCode: c.cptCode, authorizedHours: c.authorizedHours })),
  });
  return NextResponse.json(serializeAuthorization(updated));
}
