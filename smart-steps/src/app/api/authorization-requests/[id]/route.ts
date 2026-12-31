import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { getMailSettings, sendRequestEmail } from "@/lib/authMail";
import { REQUEST_INCLUDE, details, fail, failFrom, inScope, namesOf, readSendForm, requestGuard } from "@/lib/authRequestApi";
import { answerAddress } from "@/lib/authRequests";

export const runtime = "nodejs";
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

async function load(id: string, clientIds: "ALL" | string[]) {
  const r = await prisma.authRequest.findUnique({ where: { id }, include: REQUEST_INCLUDE });
  return r && inScope(clientIds, r.clientId) ? r : null;
}
const answerTo = (r: NonNullable<Awaited<ReturnType<typeof load>>>) =>
  answerAddress(r.messages.filter((m) => m.direction === "IN" && m.knownSender).at(-1)?.fromAddress ?? null, r.insurerEmail);

/** GET — the whole conversation. Opening it marks its replies as seen. */
export async function GET(_req: Request, { params }: Ctx) {
  const g = await requestGuard();
  if (g.denied) return g.denied;
  try {
    const r = await load((await params).id, g.clientIds);
    if (!r) return fail("Not found", 404);
    await prisma.authRequestMessage.updateMany({ where: { requestId: r.id, direction: "IN", seenAt: null }, data: { seenAt: new Date() } });
    await auditLog(g.user.id, "VIEW_AUTHORIZATION_REQUEST", "AuthRequest", r.id, { clientId: r.clientId });
    const names = await namesOf([r.createdById, ...r.messages.map((m) => m.sentById)]);
    return NextResponse.json({ ...details(r, names), answerTo: answerTo(r) });
  } catch (e) {
    return failFrom(e, "authorization-requests/[id] GET");
  }
}

/** POST (multipart) — an answer in the same conversation. Files are optional. */
export async function POST(req: Request, { params }: Ctx) {
  const g = await requestGuard();
  if (g.denied) return g.denied;
  const f = await readSendForm(req, false);
  if (typeof f === "string") return fail(f);
  try {
    const r = await load((await params).id, g.clientIds);
    if (!r) return fail("Not found", 404);
    const to = answerTo(r);
    // The page shows this address; if a newer reply changed it, look again first.
    if (f.form.get("to") !== to) return fail("A new reply just came in. Reload the conversation before answering.", 409);
    let sent = false;
    try {
      await sendRequestEmail({
        settings: await getMailSettings(), request: r, to, subject: f.subject, text: f.text, files: f.files, sendKey: f.sendKey, userId: g.user.id,
      });
      sent = true;
    } finally {
      await auditLog(g.user.id, "ANSWER_AUTHORIZATION_REQUEST", "AuthRequest", r.id, { clientId: r.clientId, files: f.files.length, sent });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failFrom(e, "authorization-requests/[id] POST");
  }
}
