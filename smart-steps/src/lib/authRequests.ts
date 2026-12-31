/**
 * Authorization requests by email: the pure rules (no database, no network).
 *
 * The connected mailbox also receives ordinary mail that staff must NOT see.
 * `requestForEmail()` below is what decides that an email belongs to a request;
 * anything it does not recognise is never read further or stored.
 */

/** All files of one email together. Gmail refuses about 25 MB after encoding. */
export const MAX_TOTAL_BYTES = 15 * 1024 * 1024;
export const MAX_FILES = 10;
export const MAX_SUBJECT = 200;
export const MAX_BODY = 20000;

// 32 characters, so a random byte maps onto them evenly.
const TOKEN_CHARS = "abcdefghijkmnpqrstuvwxyz23456789";
export const TOKEN_LENGTH = 16;

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_LENGTH));
  return Array.from(bytes, (b) => TOKEN_CHARS[b % 32]).join("");
}

const EMAIL_RE = /^[^\s@<>(),;:"\\[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/** One plain address, lower-cased; null for anything else (lists included). */
export function cleanEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return v.length <= 254 && EMAIL_RE.test(v) ? v : null;
}

/** One line of text, safe for an email header. */
export function oneLine(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "";
}

/** info@x.org + token -> info+auth<token>@x.org */
export function replyAddress(address: string, token: string): string {
  const at = address.lastIndexOf("@");
  return `${address.slice(0, at)}+auth${token}${address.slice(at)}`;
}

/** Tokens in the recipient headers that are addressed to OUR mailbox. */
export function tokensInRecipients(headerText: string, address: string): string[] {
  const at = address.lastIndexOf("@");
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `(?<![a-z0-9._%+-])${esc(address.slice(0, at))}\\+auth([a-z0-9]{${TOKEN_LENGTH}})${esc(address.slice(at))}(?![a-z0-9.-])`,
    "gi",
  );
  return [...new Set([...headerText.matchAll(re)].map((m) => m[1].toLowerCase()))];
}

/** The <id@host> values in In-Reply-To / References. */
export function messageIdsIn(headerText: string): string[] {
  return [...new Set(headerText.match(/<[^<>\s]+>/g) ?? [])];
}

export type KnownRequests = {
  /** token -> request id */
  tokens: Map<string, string>;
  /** Message-ID of an email WE sent -> request id */
  sentIds: Map<string, string>;
};

/**
 * Which request an email belongs to, or null. Either it was sent to a
 * request's own reply address, or it is a reply to an email we sent (some
 * systems answer the From address instead of Reply-To).
 */
export function requestForEmail(
  headers: { recipients: string; references: string },
  address: string,
  known: KnownRequests,
): string | null {
  for (const t of tokensInRecipients(headers.recipients, address)) {
    const id = known.tokens.get(t);
    if (id) return id;
  }
  for (const m of messageIdsIn(headers.references)) {
    const id = known.sentIds.get(m);
    if (id) return id;
  }
  return null;
}

/** Shared mail services: the domain says nothing about who is writing. */
const PUBLIC_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "aol.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "verizon.net", "comcast.net",
]);

/** Same address, or the same company domain (a case worker's own address). */
export function isFromInsurer(from: string, insurerEmail: string): boolean {
  const a = from.trim().toLowerCase();
  const b = insurerEmail.trim().toLowerCase();
  if (a === b) return true;
  const domain = b.slice(b.lastIndexOf("@") + 1);
  return Boolean(domain) && !PUBLIC_DOMAINS.has(domain) && a.slice(a.lastIndexOf("@") + 1) === domain;
}

/** Where an answer may go: the person who wrote, if they are at the insurer; otherwise the listed address. */
export function answerAddress(lastFrom: string | null, insurerEmail: string): string {
  return lastFrom && isFromInsurer(lastFrom, insurerEmail) ? lastFrom.toLowerCase() : insurerEmail;
}

export function initials(name: string): string {
  return name.split(/\s+/).map((p) => p[0] ?? "").join("").toUpperCase().slice(0, 4);
}

/** The subject travels in the open more than the rest, so it has initials only. */
export function defaultSubject(clientName: string): string {
  return `ABA authorization request - ${initials(clientName)}`;
}

export function defaultBody(clientName: string, orgName: string): string {
  return [
    "Hello,",
    "",
    `Please find attached our request for authorization of ABA services for ${clientName}.`,
    "",
    "Please reply to this email with your decision, or if you need any more information.",
    "",
    "Thank you,",
    orgName,
  ].join("\n");
}

const FILE_TYPES: Record<string, { type: string; magic: number[][] }> = {
  pdf: { type: "application/pdf", magic: [[0x25, 0x50, 0x44, 0x46]] },
  png: { type: "image/png", magic: [[0x89, 0x50, 0x4e, 0x47]] },
  jpg: { type: "image/jpeg", magic: [[0xff, 0xd8, 0xff]] },
  jpeg: { type: "image/jpeg", magic: [[0xff, 0xd8, 0xff]] },
  tif: { type: "image/tiff", magic: [[0x49, 0x49, 0x2a, 0], [0x4d, 0x4d, 0, 0x2a]] },
  tiff: { type: "image/tiff", magic: [[0x49, 0x49, 0x2a, 0], [0x4d, 0x4d, 0, 0x2a]] },
  docx: { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", magic: [[0x50, 0x4b, 3, 4]] },
};

/** File name without folders or control characters. */
export function cleanFilename(name: string): string {
  const base = oneLine(name, 400).split(/[\\/]/).pop() ?? "";
  return base.replace(/[<>:"|?*]/g, "_").slice(-150) || "file";
}

/** The type to use for a file we accept (by name AND content), or null. */
export function acceptedFileType(filename: string, bytes: Uint8Array): string | null {
  const t = FILE_TYPES[filename.split(".").pop()?.toLowerCase() ?? ""];
  if (!t) return null;
  return t.magic.some((m) => m.every((b, i) => bytes[i] === b)) ? t.type : null;
}

/** Received files that may be downloaded here; the rest are opened in the mailbox by the owner. */
export function canOpenReceived(filename: string): boolean {
  return Object.hasOwn(FILE_TYPES, filename.split(".").pop()?.toLowerCase() ?? "");
}

/** Readable text from an HTML-only email. Shown as plain text, never as HTML. */
export function htmlToText(html: string): string {
  const entity: Record<string, string> = { nbsp: " ", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", amp: "&" };
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table)\s*>/gi, "\n")
    .replace(/<[^<>]*>/g, "")
    .replace(/&(nbsp|lt|gt|quot|#39|apos|amp);/g, (_, e: string) => entity[e])
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type BodyNode = {
  part?: string;
  type?: string;
  size?: number;
  disposition?: string;
  dispositionParameters?: Record<string, string>;
  parameters?: Record<string, string>;
  childNodes?: BodyNode[];
};

/** The part to read as the message, and the attached files. */
export function readStructure(root: BodyNode | undefined) {
  let text: string | null = null;
  let html: string | null = null;
  const files: { part: string; filename: string; contentType: string; size: number }[] = [];
  const walk = (n: BodyNode) => {
    const type = (n.type ?? "").toLowerCase();
    if (n.childNodes?.length && type.startsWith("multipart/")) {
      n.childNodes.forEach(walk);
      return;
    }
    // An email that is not multipart has a single unnumbered part.
    const part = n.part ?? "1";
    const name = n.dispositionParameters?.filename ?? n.parameters?.name;
    if (n.disposition?.toLowerCase() !== "attachment" && !name) {
      if (type === "text/plain") { text ??= part; return; }
      if (type === "text/html") { html ??= part; return; }
      if (n.disposition?.toLowerCase() === "inline" || !type) return;
    }
    files.push({
      part,
      filename: cleanFilename(name ?? (type === "message/rfc822" ? "attached-email.eml" : "file")),
      contentType: type || "application/octet-stream",
      size: n.size ?? 0,
    });
  };
  if (root) walk(root);
  return { text: text as string | null, html: html as string | null, files };
}
