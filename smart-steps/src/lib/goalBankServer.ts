import { prisma } from "@/lib/db";
import { accessibleClientIds } from "@/lib/permissions";
import { restrictedPhaseWhere } from "@/lib/targetVisibility";
import { buildGoalBank, type ClientGoalRow, type GoalBankEntry } from "@/lib/goalBank";

/**
 * Children's current goals as goal-bank rows, newest first. Mastered goals and
 * goals of archived children count (the wording is still good); deleted goals
 * and goals under a deleted skill area do not.
 */
async function loadClientGoalRows(clientIds: "ALL" | string[]): Promise<ClientGoalRow[]> {
  if (clientIds !== "ALL" && clientIds.length === 0) return [];
  const parentGoal = {
    status: { not: "ARCHIVED" as const },
    ...(clientIds === "ALL" ? {} : { clientId: { in: clientIds } }),
  };
  const parentSelect = {
    select: {
      title: true,
      domain: true,
      client: { select: { id: true, name: true } },
      program: { select: { name: true } },
    },
  };
  const targets = await prisma.target.findMany({
    where: {
      isActive: true,
      ...restrictedPhaseWhere(clientIds !== "ALL"),
      OR: [{ parentGoal }, { subGoal: { parentGoal } }],
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, definition: true, baseline: true, notes: true, targetType: true,
      masteryRule: true, promptHierarchy: true,
      parentGoal: parentSelect,
      subGoal: { select: { parentGoal: parentSelect } },
    },
  });
  return targets.flatMap((t) => {
    const parent = t.parentGoal ?? t.subGoal?.parentGoal;
    if (!parent) return [];
    return [{
      id: t.id, definition: t.definition, baseline: t.baseline, notes: t.notes,
      targetType: t.targetType, masteryRule: t.masteryRule, promptHierarchy: t.promptHierarchy,
      category: parent.program?.name ?? parent.domain,
      skillArea: parent.title,
      client: parent.client,
    }];
  });
}

/**
 * The goal bank as ONE user may see it: every saved template, plus goals from
 * the children that user can open (all of them for a BCBA/admin, only the
 * assigned ones for an RBT).
 */
export async function loadGoalBank(
  userId: string,
  opts: { includeInactive?: boolean } = {},
): Promise<GoalBankEntry[]> {
  const clientIds = await accessibleClientIds(userId, "smartsteps.goals.view");
  const [templates, rows, favorites, recent] = await Promise.all([
    // Inactive ones are always read: they hide the same wording on children.
    prisma.targetLibraryItem.findMany({ orderBy: [{ usageCount: "desc" }, { updatedAt: "desc" }] }),
    loadClientGoalRows(clientIds),
    prisma.userGoalFavorite.findMany({
      where: { userId, itemType: "GOAL", goalItemId: { not: null } },
      select: { goalItemId: true },
    }),
    prisma.goalLibraryUsage.findMany({
      where: { userId, itemType: "GOAL", goalItemId: { not: null } },
      orderBy: { usedAt: "desc" },
      take: 20,
      select: { goalItemId: true },
    }),
  ]);
  const favSet = new Set(favorites.map((f) => f.goalItemId));
  const recentSet = new Set(recent.map((r) => r.goalItemId));
  return buildGoalBank(
    templates.map((t) => ({ ...t, isFavoriteForUser: favSet.has(t.id), isRecentlyUsed: recentSet.has(t.id) })),
    rows,
    opts,
  );
}

/** Does any child's program carry this wording? (Internal check; names never leave.) */
export async function isGoalOnAnyClient(template: { title: string }): Promise<boolean> {
  const rows = await loadClientGoalRows("ALL");
  const [entry] = buildGoalBank(
    [{
      id: "check", title: template.title, operationalDefinition: null, targetType: "", masteryRule: null,
      promptHierarchy: [], baseline: null, notes: null, category: null, skillArea: null, domain: null,
      isActive: true, usageCount: 0,
    }],
    rows,
  );
  return entry.clients.length > 0;
}
