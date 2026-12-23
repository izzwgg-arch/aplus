import { NextResponse } from "next/server";
import { requireSession } from "@/lib/session";
import { accessibleClientIds, hasAllScope, requirePermissionResponse } from "@/lib/permissions";
import { parseDob, DOB_ERROR } from "@/lib/dob";
import { auditLog } from "@/lib/auditLogger";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  const user = await requireSession();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const clientIds = await accessibleClientIds(user.id, "smartsteps.clients.view");
  // Archived clients are left out by default: every client picker in the app
  // reads this endpoint and must not offer an archived child. Only the Clients
  // page asks for them (its Archived tab), via ?includeArchived=1.
  const includeArchived = new URL(req.url).searchParams.get("includeArchived") === "1";

  try {
    const clients = await prisma.client.findMany({
      where: {
        ...(includeArchived ? {} : { isArchived: false }),
        ...(clientIds === "ALL" ? {} : { id: { in: clientIds } }),
      },
      orderBy: { updatedAt: "desc" },
      include: {
        assignments: { include: { user: { select: { name: true, role: true } } } },
        sessions: { where: { deletedAt: null }, take: 1, orderBy: { startedAt: "desc" } },
      },
    });

    const now = new Date();
    const list = clients.map((c) => {
      const birthYear = c.dob.getFullYear();
      const birthMonth = c.dob.getMonth();
      const birthDay = c.dob.getDate();
      let age = now.getFullYear() - birthYear;
      if (now.getMonth() < birthMonth || (now.getMonth() === birthMonth && now.getDate() < birthDay)) age--;

      const rbt = c.assignments.find((a) => a.role === "RBT")?.user?.name;
      const bcba = c.assignments.find((a) => a.role === "BCBA")?.user?.name;
      const lastS = c.sessions[0];
      let lastSession: string | undefined;
      if (lastS) {
        const diff = now.getTime() - lastS.startedAt.getTime();
        if (diff < 3600000) lastSession = `${Math.floor(diff / 60000)}m ago`;
        else if (diff < 86400000) lastSession = "Today";
        else lastSession = `${Math.floor(diff / 86400000)}d ago`;
      }
      return {
        id: c.id,
        name: c.name,
        photoUrl: c.photoUrl,
        dob: c.dob.toISOString().slice(0, 10),
        age,
        diagnosis: c.diagnosis,
        assignedRbt: rbt ?? undefined,
        assignedBcba: bcba ?? undefined,
        lastSession,
        progressPct: 0,
        isArchived: c.isArchived,
      };
    });
    return NextResponse.json(list);
  } catch (err) {
    console.error("GET /api/clients error:", err);
    return NextResponse.json({ error: "Failed to load clients" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const user = await requireSession();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const denied = await requirePermissionResponse(user.id, "smartsteps.clients.create");
  if (denied) return denied;

  try {
    const body = await req.json();
    const { name, dob, diagnosis, guardianName, guardianEmail, guardianPhone, address, school, insuranceId, intakeNotes } = body;

    if (!name?.trim()) return NextResponse.json({ error: "Name is required" }, { status: 400 });
    if (!dob) return NextResponse.json({ error: "Date of birth is required" }, { status: 400 });

    const dobDate = parseDob(dob);
    if (!dobDate) {
      return NextResponse.json({ error: DOB_ERROR }, { status: 400 });
    }

    const client = await prisma.client.create({
      data: {
        name: name.trim(),
        dob: dobDate,
        diagnosis: Array.isArray(diagnosis) ? diagnosis.filter(Boolean) : [],
        guardianName: guardianName?.trim() || null,
        guardianEmail: guardianEmail?.trim() || null,
        guardianPhone: guardianPhone?.trim() || null,
        address: address?.trim() || null,
        school: school?.trim() || null,
        insuranceId: insuranceId?.trim() || null,
        intakeNotes: intakeNotes?.trim() || null,
      },
    });

    // A creator whose clients.view is assigned-only (e.g. an RBT, which may
    // hold clients.create) would otherwise save a client they cannot see or
    // open: the redirect to the new client 403s and the list leaves it out,
    // so it reads as "the save failed" and gets re-entered as a duplicate.
    // Assign the new client to them so what they saved is in front of them.
    if (!(await hasAllScope(user.id, "smartsteps.clients.view"))) {
      try {
        const creator = await prisma.user.findUnique({ where: { id: user.id }, select: { role: true } });
        const assignment = await prisma.clientAssignment.upsert({
          where: { clientId_userId: { clientId: client.id, userId: user.id } },
          update: {},
          create: { clientId: client.id, userId: user.id, role: creator?.role ?? "RBT" },
        });
        await auditLog(user.id, "CLIENT_ASSIGNMENT_CREATED", "ClientAssignment", assignment.id, {
          clientId: client.id, userId: user.id, role: creator?.role ?? "RBT", reason: "auto-assigned to creator on client create",
        });
      } catch (assignErr) {
        // The client IS saved; failing the request here would read as "not
        // saved" and cause the duplicate re-entry this exists to prevent.
        console.error("POST /api/clients: auto-assign creator failed:", assignErr);
      }
    }

    return NextResponse.json(client, { status: 201 });
  } catch (err) {
    console.error("POST /api/clients error:", err);
    return NextResponse.json({ error: "Failed to create client" }, { status: 500 });
  }
}
