/**
 * POST /api/authorizations/read-letter — multipart, field `file`: an
 * insurance authorization letter (PDF, or a PNG/JPEG photo).
 *
 * Reads it (text PDF directly, scans by OCR — see src/lib/letterText.ts) and
 * returns what it found: period, auth/cert #, member, and the approved codes
 * with units and weekly limits (src/lib/authorizationLetter.ts). NOTHING is
 * saved: the browser fills the authorization form with the result and the
 * person reviews it before saving through the ordinary routes. The file is
 * held in memory only and its text is never logged (it is a medical record).
 *
 * Same access as changing an authorization. It touches no client record.
 */
import { NextResponse } from "next/server";
import { badRequest, guard } from "@/lib/authorizationApi";
import { MAX_LETTER_BYTES, readLetterText, sniffLetterKind } from "@/lib/letterText";
import { letterIsComplete, letterNotes, parseAuthorizationLetter } from "@/lib/authorizationLetter";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(req: Request) {
  const g = await guard("edit", "list");
  if (g.denied) return g.denied;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return badRequest("Upload the letter as a file.");
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return badRequest("Choose the insurance letter to upload.");
  if (file.size > MAX_LETTER_BYTES) return badRequest("This file is larger than 15 MB. Upload just the letter.");

  const buf = new Uint8Array(await file.arrayBuffer());
  if (!sniffLetterKind(buf)) return badRequest("Upload the letter as a PDF, or as a picture (PNG or JPEG).");

  try {
    const read = await readLetterText(buf, (text) => letterIsComplete(parseAuthorizationLetter(text)));
    const parsed = parseAuthorizationLetter(read.text);
    return NextResponse.json({
      ...parsed,
      method: read.method,
      pages: read.pages,
      ocrPages: read.ocrPages,
      notes: letterNotes(parsed, file.name.slice(0, 120)),
    });
  } catch (e) {
    console.error("[read-letter] failed:", e instanceof Error ? e.message : "unknown error");
    return NextResponse.json(
      { error: "This letter could not be read. Check that it is the insurer's letter (not password-protected) and try again, or fill the form in by hand." },
      { status: 422 },
    );
  }
}
