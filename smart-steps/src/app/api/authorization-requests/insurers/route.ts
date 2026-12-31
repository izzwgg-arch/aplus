import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { fail, failFrom, requestGuard } from "@/lib/authRequestApi";
import { cleanEmail, oneLine } from "@/lib/authRequests";

const list = () => prisma.authInsurer.findMany({ select: { id: true, name: true, email: true, isActive: true }, orderBy: { name: "asc" } });

/** The addresses requests may be sent to. Admin only. */
export async function GET() {
  const g = await requestGuard(true);
  if (g.denied) return g.denied;
  return NextResponse.json(await list());
}

/** PUT — `{ id?, name, email, isActive }`: adds one, or changes the one with that id. */
export async function PUT(req: Request) {
  const g = await requestGuard(true);
  if (g.denied) return g.denied;
  try {
    const b = (await req.json()) as Record<string, unknown>;
    const name = oneLine(b.name, 120);
    const email = cleanEmail(b.email);
    if (!name) return fail("Enter the insurance company's name.");
    if (!email) return fail("Enter one valid email address.");
    const data = { name, email, isActive: b.isActive !== false };
    const saved = typeof b.id === "string" && b.id
      ? await prisma.authInsurer.update({ where: { id: b.id }, data })
      : await prisma.authInsurer.create({ data });
    await auditLog(g.user.id, "UPDATE_AUTHORIZATION_INSURER", "AuthInsurer", saved.id, data);
    return NextResponse.json(await list());
  } catch (e) {
    return failFrom(e, "authorization-requests/insurers");
  }
}
