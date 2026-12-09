import { NextResponse } from "next/server";
import { requireSession } from "@/lib/session";
import { requirePermissionResponse } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { goalKey, searchGoalBank } from "@/lib/goalBank";
import { loadGoalBank } from "@/lib/goalBankServer";

/**
 * The goal bank: saved templates plus the goals on children this user may open
 * (see lib/goalBank.ts). `isActive=false` also returns deactivated templates.
 */
export async function GET(req: Request) {
  const user = await requireSession();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const denied = await requirePermissionResponse(user.id, "smartsteps.goal_library.view");
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q")?.trim() ?? "";
  const includeInactive = searchParams.get("isActive") === "false";

  try {
    const bank = await loadGoalBank(user.id, { includeInactive });
    return NextResponse.json(searchGoalBank(bank, q));
  } catch (err) {
    console.error("GET /api/goal-library error:", err);
    return NextResponse.json({ error: "Failed to load library" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const user = await requireSession();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const denied = await requirePermissionResponse(user.id, "smartsteps.goal_library.manage");
  if (denied) return denied;

  try {
    const body = await req.json() as {
      title?: string;
      operationalDefinition?: string | null;
      targetType?: string;
      masteryRule?: unknown;
      promptHierarchy?: string[];
      baseline?: string | null;
      notes?: string | null;
      category?: string | null;
      skillArea?: string | null;
      domain?: string | null;
      /** false = keep this wording OUT of the library (a child still has it). */
      isActive?: boolean;
      /** The wording this template was edited from, hidden when it changed. */
      replacesTitle?: string | null;
    };

    if (!body.title?.trim()) {
      return NextResponse.json({ error: "Title is required" }, { status: 400 });
    }

    const item = await prisma.targetLibraryItem.create({
      data: {
        title:                 body.title.trim(),
        operationalDefinition: body.operationalDefinition?.trim() || null,
        targetType:            body.targetType || "DISCRETE_TRIAL",
        masteryRule:           body.masteryRule ?? Prisma.JsonNull,
        promptHierarchy:       Array.isArray(body.promptHierarchy) ? body.promptHierarchy : [],
        baseline:              body.baseline?.trim() || null,
        notes:                 body.notes?.trim() || null,
        category:              body.category?.trim() || null,
        skillArea:             body.skillArea?.trim() || null,
        domain:                body.domain?.trim() || null,
        isActive:              body.isActive !== false,
        createdById:           user.id,
      },
    });

    // Rewording a goal that came from a child's program: without this the old
    // wording would stay in the library beside the new one.
    const replaced = body.replacesTitle?.trim();
    if (replaced && goalKey(replaced) !== goalKey(item.title)) {
      await prisma.targetLibraryItem.create({
        data: { title: replaced, targetType: item.targetType, category: item.category, skillArea: item.skillArea, isActive: false, createdById: user.id },
      });
    }

    return NextResponse.json(item, { status: 201 });
  } catch (err) {
    console.error("POST /api/goal-library error:", err);
    return NextResponse.json({ error: "Failed to create library item" }, { status: 500 });
  }
}
