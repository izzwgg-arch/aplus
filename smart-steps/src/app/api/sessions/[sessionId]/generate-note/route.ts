import { NextResponse } from "next/server";
import { requireSession } from "@/lib/session";
import { requirePermissionResponse } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import {
  loadSessionForNote,
  summarizeSessionTargets,
  type SessionTargetSummary,
  type BehaviorRecord,
} from "@/lib/sessionNoteData";
import { voiceSeed } from "@/lib/btNoteVoice";
import { renderBtNoteContent, type BtNoteFacts } from "@/lib/btNoteContent";
import { formatClinicDate, clinicServiceDate } from "@/lib/clinicTime";

type Params = { params: Promise<{ sessionId: string }> };

/* ─── Deterministic BT Session Note Generator ───────────────────────────────
   The session query and the per-goal aggregation live in @/lib/sessionNoteData
   so this note and the BCBA service note written ABOUT the same session can
   never report different numbers. Sentence phrasing varies per session via
   @/lib/btNoteVoice, which is seeded from the session id — so two notes do not
   read identically, while regenerating one session reproduces its own text. ─────────────────────────────────────────── */

function formatPromptCodes(codes: Record<string, number>): string {
  const entries = Object.entries(codes).filter(([k]) => k !== "INDEPENDENT");
  if (entries.length === 0) return "independent responding";
  return entries
    .map(([k, v]) => `${k.replace(/_/g, " ").toLowerCase()} (${v}×)`)
    .join(", ");
}

function goalLabel(t: SessionTargetSummary): string {
  return t.parentGoalTitle ?? t.programName ?? "General Skills";
}

function generateBTNoteContent(opts: {
  sessionId:      string;
  clientName:     string;
  providerName:   string;
  sessionDate:    Date;
  mode:           string;
  sessionTargets: SessionTargetSummary[];
  behaviors:      BehaviorRecord[];
}): { title: string; content: string } {
  const { sessionId, clientName, providerName, sessionDate, mode, sessionTargets, behaviors } = opts;

  /* Only goals that actually have trials count toward the session's accuracy —
     a goal attached by hand with no data would otherwise score 0% and drag the
     whole session average down. */
  const scoredTargets = sessionTargets.filter((t) => t.trialCount > 0);
  const addedOnly     = sessionTargets.filter((t) => t.trialCount === 0);
  const totalTrials = scoredTargets.reduce((s, t) => s + t.trialCount, 0);
  const overallPct  = scoredTargets.length > 0
    ? Math.round(scoredTargets.reduce((s, t) => s + t.percentage, 0) / scoredTargets.length)
    : 0;

  /* Behavior: only what was actually recorded. */
  let behavior: BtNoteFacts["behavior"] = null;
  if (behaviors.length > 0) {
    const byType = new Map<string, number>();
    for (const b of behaviors) byType.set(b.type, (byType.get(b.type) ?? 0) + 1);
    behavior = {
      counts: Array.from(byType).map(([type, count]) => `${count} ${type.toLowerCase()}`).join(", "),
      abc:    behaviors.filter((b) => b.antecedent || b.consequence).length,
    };
  }

  const content = renderBtNoteContent(voiceSeed(sessionId), {
    clientName,
    providerName,
    // The clinic's calendar day, NOT the server's (Berlin) — see clinicTime.ts.
    dateStr:   formatClinicDate(sessionDate, { month: "long", day: "numeric", year: "numeric" }),
    modeLabel: mode === "DTT" ? "Discrete Trial Training (DTT)" : mode,
    goals: scoredTargets.map((t) => ({
      title:    t.targetTitle,
      category: goalLabel(t),
      trials:   t.trialCount,
      pct:      t.percentage,
      prompts:  formatPromptCodes(t.promptCodes),
      mastered: t.phase === "MASTERED",
      notes:    t.notes.join("; "),
    })),
    /* Goals worked on without trial data still belong in the note. */
    added: addedOnly.map((t) => ({ title: t.targetTitle, category: goalLabel(t), note: t.addedNote ?? "" })),
    totalTrials,
    overallPct,
    behavior,
  });

  /* No Recommendations / Next Session Focus: removed 2026-12-14 at the
     clinic's request — they were the same generic lines on every note. */
  return { title: `BT Session Note – ${formatClinicDate(sessionDate)}`, content };
}

/* ─── Route handler ──────────────────────────────────────────────────────── */

export async function POST(
  _req: Request,
  { params }: Params
) {
  const user = await requireSession();
  const userId = user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const denied = await requirePermissionResponse(userId, "smartsteps.notes.create");
  if (denied) return denied;

  const { sessionId } = await params;

  try {
    /* 1. Load session + related data (read-only) */
    const s = await loadSessionForNote(sessionId);

    if (!s || s.deletedAt) return NextResponse.json({ error: "Session not found" }, { status: 404 });

    /* 2. Aggregate trials by target, merging in hand-attached goals */
    const sessionTargets: SessionTargetSummary[] = summarizeSessionTargets(s);

    /* 3. Generate note text — session times are stored on the session record,
       so duration is intentionally omitted from the narrative. */
    const generated = generateBTNoteContent({
      sessionId:      s.id,
      clientName:     s.client.name,
      providerName:   s.user?.name ?? "the assigned therapist",
      sessionDate:    s.startedAt,
      mode:           s.mode,
      sessionTargets,
      behaviors:      s.behaviors,
    });

    /* 5. Save the note */
    const note = await prisma.note.create({
      data: {
        clientId:        s.client.id,
        userId,
        sessionId:       s.id,
        title:           generated.title,
        type:            "BT_SESSION",
        serviceDate:     clinicServiceDate(s.startedAt),
        providerName:    s.user?.name ?? null,
        content:         generated.content,
        isGenerated:     true,
      },
    });

    return NextResponse.json({
      note,
      clientId:  s.client.id,
      sessionId: s.id,
    }, { status: 201 });
  } catch (e) {
    console.error("POST /sessions/[sessionId]/generate-note error:", e);
    return NextResponse.json({ error: "Failed to generate note" }, { status: 500 });
  }
}
