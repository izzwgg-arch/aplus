/**
 * Shared by the /api/authorization-requests routes: who may use them, reading
 * the send form, and what is returned to the browser.
 *
 * Access: AUTH_REQUESTS_KEY (admins, and people with the staff-form switch),
 * and only for the clients that person can already see. The mailbox, the
 * insurer list and the review list are for the ADMIN role only.
 */
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession, type SessionUser } from "@/lib/session";
import { accessibleClientIds, getUserRoleKey, requirePermissionResponse } from "@/lib/permissions";
import { AUTH_REQUESTS_KEY } from "@/lib/authorizationAccess";
import { MailProblem, type OutFile } from "@/lib/authMail";
import { MAX_BODY, MAX_FILES, MAX_SUBJECT, MAX_TOTAL_BYTES, acceptedFileType, canOpenReceived, cleanFilename, oneLine } from "@/lib/authRequests";

type Guarded =
  | { denied: NextResponse; user: null; clientIds: null; isAdmin: false }
  | { denied: null; user: SessionUser; clientIds: "ALL" | string[]; isAdmin: boolean };

export async function requestGuard(adminOnly = false): Promise<Guarded> {
  const no = (denied: NextResponse): Guarded => ({ denied, user: null, clientIds: null, isAdmin: false });
  const user = await requireSession();
  if (!user) return no(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
  const denied = await requirePermissionResponse(user.id, AUTH_REQUESTS_KEY);
  if (denied) return no(denied);
  const isAdmin = (await getUserRoleKey(user.id)) === "ADMIN";
  if (adminOnly && !isAdmin) return no(NextResponse.json({ error: "Only an admin can do this." }, { status: 403 }));
  return { denied: null, user, isAdmin, clientIds: await accessibleClientIds(user.id, "smartsteps.clients.view") };
}

export const inScope = (clientIds: "ALL" | string[], clientId: string) => clientIds === "ALL" || clientIds.includes(clientId);
export const scopeWhere = (clientIds: "ALL" | string[]) => (clientIds === "ALL" ? {} : { clientId: { in: clientIds } });

export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Mail problems are written for the person; anything else stays in the log. */
export function failFrom(e: unknown, where: string) {
  if (e instanceof MailProblem) return fail(e.message, 502);
  console.error(`[${where}]`, (e as Error)?.name);
  return fail("Something went wrong. Please try again.", 500);
}

export type SendForm = { form: FormData; subject: string; text: string; sendKey: string; files: OutFile[] };

/** Reads and checks subject, message, files and the click's own key. */
export async function readSendForm(req: Request, filesRequired: boolean): Promise<SendForm | string> {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return "The files could not be uploaded. All files together may be at most 15 MB.";
  }
  const subject = oneLine(form.get("subject"), MAX_SUBJECT);
  const rawText = form.get("text");
  const text = typeof rawText === "string" ? rawText.replaceAll("\u0000", "").replace(/\r\n/g, "\n").trim() : "";
  const sendKey = oneLine(form.get("sendKey"), 60);
  if (!subject) return "Enter a subject.";
  if (!text) return "Enter a message.";
  if (text.length > MAX_BODY) return "The message is too long.";
  if (sendKey.length < 16) return "Reload the page and try again.";

  const uploads = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (filesRequired && uploads.length === 0) return "Attach at least one file.";
  if (uploads.length > MAX_FILES) return `Attach at most ${MAX_FILES} files.`;
  if (uploads.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) return "All files together may be at most 15 MB.";
  const files: OutFile[] = [];
  for (const f of uploads) {
    const content = Buffer.from(await f.arrayBuffer());
    const filename = cleanFilename(f.name);
    const contentType = acceptedFileType(filename, content);
    if (!contentType) return `"${filename}" cannot be sent. Use PDF, Word (.docx) or picture (PNG, JPG, TIF) files.`;
    files.push({ filename, contentType, content });
  }
  return { form, subject, text, sendKey, files };
}

export const REQUEST_INCLUDE = {
  client: { select: { id: true, name: true } },
  messages: { orderBy: { sentAt: "asc" as const }, include: { files: true } },
} satisfies Prisma.AuthRequestInclude;

type FullRequest = Prisma.AuthRequestGetPayload<{ include: typeof REQUEST_INCLUDE }>;

export async function namesOf(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((i): i is string => Boolean(i)))];
  const users = await prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true, email: true } });
  return new Map(users.map((u) => [u.id, u.name ?? u.email ?? "Staff"]));
}

/** One line of the list: no message text. */
export function summary(r: FullRequest, names: Map<string, string>) {
  const replies = r.messages.filter((m) => m.direction === "IN");
  const first = r.messages.find((m) => m.direction === "OUT");
  const last = r.messages.at(-1);
  return {
    id: r.id,
    client: r.client,
    insurerName: r.insurerName,
    insurerEmail: r.insurerEmail,
    subject: r.subject,
    sentBy: names.get(r.createdById) ?? "Staff",
    createdAt: r.createdAt.toISOString(),
    lastAt: (last?.sentAt ?? r.createdAt).toISOString(),
    status: first?.status ?? "FAILED",
    replies: replies.length,
    unread: replies.filter((m) => !m.seenAt).length,
    files: (first?.files ?? []).map((f) => f.filename),
  };
}

export function details(r: FullRequest, names: Map<string, string>) {
  return {
    ...summary(r, names),
    messages: r.messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      status: m.status,
      from: m.direction === "OUT" ? (m.sentById && names.get(m.sentById)) || "Staff" : m.fromAddress,
      to: m.toAddress,
      subject: m.subject,
      text: m.text,
      knownSender: m.knownSender,
      sentAt: m.sentAt.toISOString(),
      files: m.files.map((f) => ({
        id: f.id, filename: f.filename, size: f.size,
        canOpen: m.direction === "IN" && Boolean(f.part) && canOpenReceived(f.filename),
      })),
    })),
  };
}
export type RequestSummary = ReturnType<typeof summary>;
export type RequestDetails = ReturnType<typeof details>;
