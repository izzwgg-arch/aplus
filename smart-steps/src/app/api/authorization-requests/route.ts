import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { getMailSettings, sendRequestEmail, sendingBlocked, syncReplies } from "@/lib/authMail";
import { REQUEST_INCLUDE, fail, failFrom, inScope, namesOf, readSendForm, requestGuard, scopeWhere, summary } from "@/lib/authRequestApi";
import { defaultBody, defaultSubject, newToken } from "@/lib/authRequests";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * GET — the requests this person may see, newest activity first, plus what the
 * send form needs. `?clientId=` for one child; `?check=1` looks for replies now.
 */
export async function GET(req: Request) {
  const g = await requestGuard();
  if (g.denied) return g.denied;
  const url = new URL(req.url);
  const clientId = url.searchParams.get("clientId");
  if (clientId && !inScope(g.clientIds, clientId)) return fail("Forbidden", 403);
  try {
    await syncReplies(url.searchParams.get("check") === "1");
    const [settings, requests, clients, insurers, org] = await Promise.all([
      getMailSettings(),
      prisma.authRequest.findMany({ where: clientId ? { clientId } : scopeWhere(g.clientIds), include: REQUEST_INCLUDE }),
      prisma.client.findMany({
        where: { isArchived: false, ...(g.clientIds === "ALL" ? {} : { id: { in: g.clientIds } }) },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.authInsurer.findMany({ where: { isActive: true }, select: { id: true, name: true, email: true }, orderBy: { name: "asc" } }),
      prisma.organizationSettings.findUnique({ where: { id: "singleton" }, select: { orgName: true } }),
    ]);
    const names = await namesOf(requests.map((r) => r.createdById));
    const sender = settings.senderName || org?.orgName || "";
    return NextResponse.json({
      isAdmin: g.isAdmin,
      blocked: sendingBlocked(settings),
      from: settings.address ?? "",
      lastSyncAt: settings.lastSyncAt?.toISOString() ?? null,
      lastSyncError: settings.lastSyncError,
      toReview: g.isAdmin ? await prisma.authMailReview.count({ where: { status: "PENDING" } }) : 0,
      clients: clients.map((c) => ({ ...c, subject: defaultSubject(c.name), text: defaultBody(c.name, sender) })),
      insurers,
      requests: requests.map((r) => summary(r, names)).sort((a, b) => b.lastAt.localeCompare(a.lastAt)),
    });
  } catch (e) {
    return failFrom(e, "authorization-requests GET");
  }
}

/** POST (multipart) — sends a new request: clientId, insurerId, subject, text, sendKey, files. */
export async function POST(req: Request) {
  const g = await requestGuard();
  if (g.denied) return g.denied;
  const f = await readSendForm(req, true);
  if (typeof f === "string") return fail(f);
  const clientId = String(f.form.get("clientId") ?? "");
  if (!clientId) return fail("Choose a child.");
  if (!inScope(g.clientIds, clientId)) return fail("Forbidden", 403);

  try {
    let settings = await getMailSettings();
    const blocked = sendingBlocked(settings);
    if (blocked) return fail(blocked, 409);
    // Replies are collected from the first check onwards, so make it before
    // the first request goes out.
    if (!settings.uidValidity) {
      await syncReplies(true);
      settings = await getMailSettings();
      if (!settings.uidValidity) return fail("The mailbox could not be read, so replies would be missed. Nothing was sent. Ask an admin to test the connection.", 502);
    }
    const [client, insurer, used] = await Promise.all([
      prisma.client.findFirst({ where: { id: clientId, isArchived: false }, select: { id: true } }),
      // Only addresses on the admin's list, never one from the browser.
      prisma.authInsurer.findFirst({ where: { id: String(f.form.get("insurerId") ?? ""), isActive: true } }),
      prisma.authRequestMessage.findUnique({ where: { sendKey: f.sendKey }, select: { id: true } }),
    ]);
    if (!client) return fail("Choose a child.");
    if (!insurer) return fail("Choose an insurance company from the list.");
    if (used) return fail("This was already sent.", 409);

    const request = await prisma.authRequest.create({
      data: {
        token: newToken(), clientId, insurerId: insurer.id, insurerName: insurer.name, insurerEmail: insurer.email,
        subject: f.subject, createdById: g.user.id,
      },
    });
    let sent = false;
    try {
      await sendRequestEmail({
        settings, request, to: insurer.email, subject: f.subject, text: f.text, files: f.files, sendKey: f.sendKey, userId: g.user.id,
      });
      sent = true;
    } finally {
      // Two clicks at the same instant: the second leaves an empty request behind.
      await prisma.authRequest.deleteMany({ where: { id: request.id, messages: { none: {} } } });
      await auditLog(g.user.id, "SEND_AUTHORIZATION_REQUEST", "AuthRequest", request.id, {
        clientId, insurerId: insurer.id, files: f.files.length, sent,
      });
    }
    return NextResponse.json({ id: request.id }, { status: 201 });
  } catch (e) {
    return failFrom(e, "authorization-requests POST");
  }
}
