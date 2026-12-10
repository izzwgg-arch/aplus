import { NextResponse } from "next/server";
import { requireSession } from "@/lib/session";
import { prisma } from "@/lib/db";

/**
 * The signed-in person's OWN preferences. Nobody else's: there is no user id
 * in the URL, so this can only ever read or change the caller's row, and it
 * needs no permission beyond being signed in.
 *
 * openNoteAfterGenerate — after "Generate BT Note" on a session, open the new
 * note in the editor (true) or stay on Sessions to finish it later (false).
 */
export async function GET() {
  const user = await requireSession();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { openNoteAfterGenerate: true },
  });
  return NextResponse.json({ openNoteAfterGenerate: row?.openNoteAfterGenerate ?? true });
}

export async function PATCH(req: Request) {
  const user = await requireSession();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { openNoteAfterGenerate?: unknown };
  if (typeof body.openNoteAfterGenerate !== "boolean") {
    return NextResponse.json({ error: "openNoteAfterGenerate must be true or false" }, { status: 400 });
  }

  const row = await prisma.user.update({
    where: { id: user.id },
    data: { openNoteAfterGenerate: body.openNoteAfterGenerate },
    select: { openNoteAfterGenerate: true },
  });
  return NextResponse.json(row);
}
