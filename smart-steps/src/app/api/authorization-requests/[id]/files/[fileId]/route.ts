import { prisma } from "@/lib/db";
import { auditLog } from "@/lib/auditLogger";
import { readReceivedFile } from "@/lib/authMail";
import { fail, failFrom, inScope, requestGuard } from "@/lib/authRequestApi";
import { acceptedFileType, canOpenReceived } from "@/lib/authRequests";

export const runtime = "nodejs";
export const maxDuration = 120;

/** GET — downloads a file the insurer attached, straight from the mailbox. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const g = await requestGuard();
  if (g.denied) return g.denied;
  const { id, fileId } = await params;
  try {
    const file = await prisma.authRequestFile.findFirst({
      where: { id: fileId, message: { requestId: id, direction: "IN" } },
      include: { message: { include: { request: { select: { clientId: true } } } } },
    });
    if (!file?.part || !inScope(g.clientIds, file.message.request.clientId)) return fail("Not found", 404);
    if (!canOpenReceived(file.filename)) return fail("This type of file cannot be opened here.", 415);
    const bytes = await readReceivedFile(file.message, file.part);
    const type = acceptedFileType(file.filename, bytes);
    if (!type) return fail("This file is not what its name says, so it was not opened.", 415);
    await auditLog(g.user.id, "OPEN_AUTHORIZATION_REPLY_FILE", "AuthRequest", id, { fileId });
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": type,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return failFrom(e, "authorization-requests file");
  }
}
