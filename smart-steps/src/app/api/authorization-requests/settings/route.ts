import { NextResponse } from "next/server";
import { auditLog } from "@/lib/auditLogger";
import { isEncryptionConfigured } from "@/lib/crypto";
import { getMailSettings, publicSettings, saveMailSettings, syncReplies, testConnection } from "@/lib/authMail";
import { fail, failFrom, requestGuard } from "@/lib/authRequestApi";
import { cleanEmail, oneLine } from "@/lib/authRequests";

export const runtime = "nodejs";

/** Admin only. The app password is never returned. */
export async function GET() {
  const g = await requestGuard(true);
  if (g.denied) return g.denied;
  return NextResponse.json(publicSettings(await getMailSettings()));
}

export async function PUT(req: Request) {
  const g = await requestGuard(true);
  if (g.denied) return g.denied;
  try {
    const b = (await req.json()) as Record<string, unknown>;
    const address = cleanEmail(b.address);
    if (!address) return fail("Enter the email address.");
    if (address.split("@")[0].includes("+")) return fail("Enter the plain address, without a + part.");
    const appPassword = typeof b.appPassword === "string" ? b.appPassword : "";
    if (appPassword.trim() && !isEncryptionConfigured()) return fail("The server has no encryption key, so the app password cannot be stored.", 500);
    const baaConfirmed = b.baaConfirmed === true;
    // Google gives a BAA only for paid Workspace accounts.
    if (baaConfirmed && /@(gmail|googlemail)\.com$/.test(address)) return fail("A free Gmail account cannot have a HIPAA agreement (BAA). Use your business address.");
    const saved = await saveMailSettings(
      { address, senderName: oneLine(b.senderName, 100), appPassword, enabled: b.enabled === true, baaConfirmed },
      g.user.id,
    );
    await auditLog(g.user.id, "UPDATE_AUTHORIZATION_MAILBOX", "AuthMailSettings", "singleton", {
      enabled: saved.enabled, baaConfirmed, passwordChanged: Boolean(appPassword.trim()),
    });
    await syncReplies(true);
    return NextResponse.json(publicSettings(await getMailSettings()));
  } catch (e) {
    return failFrom(e, "authorization-requests/settings PUT");
  }
}

/** POST — signs in with the SAVED settings; sends nothing. */
export async function POST() {
  const g = await requestGuard(true);
  if (g.denied) return g.denied;
  try {
    await testConnection();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failFrom(e, "authorization-requests/settings test");
  }
}
