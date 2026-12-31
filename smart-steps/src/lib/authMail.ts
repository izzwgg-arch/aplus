/**
 * The connected mailbox for authorization requests: settings, sending, and
 * collecting replies.
 *
 * PRIVACY. The mailbox is the owner's ordinary inbox. To find replies we look
 * at message HEADERS only (recipients, sender, references). An email that is
 * not part of a request is dropped there and then: its text is never fetched,
 * and nothing about it is stored. One exception: an email from an insurer on
 * the list leaves its sender, subject and date in AuthMailReview, which only
 * an admin can see. The folder is opened read-only, so nothing is ever marked
 * as read, moved or deleted.
 *
 * Never log addresses, subjects, text or the password from here.
 */
import nodemailer from "nodemailer";
import { ImapFlow, type FetchMessageObject } from "imapflow";
import { Prisma, type AuthMailSettings } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decryptText, encryptText } from "@/lib/crypto";
import { normalizeAppPassword } from "@/lib/emailSettings";
import {
  htmlToText, isFromInsurer, messageIdsIn, oneLine, readStructure, replyAddress, requestForEmail,
  type BodyNode, type KnownRequests,
} from "@/lib/authRequests";

const ID = "singleton";
const SYNC_EVERY_MS = 60_000;
const MAX_TEXT = 200_000;
const MAX_FILE = 30 * 1024 * 1024;
/** Most messages whose headers are looked at in one go. */
const BATCH = 2000;

/** Google's servers, always over TLS. The variables exist for local testing. */
function server(kind: "SMTP" | "IMAP") {
  const [host, port] = (process.env[`AUTH_MAIL_${kind}`] || (kind === "SMTP" ? "smtp.gmail.com:465" : "imap.gmail.com:993")).split(":");
  return { host, port: Number(port), secure: true };
}

/** A problem that can be shown to the person as it is. */
export class MailProblem extends Error {}

export async function getMailSettings(): Promise<AuthMailSettings> {
  return prisma.authMailSettings.upsert({ where: { id: ID }, create: { id: ID }, update: {} });
}

/** What may be sent to the browser: never the password. */
export function publicSettings(s: AuthMailSettings) {
  return {
    address: s.address ?? "",
    senderName: s.senderName ?? "",
    hasPassword: Boolean(s.passwordEnc),
    enabled: s.enabled,
    baaConfirmed: Boolean(s.baaConfirmedAt),
    lastSyncAt: s.lastSyncAt?.toISOString() ?? null,
    lastSyncError: s.lastSyncError,
  };
}

/** Why nothing can be sent right now, or null. */
export function sendingBlocked(s: AuthMailSettings): string | null {
  if (!s.address || !s.passwordEnc) return "The email account is not connected yet.";
  if (!s.enabled) return "Sending is turned off.";
  if (!s.baaConfirmedAt) return "Sending is locked until an admin confirms that the HIPAA agreement (BAA) was accepted for this email account.";
  return null;
}

export async function saveMailSettings(
  input: { address: string | null; senderName: string; appPassword?: string; enabled: boolean; baaConfirmed: boolean },
  userId: string,
): Promise<AuthMailSettings> {
  const old = await getMailSettings();
  const password = normalizeAppPassword(input.appPassword);
  const newAccount = input.address !== old.address;
  const data: Prisma.AuthMailSettingsUpdateInput = {
    address: input.address,
    senderName: input.senderName || null,
    enabled: input.enabled,
    lastSyncError: null,
  };
  if (password) data.passwordEnc = encryptText(password);
  // Another account: its password, agreement and reading position do not carry over.
  if (newAccount) {
    Object.assign(data, { mailbox: null, uidValidity: null, lastUid: 0, lastSyncAt: null });
    if (!password) data.passwordEnc = null;
  }
  if (!input.baaConfirmed) Object.assign(data, { baaConfirmedAt: null, baaConfirmedById: null });
  else if (!old.baaConfirmedAt || newAccount) Object.assign(data, { baaConfirmedAt: new Date(), baaConfirmedById: userId });
  return prisma.authMailSettings.update({ where: { id: ID }, data });
}

function credentials(s: AuthMailSettings) {
  const pass = decryptText(s.passwordEnc);
  if (!s.address || !pass) throw new MailProblem("The email account is not connected yet.");
  return { user: s.address, pass };
}

function smtp(s: AuthMailSettings) {
  return nodemailer.createTransport({ ...server("SMTP"), auth: credentials(s), connectionTimeout: 20_000, socketTimeout: 60_000 });
}

function imap(s: AuthMailSettings) {
  const client = new ImapFlow({ ...server("IMAP"), auth: credentials(s), logger: false, connectionTimeout: 20_000, socketTimeout: 60_000 });
  // Without a listener a dropped connection would crash the whole app.
  client.on("error", () => {});
  return client;
}

function plainError(e: unknown): string {
  if (e instanceof MailProblem) return e.message;
  const x = e as { code?: string; authenticationFailed?: boolean };
  if (x?.code === "EAUTH" || x?.authenticationFailed) return "Google refused the app password. Create a new one and enter it again.";
  return "The email server could not be reached.";
}

/** Signs in for sending and for reading; sends nothing. */
export async function testConnection(): Promise<void> {
  const s = await getMailSettings();
  try {
    const t = smtp(s);
    try { await t.verify(); } finally { t.close(); }
    await withMailbox(s, async () => {});
  } catch (e) {
    throw new MailProblem(plainError(e));
  }
}

/* ── Sending ── */

export type OutFile = { filename: string; contentType: string; content: Buffer };

/**
 * Records the email first, then sends it, so an attempt is never invisible.
 * `sendKey` is unique: the same click twice is refused instead of sending
 * a child's records twice. Throws MailProblem when it was not sent.
 */
export async function sendRequestEmail(args: {
  settings: AuthMailSettings;
  request: { id: string; token: string };
  to: string;
  subject: string;
  text: string;
  files: OutFile[];
  sendKey: string;
  userId: string;
}): Promise<void> {
  const { settings: s, request, to, subject, text, files } = args;
  const blocked = sendingBlocked(s);
  if (blocked) throw new MailProblem(blocked);
  const address = s.address as string;
  const messageId = `<auth.${crypto.randomUUID()}@${address.split("@")[1]}>`;

  const previous = await prisma.authRequestMessage.findMany({
    where: { requestId: request.id, messageId: { not: null }, status: { in: ["SENT", "RECEIVED"] } },
    orderBy: { sentAt: "asc" },
    select: { messageId: true },
  });
  const refs = previous.map((p) => p.messageId as string).filter((id) => id.startsWith("<"));

  let row: { id: string };
  try {
    row = await prisma.authRequestMessage.create({
      data: {
        requestId: request.id, direction: "OUT", status: "SENDING", sendKey: args.sendKey, messageId,
        fromAddress: address, toAddress: to, subject, text, sentById: args.userId, sentAt: new Date(),
        files: { create: files.map((f) => ({ filename: f.filename, contentType: f.contentType, size: f.content.length })) },
      },
      select: { id: true },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new MailProblem("This was already sent.");
    throw e;
  }

  const t = smtp(s);
  // Until the server is known to accept us, a failure surely sent nothing.
  let handedOver = false;
  try {
    await t.verify();
    handedOver = true;
    await t.sendMail({
      from: s.senderName ? { name: s.senderName, address } : address,
      to,
      replyTo: replyAddress(address, request.token),
      subject,
      text,
      messageId,
      inReplyTo: refs.at(-1),
      references: refs.length ? refs : undefined,
      attachments: files.map((f) => ({ filename: f.filename, contentType: f.contentType, content: f.content })),
    });
  } catch (e) {
    // No answer from the server after that point: it may have gone out.
    const x = e as { code?: string; responseCode?: number };
    const unsure = handedOver && !x.responseCode && x.code !== "EAUTH" && x.code !== "EENVELOPE";
    await prisma.authRequestMessage.update({ where: { id: row.id }, data: { status: unsure ? "SENDING" : "FAILED" } });
    throw new MailProblem(
      unsure
        ? "The connection dropped while sending, so this email may or may not have gone out. Check the Sent folder before sending it again."
        : x.responseCode && x.code !== "EAUTH"
          ? "The email was NOT sent: the email server refused it. Check the insurer's address and the files."
          : `The email was NOT sent. ${plainError(e)}`,
    );
  } finally {
    t.close();
  }
  await prisma.authRequestMessage.update({ where: { id: row.id }, data: { status: "SENT" } });
}

/* ── Reading ── */

async function withMailbox<T>(
  s: AuthMailSettings,
  fn: (client: ImapFlow, box: { path: string; uidValidity: string; uidNext: number }) => Promise<T>,
): Promise<T> {
  const client = imap(s);
  await client.connect();
  try {
    // "All Mail" also holds what the owner archived; plain servers have only INBOX.
    const list = await client.list();
    const path = list.find((m) => m.specialUse === "\\All")?.path ?? "INBOX";
    const lock = await client.getMailboxLock(path, { readOnly: true });
    try {
      const mb = client.mailbox;
      if (!mb) throw new MailProblem("The mailbox could not be opened.");
      return await fn(client, { path, uidValidity: String(mb.uidValidity), uidNext: Number(mb.uidNext) });
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
}

const HEADERS = ["to", "cc", "delivered-to", "x-original-to", "in-reply-to", "references"];

function headerLines(raw: Buffer | undefined, names: string[]): string {
  // Unfold continuation lines first.
  const lines = (raw?.toString("utf8") ?? "").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/);
  return lines.filter((l) => names.includes(l.slice(0, l.indexOf(":")).toLowerCase())).join("\n");
}

async function readPart(client: ImapFlow, uid: number, part: string, max: number): Promise<Buffer> {
  const { content } = await client.download(String(uid), part, { uid: true, maxBytes: max + 1 });
  if (!content) throw new Error("part missing");
  const chunks: Buffer[] = [];
  for await (const c of content) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

const senderOf = (m: FetchMessageObject) => (m.envelope?.from?.[0]?.address ?? "").toLowerCase();
const idOf = (m: FetchMessageObject, uidValidity: string) =>
  messageIdsIn(m.envelope?.messageId ?? "")[0] ?? `uid:${uidValidity}:${m.uid}`;

/** Reads one email in full and files it under a request. */
async function importEmail(client: ImapFlow, m: FetchMessageObject, uidValidity: string, requestId: string, insurerEmail: string) {
  const messageId = idOf(m, uidValidity);
  const exists = await prisma.authRequestMessage.findFirst({ where: { requestId, messageId }, select: { id: true } });
  if (exists) return;

  const full = await client.fetchOne(String(m.uid), { uid: true, bodyStructure: true }, { uid: true });
  const s = readStructure(full ? (full.bodyStructure as BodyNode | undefined) : undefined);
  let text = "";
  try {
    if (s.text) text = (await readPart(client, m.uid, s.text, MAX_TEXT)).toString("utf8");
    if (!text.trim() && s.html) text = htmlToText((await readPart(client, m.uid, s.html, MAX_TEXT)).toString("utf8"));
  } catch {
    // Never lose a reply because its text is odd: list it, and say so.
    text = "(The text of this email could not be read here. Ask an admin to open it in the mailbox.)";
  }
  try {
    await prisma.authRequestMessage.create({
      data: {
        requestId, direction: "IN", status: "RECEIVED", messageId,
        fromAddress: senderOf(m), toAddress: "", subject: oneLine(m.envelope?.subject, 300),
        text: text.replaceAll("\u0000", "").replace(/\r\n/g, "\n").slice(0, MAX_TEXT),
        knownSender: isFromInsurer(senderOf(m), insurerEmail),
        uid: m.uid, uidValidity, sentAt: m.envelope?.date ?? new Date(),
        files: { create: s.files.map((f) => ({ ...f, filename: f.filename.replaceAll("\u0000", "") })) },
      },
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
  }
}

async function collect(s: AuthMailSettings): Promise<void> {
  const address = s.address as string;
  const [requests, sent, insurers] = await Promise.all([
    prisma.authRequest.findMany({ select: { id: true, token: true, insurerEmail: true } }),
    prisma.authRequestMessage.findMany({ where: { direction: "OUT", messageId: { not: null } }, select: { messageId: true, requestId: true } }),
    prisma.authInsurer.findMany({ select: { email: true } }),
  ]);
  const known: KnownRequests = {
    tokens: new Map(requests.map((r) => [r.token, r.id])),
    sentIds: new Map(sent.map((m) => [m.messageId as string, m.requestId])),
  };
  const insurerOf = new Map(requests.map((r) => [r.id, r.insurerEmail]));

  await withMailbox(s, async (client, box) => {
    let last = s.lastUid;
    if (s.mailbox !== box.path || s.uidValidity !== box.uidValidity) {
      // First time: start from now, old mail is never looked at. Later, when
      // the server renumbered the folder: go back to the last check.
      last = box.uidNext - 1;
      if (s.uidValidity && s.lastSyncAt) {
        const since = new Date(s.lastSyncAt.getTime() - 2 * 86_400_000);
        const found = await client.search({ since }, { uid: true });
        if (found && found.length) last = Math.min(...found) - 1;
      }
      await prisma.authMailSettings.update({ where: { id: ID }, data: { mailbox: box.path, uidValidity: box.uidValidity, lastUid: last } });
    }

    const newest = box.uidNext - 1;
    try {
      while (last < newest) {
        const end = Math.min(newest, last + BATCH);
        const batch = await client.fetchAll(`${last + 1}:${end}`, { uid: true, envelope: true, headers: HEADERS }, { uid: true });
        for (const m of batch.sort((a, b) => a.uid - b.uid)) {
          const requestId = requestForEmail(
            {
              recipients: headerLines(m.headers, ["to", "cc", "delivered-to", "x-original-to"]),
              references: headerLines(m.headers, ["in-reply-to", "references"]),
            },
            address,
            known,
          );
          const from = senderOf(m);
          const ours = known.sentIds.has(idOf(m, box.uidValidity));
          if (requestId && !ours) {
            await importEmail(client, m, box.uidValidity, requestId, insurerOf.get(requestId) ?? "");
          } else if (!ours && from !== address && insurers.some((i) => isFromInsurer(from, i.email))) {
            const messageId = idOf(m, box.uidValidity);
            await prisma.authMailReview.upsert({
              where: { messageId },
              update: {},
              create: {
                messageId, uid: m.uid, uidValidity: box.uidValidity, fromAddress: from,
                subject: oneLine(m.envelope?.subject, 300), receivedAt: m.envelope?.date ?? new Date(),
              },
            });
          }
          last = m.uid;
        }
        last = end;
      }
    } finally {
      await prisma.authMailSettings.update({ where: { id: ID }, data: { lastUid: last } });
    }
  });
}

const g = globalThis as unknown as { authMailSync?: Promise<void> };

/**
 * Collects new replies, at most once a minute unless `force`d. One at a time
 * (the app is a single process). Never throws: a problem is kept in
 * `lastSyncError`, which the page shows.
 */
export async function syncReplies(force = false): Promise<void> {
  if (g.authMailSync) return g.authMailSync;
  const run = (async () => {
    const s = await getMailSettings();
    if (!s.enabled || !s.address || !s.passwordEnc) return;
    if (!force && s.lastSyncAt && Date.now() - s.lastSyncAt.getTime() < SYNC_EVERY_MS) return;
    let lastSyncError: string | null = null;
    try {
      await collect(s);
    } catch (e) {
      lastSyncError = plainError(e);
      console.error("[auth-mail] sync failed:", (e as { code?: string })?.code ?? (e as Error)?.name);
    }
    await prisma.authMailSettings.update({ where: { id: ID }, data: { lastSyncAt: new Date(), lastSyncError } });
  })().catch((e) => console.error("[auth-mail] sync failed:", (e as Error)?.name));
  g.authMailSync = run;
  try { await run; } finally { g.authMailSync = undefined; }
}

/** Finds an email again: by number, or by Message-ID if the folder was renumbered. */
async function locate(client: ImapFlow, uidValidity: string, at: { uid: number | null; uidValidity: string | null; messageId: string | null }) {
  if (at.uid && at.uidValidity === uidValidity) return at.uid;
  if (!at.messageId?.startsWith("<")) return null;
  const found = await client.search({ header: { "message-id": at.messageId } }, { uid: true });
  return found && found.length ? found[0] : null;
}

/** A received file, read from the mailbox now; no copy is kept. */
export async function readReceivedFile(
  message: { uid: number | null; uidValidity: string | null; messageId: string | null },
  part: string,
): Promise<Buffer> {
  const s = await getMailSettings();
  try {
    return await withMailbox(s, async (client, box) => {
      const uid = await locate(client, box.uidValidity, message);
      if (!uid) throw new MailProblem("This email is no longer in the mailbox.");
      const buf = await readPart(client, uid, part, MAX_FILE);
      if (buf.length > MAX_FILE) throw new MailProblem("This file is too large to open here.");
      return buf;
    });
  } catch (e) {
    throw new MailProblem(plainError(e));
  }
}

/** Admin decision: this email from an insurer belongs to that request. */
export async function addReviewedEmail(review: { uid: number; uidValidity: string; messageId: string }, request: { id: string; insurerEmail: string }) {
  const s = await getMailSettings();
  try {
    await withMailbox(s, async (client, box) => {
      const uid = await locate(client, box.uidValidity, review);
      const m = uid ? await client.fetchOne(String(uid), { uid: true, envelope: true }, { uid: true }) : false;
      if (!m) throw new MailProblem("This email is no longer in the mailbox.");
      await importEmail(client, m, box.uidValidity, request.id, request.insurerEmail);
    });
  } catch (e) {
    throw new MailProblem(plainError(e));
  }
}
