import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { badRequest, guard, parseAuthorizationBody, serializeAuthorization } from "@/lib/authorizationApi";

type Params = { params: Promise<{ clientId: string; authId: string }> };

async function findAuthorization(clientId: string, authId: string) {
  return prisma.clientAuthorization.findFirst({ where: { id: authId, clientId }, select: { id: true } });
}

/**
 * Edit an authorization. A body of just `{ isActive }` deactivates or
 * reactivates it; any other body is the full edit form and is re-validated.
 */
export async function PATCH(req: Request, { params }: Params) {
  const g = await guard("edit");
  if (g.denied) return g.denied;
  const { clientId, authId } = await params;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return badRequest("Invalid request.");
  if (!(await findAuthorization(clientId, authId))) {
    return NextResponse.json({ error: "Authorization not found" }, { status: 404 });
  }

  const onlyActiveFlag = Object.keys(body).length === 1 && typeof body.isActive === "boolean";
  const data = onlyActiveFlag ? { isActive: body.isActive as boolean } : parseAuthorizationBody(body);
  if (typeof data === "string") return badRequest(data);

  const updated = await prisma.clientAuthorization.update({
    where: { id: authId },
    data,
    include: { usage: true },
  });
  await auditLog(g.user.id, "UPDATE_AUTHORIZATION", "ClientAuthorization", authId, { clientId, ...data });
  return NextResponse.json(serializeAuthorization(updated));
}
