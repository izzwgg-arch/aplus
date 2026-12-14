/**
 * Progress report, one row per GOAL (Target): how many trials it got in the
 * report period, how it scored, and where it stands now.
 *
 * Pure — the reports API loads the rows and this turns them into the table.
 * Every figure comes from a trial row; nothing is estimated.
 */
import { clinicDayKey } from "./clinicTime";

export const PHASE_LABEL: Record<string, string> = {
  NEW: "New",
  BASELINE: "Baseline",
  ACQUISITION: "In Treatment",
  FLUENCY: "Fluency",
  MAINTENANCE: "Maintenance",
  GENERALIZATION: "Generalization",
  MASTERED: "Mastered",
};

export function phaseLabel(phase: string): string {
  return PHASE_LABEL[phase] ?? phase.charAt(0) + phase.slice(1).toLowerCase();
}

export type GoalReportTarget = {
  id: string;
  definition: string;
  phase: string;
  isActive: boolean;
  dateMastered: Date | null;
  masteryRule: unknown;
  category: string | null;
  skillArea: string | null;
};

export type GoalReportTrial = {
  targetId: string;
  result: string;
  sessionId: string;
  sessionStartedAt: Date;
};

export type Trend = "up" | "down" | "steady";

export type GoalProgressRow = {
  targetId: string;
  goal: string;
  category: string;
  skillArea: string;
  phase: string;
  phaseLabel: string;
  isActive: boolean;
  trials: number;
  correct: number;
  prompted: number;
  incorrect: number;
  noResponse: number;
  /** Correct ÷ trials, whole percent; null when the goal had no trials. */
  pctCorrect: number | null;
  sessions: number;
  firstDate: string | null;
  lastDate: string | null;
  lastSessionPct: number | null;
  /** Average of the last (up to) three sessions. */
  recentPct: number | null;
  trend: Trend | null;
  masteryPct: number;
  masterySessions: number;
  /** Latest sessions in a row at or above masteryPct. */
  sessionsAtCriterion: number;
  dateMastered: string | null;
  /** Plain-English "where the goal is up to". */
  status: string;
};

export type GoalProgressReport = {
  rows: GoalProgressRow[];
  totals: {
    trials: number;
    correct: number;
    pct: number;
    goals: number;
    goalsWithData: number;
    mastered: number;
    nearMastery: number;
  };
};

const UNCATEGORIZED = "Uncategorized";
const NO_SKILL_AREA = "—";

/** The goal's mastery criterion, whichever key spelling the row carries. */
export function masteryCriterion(rule: unknown): { pct: number; sessions: number } {
  const r = rule && typeof rule === "object" && !Array.isArray(rule) ? (rule as Record<string, unknown>) : {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
  const pct = num(r.thresholdPct) ?? num(r.percentage) ?? num(r.masteryPct) ?? 80;
  const sessions = num(r.consecutiveSessions) ?? 3;
  return {
    pct: Math.min(100, Math.max(1, Math.round(pct))),
    sessions: Math.min(20, Math.max(1, Math.round(sessions))),
  };
}

function bucket(result: string): "correct" | "prompted" | "incorrect" | "noResponse" | "skip" {
  switch (result) {
    case "CORRECT":
    case "INDEPENDENT":
      return "correct";
    case "PROMPTED":
      return "prompted";
    case "INCORRECT":
      return "incorrect";
    case "SKIP":
      return "skip";
    default:
      return "noResponse"; // NR, NO_RESPONSE, anything unknown
  }
}

const pctOf = (correct: number, total: number) => (total > 0 ? Math.round((correct / total) * 100) : null);

function fmtDay(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function buildGoalProgressReport(targets: GoalReportTarget[], trials: GoalReportTrial[]): GoalProgressReport {
  // targetId -> sessionId -> { start, correct, total }
  const perTarget = new Map<string, { correct: number; prompted: number; incorrect: number; noResponse: number; sessions: Map<string, { start: Date; correct: number; total: number }> }>();
  for (const t of trials) {
    const b = bucket(t.result);
    if (b === "skip") continue;
    let agg = perTarget.get(t.targetId);
    if (!agg) {
      agg = { correct: 0, prompted: 0, incorrect: 0, noResponse: 0, sessions: new Map() };
      perTarget.set(t.targetId, agg);
    }
    agg[b]++;
    let s = agg.sessions.get(t.sessionId);
    if (!s) {
      s = { start: t.sessionStartedAt, correct: 0, total: 0 };
      agg.sessions.set(t.sessionId, s);
    }
    s.total++;
    if (b === "correct") s.correct++;
  }

  const rows: GoalProgressRow[] = [];
  for (const target of targets) {
    const agg = perTarget.get(target.id);
    // Inactive (deleted) goals appear only when they still have data in the period.
    if (!target.isActive && !agg) continue;

    const { pct: masteryPct, sessions: masterySessions } = masteryCriterion(target.masteryRule);
    const correct = agg?.correct ?? 0;
    const prompted = agg?.prompted ?? 0;
    const incorrect = agg?.incorrect ?? 0;
    const noResponse = agg?.noResponse ?? 0;
    const total = correct + prompted + incorrect + noResponse;

    const sessions = agg ? [...agg.sessions.values()].sort((a, b) => a.start.getTime() - b.start.getTime()) : [];
    const sessionPcts = sessions.map((s) => pctOf(s.correct, s.total) ?? 0);
    const lastSessionPct = sessionPcts.length ? sessionPcts[sessionPcts.length - 1] : null;
    const recent = sessionPcts.slice(-3);
    const recentPct = recent.length ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length) : null;

    let trend: Trend | null = null;
    if (sessionPcts.length >= 2) {
      const half = Math.min(3, Math.floor(sessionPcts.length / 2));
      const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      const diff = avg(sessionPcts.slice(-half)) - avg(sessionPcts.slice(0, half));
      trend = diff >= 10 ? "up" : diff <= -10 ? "down" : "steady";
    }

    let sessionsAtCriterion = 0;
    for (let i = sessionPcts.length - 1; i >= 0 && sessionPcts[i] >= masteryPct; i--) sessionsAtCriterion++;

    const dateMastered = target.dateMastered ? clinicDayKey(target.dateMastered) : null;
    const status = describeStatus({
      phase: target.phase,
      isActive: target.isActive,
      trials: total,
      lastSessionPct,
      sessionsAtCriterion,
      masteryPct,
      masterySessions,
      dateMastered,
    });

    rows.push({
      targetId: target.id,
      goal: target.definition,
      category: target.category?.trim() || UNCATEGORIZED,
      skillArea: target.skillArea?.trim() || NO_SKILL_AREA,
      phase: target.phase,
      phaseLabel: phaseLabel(target.phase),
      isActive: target.isActive,
      trials: total,
      correct,
      prompted,
      incorrect,
      noResponse,
      pctCorrect: pctOf(correct, total),
      sessions: sessions.length,
      firstDate: sessions.length ? clinicDayKey(sessions[0].start) : null,
      lastDate: sessions.length ? clinicDayKey(sessions[sessions.length - 1].start) : null,
      lastSessionPct,
      recentPct,
      trend,
      masteryPct,
      masterySessions,
      sessionsAtCriterion,
      dateMastered,
      status,
    });
  }

  rows.sort(
    (a, b) =>
      sortKey(a.category).localeCompare(sortKey(b.category)) ||
      sortKey(a.skillArea).localeCompare(sortKey(b.skillArea)) ||
      Number(b.trials > 0) - Number(a.trials > 0) ||
      a.goal.localeCompare(b.goal, undefined, { sensitivity: "base" }),
  );

  const trialsTotal = rows.reduce((a, r) => a + r.trials, 0);
  const correctTotal = rows.reduce((a, r) => a + r.correct, 0);
  return {
    rows,
    totals: {
      trials: trialsTotal,
      correct: correctTotal,
      pct: pctOf(correctTotal, trialsTotal) ?? 0,
      goals: rows.length,
      goalsWithData: rows.filter((r) => r.trials > 0).length,
      mastered: rows.filter((r) => r.phase === "MASTERED").length,
      nearMastery: rows.filter((r) => r.phase !== "MASTERED" && r.sessionsAtCriterion > 0).length,
    },
  };
}

/** Uncategorized / no skill area sort last. */
function sortKey(s: string): string {
  return s === UNCATEGORIZED || s === NO_SKILL_AREA ? "￿" : s.toLowerCase();
}

function describeStatus(g: {
  phase: string;
  isActive: boolean;
  trials: number;
  lastSessionPct: number | null;
  sessionsAtCriterion: number;
  masteryPct: number;
  masterySessions: number;
  dateMastered: string | null;
}): string {
  if (!g.isActive) return "Goal was removed";
  if (g.phase === "MASTERED") return g.dateMastered ? `Mastered ${fmtDay(g.dateMastered)}` : "Mastered";
  if (g.trials === 0) {
    if (g.phase === "NEW") return "Not started — no data yet";
    return "No data this period";
  }
  const label = phaseLabel(g.phase);
  if (g.sessionsAtCriterion >= g.masterySessions) {
    return `Meets mastery (${g.sessionsAtCriterion} sessions in a row at ${g.masteryPct}%+) — ready to mark mastered`;
  }
  if (g.sessionsAtCriterion > 0) {
    return `Close to mastery — ${g.sessionsAtCriterion} of ${g.masterySessions} sessions at ${g.masteryPct}%+`;
  }
  return `${label} — ${g.lastSessionPct ?? 0}% last session (goal ${g.masteryPct}%)`;
}

export const GOAL_REPORT_CSV_COLUMNS = [
  "category",
  "skillArea",
  "goal",
  "stage",
  "whereItIsUpTo",
  "trials",
  "correct",
  "prompted",
  "incorrect",
  "noResponse",
  "pctCorrect",
  "sessions",
  "lastSessionPct",
  "last3SessionsPct",
  "trend",
  "masteryCriterion",
  "firstDate",
  "lastDate",
] as const;

export function goalReportCsvRow(r: GoalProgressRow): Record<string, unknown> {
  return {
    category: r.category,
    skillArea: r.skillArea,
    goal: r.goal,
    stage: r.phaseLabel,
    whereItIsUpTo: r.status,
    trials: r.trials,
    correct: r.correct,
    prompted: r.prompted,
    incorrect: r.incorrect,
    noResponse: r.noResponse,
    pctCorrect: r.pctCorrect == null ? "" : `${r.pctCorrect}%`,
    sessions: r.sessions,
    lastSessionPct: r.lastSessionPct == null ? "" : `${r.lastSessionPct}%`,
    last3SessionsPct: r.recentPct == null ? "" : `${r.recentPct}%`,
    trend: r.trend ?? "",
    masteryCriterion: `${r.masteryPct}% for ${r.masterySessions} sessions`,
    firstDate: r.firstDate ?? "",
    lastDate: r.lastDate ?? "",
  };
}
