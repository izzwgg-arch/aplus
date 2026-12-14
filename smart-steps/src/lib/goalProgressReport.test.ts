import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGoalProgressReport, masteryCriterion, type GoalReportTarget, type GoalReportTrial } from "./goalProgressReport";
import { clinicDayStart, nextDayKey } from "./clinicTime";

const target = (id: string, extra: Partial<GoalReportTarget> = {}): GoalReportTarget => ({
  id, definition: `Goal ${id}`, phase: "ACQUISITION", isActive: true, dateMastered: null, masteryRule: null,
  category: "Language", skillArea: "Receptive", ...extra,
});

/** One session's worth of trials: `correct` of `total` correct, on day N of December 2026. */
function session(targetId: string, day: number, correct: number, total: number): GoalReportTrial[] {
  const start = new Date(`2026-12-${String(day).padStart(2, "0")}T15:00:00Z`);
  return Array.from({ length: total }, (_, i) => ({
    targetId, sessionId: `${targetId}-s${day}`, sessionStartedAt: start, result: i < correct ? "CORRECT" : "INCORRECT",
  }));
}

test("counts trials per goal, not overall only", () => {
  const r = buildGoalProgressReport(
    [target("a"), target("b")],
    [...session("a", 1, 5, 10), ...session("b", 1, 1, 4)],
  );
  const a = r.rows.find((x) => x.targetId === "a")!;
  const b = r.rows.find((x) => x.targetId === "b")!;
  assert.equal(a.trials, 10);
  assert.equal(a.pctCorrect, 50);
  assert.equal(b.trials, 4);
  assert.equal(b.pctCorrect, 25);
  assert.equal(r.totals.trials, 14);
  assert.equal(r.totals.correct, 6);
});

test("prompted, no response and skip are kept apart", () => {
  const start = new Date("2026-12-01T15:00:00Z");
  const t = (result: string): GoalReportTrial => ({ targetId: "a", sessionId: "s", sessionStartedAt: start, result });
  const [row] = buildGoalProgressReport([target("a")], [t("CORRECT"), t("PROMPTED"), t("NO_RESPONSE"), t("NR"), t("SKIP")]).rows;
  assert.equal(row.trials, 4);
  assert.equal(row.correct, 1);
  assert.equal(row.prompted, 1);
  assert.equal(row.noResponse, 2);
  assert.equal(row.pctCorrect, 25);
});

test("where the goal is up to: close to mastery, meets mastery, below", () => {
  const rule = { percentage: 80, consecutiveSessions: 3 };
  const r = buildGoalProgressReport(
    [target("close", { masteryRule: rule }), target("meets", { masteryRule: rule }), target("low", { masteryRule: rule })],
    [
      ...session("close", 1, 2, 10), ...session("close", 2, 9, 10), ...session("close", 3, 8, 10),
      ...session("meets", 1, 8, 10), ...session("meets", 2, 9, 10), ...session("meets", 3, 10, 10),
      ...session("low", 1, 8, 10), ...session("low", 2, 3, 10),
    ],
  );
  const by = (id: string) => r.rows.find((x) => x.targetId === id)!;
  assert.equal(by("close").sessionsAtCriterion, 2);
  assert.match(by("close").status, /Close to mastery — 2 of 3 sessions at 80%/);
  assert.equal(by("close").trend, "up");
  assert.match(by("meets").status, /ready to mark mastered/);
  assert.equal(by("low").lastSessionPct, 30);
  assert.equal(by("low").trend, "down");
  assert.match(by("low").status, /In Treatment — 30% last session \(goal 80%\)/);
  assert.equal(r.totals.nearMastery, 2);
});

test("goals without data are listed; removed goals only when they have data", () => {
  const r = buildGoalProgressReport(
    [
      target("new", { phase: "NEW" }),
      target("idle"),
      target("gone", { isActive: false }),
      target("goneWithData", { isActive: false }),
      target("done", { phase: "MASTERED", dateMastered: new Date("2026-11-20T17:00:00Z") }),
    ],
    session("goneWithData", 2, 1, 2),
  );
  const ids = r.rows.map((x) => x.targetId);
  assert.ok(!ids.includes("gone"));
  assert.ok(ids.includes("goneWithData"));
  const by = (id: string) => r.rows.find((x) => x.targetId === id)!;
  assert.equal(by("new").status, "Not started — no data yet");
  assert.equal(by("idle").status, "No data this period");
  assert.equal(by("done").status, "Mastered Nov 20, 2026");
  assert.equal(by("goneWithData").status, "Goal was removed");
  assert.equal(r.totals.mastered, 1);
});

test("rows are grouped by category then skill area, uncategorized last", () => {
  const r = buildGoalProgressReport(
    [target("x", { category: null, skillArea: null }), target("y", { category: "Social", skillArea: "Play" }), target("z", { category: "Adaptive", skillArea: "Hygiene" })],
    [],
  );
  assert.deepEqual(r.rows.map((x) => x.targetId), ["z", "y", "x"]);
  assert.equal(r.rows[2].category, "Uncategorized");
});

test("mastery criterion reads either key spelling", () => {
  assert.deepEqual(masteryCriterion({ thresholdPct: 90, consecutiveSessions: 2 }), { pct: 90, sessions: 2 });
  assert.deepEqual(masteryCriterion({ percentage: "70" }), { pct: 70, sessions: 3 });
  assert.deepEqual(masteryCriterion(null), { pct: 80, sessions: 3 });
});

test("report range covers the whole clinic day, DST included", () => {
  assert.equal(clinicDayStart("2026-12-14").toISOString(), "2026-12-14T05:00:00.000Z");
  assert.equal(clinicDayStart("2026-07-01").toISOString(), "2026-07-01T04:00:00.000Z");
  assert.equal(clinicDayStart("2026-03-08").toISOString(), "2026-03-08T05:00:00.000Z");
  assert.equal(clinicDayStart("2026-11-01").toISOString(), "2026-11-01T04:00:00.000Z");
  assert.equal(nextDayKey("2026-12-31"), "2027-01-01");
});
