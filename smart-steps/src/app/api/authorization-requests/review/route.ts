import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { addReviewedEmail } from "@/lib/authMail";
import { fail, failFrom, requestGuard } from "@/lib/authRequestApi";

export const runtime = "nodejs";

/** Emails from listed insurers that are not replies to a request. Admin only. */
export async function GET() {
  const g = await requestGuard(true);
  if (g.denied) return g.denied;
  return NextResponse.json(
    await prisma.authMailReview.findMany({
      where: { status: "PENDING" },
      select: { id: true, fromAddress: true, subject: true, receivedAt: true },
      orderBy: { receivedAt: "desc" },
    }),
  );
}

/** POST — `{ id, requestId }` files the email under a request; `requestId: null` leaves it out. */
export async function POST(req: Request) {
  const g = await requestGuard(true);
  if (g.denied) return g.denied;
  try {
    const b = (await req.json()) as { id?: unknown; requestId?: unknown };
    const review = await prisma.authMailReview.findUnique({ where: { id: String(b.id ?? "") } });
    if (!review || review.status !== "PENDING") return fail("This email was already handled.", 409);
    if (b.requestId !== null) {
      const request = await prisma.authRequest.findUnique({ where: { id: String(b.requestId ?? "") }, select: { id: true, insurerEmail: true } });
      if (!request) return fail("Choose a request.");
      await addReviewedEmail(review, request);
    }
    const status = b.requestId === null ? "DISMISSED" : "ADDED";
    await prisma.authMailReview.update({ where: { id: review.id }, data: { status, decidedById: g.user.id, decidedAt: new Date() } });
    await auditLog(g.user.id, "REVIEW_AUTHORIZATION_EMAIL", "AuthMailReview", review.id, { status, requestId: b.requestId });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failFrom(e, "authorization-requests/review");
  }
}
