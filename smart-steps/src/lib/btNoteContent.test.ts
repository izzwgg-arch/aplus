import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLegacyBtNote, renderBtNoteContent, isGeneratedRecOrNextText } from "./btNoteContent";
import { voiceSeed } from "./btNoteVoice";

/* Made-up child and therapist; the layout is exactly what the Aug – Oct 22
   generator wrote. */
const LEGACY = [
  "SESSION SUMMARY",
  "Dovi Test participated in a Discrete Trial Training (DTT) ABA therapy session on Wednesday, August 26, 2026 with Ann Example. A total of 9 discrete trials were administered across 2 targets, with an overall session accuracy of 48%. An additional 1 goal was addressed during the session without formal trial data. The client demonstrated emerging skills across targeted areas.",
  "",
  "GOALS ADDRESSED",
  "  • Communication Skills: Dovi will greet peers v/p, Dovi will ask for help, when stuck",
  "  • Behavior: Dovi will not hit, when told no",
  "",
  "PROGRESS",
  "  • Dovi will greet peers v/p: 2 trials, 50% accuracy; independent responding. (Phase: NEW)",
  "  • Dovi will not hit, when told no: 7 trials, 46% accuracy; verbal (3×), gestural (1×). Target met mastery criteria. Notes: tired; hungry.",
  "  • Dovi will ask for help, when stuck: addressed this session; no trial data recorded. Worked on at snack",
  "",
  "  Mastery Achieved: Dovi will not hit, when told no met mastery criteria this session.",
  "",
  "  New Targets Introduced: Dovi will greet peers v/p.",
  "",
  "BEHAVIORAL OBSERVATIONS",
  "  2 aggression behavior events recorded.",
  "  ABC data was collected for 1 behavior instance.",
  "  Behavior intervention plan procedures were implemented as written.",
  "  Reinforcement was delivered contingent on appropriate responding and task completion.",
].join("\n");

test("an old note is read back with every fact intact", () => {
  const r = parseLegacyBtNote(LEGACY);
  assert.ok(r.ok, !r.ok ? r.reason : "");
  const f = r.facts;
  assert.equal(f.clientName, "Dovi Test");
  assert.equal(f.providerName, "Ann Example");
  assert.equal(f.dateStr, "August 26, 2026");
  assert.equal(f.totalTrials, 9);
  assert.equal(f.overallPct, 48);
  assert.deepEqual(f.goals.map((g) => [g.title, g.category, g.trials, g.pct, g.mastered, g.notes]), [
    ["Dovi will greet peers v/p", "Communication Skills", 2, 50, false, ""],
    ["Dovi will not hit, when told no", "Behavior", 7, 46, true, "tired; hungry"],
  ]);
  assert.equal(f.goals[1].prompts, "verbal (3×), gestural (1×)");
  assert.deepEqual(f.added, [{ title: "Dovi will ask for help, when stuck", category: "Communication Skills", note: "Worked on at snack" }]);
  assert.deepEqual(f.behavior, { counts: "2 aggression", abc: 1 });
});

test("the shortened note keeps every number and drops the boilerplate", () => {
  const r = parseLegacyBtNote(LEGACY);
  assert.ok(r.ok);
  const out = renderBtNoteContent(voiceSeed("session-1"), r.facts);
  for (const s of ["9 trial", "48%", "2 trials, 50%", "7 trials, 46%", "verbal (3×), gestural (1×)", "Mastery criteria met", "tired; hungry", "addressed, no data. Worked on at snack", "2 aggression", "1."]) {
    assert.ok(out.includes(s), `missing "${s}" in\n${out}`);
  }
  assert.ok(!out.includes("GOALS ADDRESSED"));
  assert.ok(!out.includes("Reinforcement was delivered"));
  assert.ok(!out.includes("emerging skills"));
  assert.ok(out.length < LEGACY.length);
});

test("July notes: blank session type, no GOALS ADDRESSED, whitespace lines", () => {
  const july = LEGACY
    .replace("in a Discrete Trial Training (DTT) ABA", "in a  ABA")
    .replace(/GOALS ADDRESSED\n.*\n.*\n\n/, "")
    .replace("\n\nBEHAVIORAL", "\n  \nBEHAVIORAL");
  const r = parseLegacyBtNote(july);
  assert.ok(r.ok, !r.ok ? r.reason : "");
  assert.equal(r.facts.modeLabel, "therapy");
  assert.equal(r.facts.goals[0].category, null);
  assert.ok(renderBtNoteContent(1, r.facts).includes("2 trials, 50%"));
  assert.equal(parseLegacyBtNote(LEGACY.replace("with Ann Example.", "with Ann Example. The session lasted three hours.")).ok, false);
});

test("a hand-edited old note is refused", () => {
  assert.equal(parseLegacyBtNote(LEGACY.replace("  2 aggression", "  Mom said he slept badly.\n  2 aggression")).ok, false);
  assert.equal(parseLegacyBtNote(LEGACY.replace("A total of 9", "A total of 10")).ok, false);
  assert.equal(parseLegacyBtNote("Some free text").ok, false);
  assert.equal(parseLegacyBtNote(LEGACY + "\nExtra line typed later").ok, false);
});

test("wording differs between sessions but one session always reads the same", () => {
  const r = parseLegacyBtNote(LEGACY);
  assert.ok(r.ok);
  const texts = new Set(Array.from({ length: 40 }, (_, i) => renderBtNoteContent(voiceSeed(`s${i}`), r.facts)));
  assert.ok(texts.size >= 10, `only ${texts.size} distinct notes`);
  assert.equal(renderBtNoteContent(voiceSeed("x"), r.facts), renderBtNoteContent(voiceSeed("x"), r.facts));
});

test("generated recommendations / next steps are recognised, typed text is not", () => {
  assert.ok(isGeneratedRecOrNextText("  • Continue the current treatment plan as written."));
  assert.ok(isGeneratedRecOrNextText("  • Review prompting and reinforcement below 60%: A, B.\n  • Begin maintenance probes: C."));
  assert.ok(isGeneratedRecOrNextText("  • Continue acquisition targets: Dovi will greet peers v/p.\n  • Continue baseline data collection for newly introduced goals."));
  assert.ok(!isGeneratedRecOrNextText("  • Continue the current treatment plan as written.\nTry the new reinforcer next time."));
  assert.ok(!isGeneratedRecOrNextText("Work on greetings with mom present."));
});
