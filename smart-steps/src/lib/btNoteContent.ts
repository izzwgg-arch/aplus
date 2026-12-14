/**
 * The text of a generated BT session note, built from FACTS.
 *
 * `renderBtNoteContent()` is the one renderer: the generate-note route feeds
 * it facts from the database, and `scripts/shortenOldBtNotes.ts` feeds it facts
 * READ BACK out of an older, longer generated note (`parseLegacyBtNote()`), so
 * an old note is shortened without a single number changing — the old text is
 * the record, the current database is never consulted for it.
 *
 * Phrasing varies per note through ./btNoteVoice, seeded from the session id.
 *
 * Generated BT notes carry NO Recommendations and NO Next Session Focus
 * (removed 2026-12-14 at the clinic's request: they were the same generic
 * lines on every note). `isGeneratedRecOrNextText()` recognises what the
 * generators used to write there, so it can be cleared from existing notes
 * while anything a person typed is kept.
 */
import {
  openingSentence,
  dataSentence,
  noDataSentence,
  addedOnlySentence,
  behaviorSentence,
  noBehaviorSentence,
} from "./btNoteVoice";

export type BtGoalFact = {
  title:    string;
  category: string | null;
  trials:   number;
  pct:      number;
  /** Prompt-level description, e.g. "independent responding" or "verbal (3×)". */
  prompts:  string;
  mastered: boolean;
  /** Per-trial notes, already joined. Empty when none. */
  notes:    string;
};

export type BtAddedFact = {
  title:    string;
  category: string | null;
  note:     string;
};

export type BtNoteFacts = {
  clientName:   string;
  providerName: string;
  dateStr:      string;
  modeLabel:    string;
  goals:        BtGoalFact[];
  added:        BtAddedFact[];
  totalTrials:  number;
  overallPct:   number;
  /** `counts` like "2 aggression, 1 elopement"; null when none was recorded. */
  behavior:     { counts: string; abc: number } | null;
};

const cat = (c: string | null) => (c ? ` (${c})` : "");

export function renderBtNoteContent(seed: number, f: BtNoteFacts): string {
  const summary = [
    openingSentence(seed, {
      clientName:   f.clientName,
      modeLabel:    f.modeLabel,
      dateStr:      f.dateStr,
      providerName: f.providerName,
    }),
    f.totalTrials > 0
      ? dataSentence(seed, { totalTrials: f.totalTrials, goalCount: f.goals.length, overallPct: f.overallPct })
      : noDataSentence(seed),
    f.added.length > 0 ? addedOnlySentence(seed, f.added.length) : "",
  ].filter(Boolean).join(" ");

  const goalLines: string[] = [];
  for (const g of f.goals) {
    goalLines.push(
      `  • ${g.title}${cat(g.category)}: ${g.trials} trial${g.trials !== 1 ? "s" : ""}, ${g.pct}%, ${g.prompts}.` +
      `${g.mastered ? " Mastery criteria met." : ""}${g.notes ? ` ${g.notes}.` : ""}`
    );
  }
  for (const a of f.added) {
    goalLines.push(`  • ${a.title}${cat(a.category)}: addressed, no data.${a.note ? ` ${a.note}` : ""}`);
  }

  const behaviorLine = f.behavior
    ? behaviorSentence(seed, f.behavior.counts, f.behavior.abc)
    : noBehaviorSentence(seed, f.clientName);

  return [
    "SESSION SUMMARY",
    summary,
    "",
    "GOALS & DATA",
    goalLines.length > 0 ? goalLines.join("\n") : "  No goals recorded.",
    "",
    "BEHAVIOR",
    "  " + behaviorLine,
  ].join("\n");
}

/* ─── Reading an OLD (Aug – Oct 22, 2026) generated note back into facts ───── */

export type LegacyParse =
  | { ok: true; facts: BtNoteFacts }
  | { ok: false; reason: string };

const SUMMARY_RE = new RegExp(
  "^(?<client>.+?) participated in (?:an? )?(?<mode>.*?) ?[Aa][Bb][Aa] therapy session on " +
  "(?:[A-Z][a-z]+day, )?(?<date>[A-Z][a-z]+ \\d{1,2}, \\d{4}) with (?<provider>[^.]+)\\." +
  "(?: A total of (?<trials>\\d+) discrete trials? were administered across (?<goals>\\d+) targets?, " +
  "with an overall session accuracy of (?<pct>\\d+)%\\.| No discrete trials were recorded during this session\\.)" +
  "(?: An additional (?<added>\\d+) goals? (?:were|was) addressed during the session without formal trial data\\.)?" +
  "(?: The client demonstrated (?:strong|developing|emerging) skills across targeted areas\\.)?$",
);

const SCORED_RE =
  /^ {2}• (.+): (\d+) trials?, (\d+)% accuracy; ([^.]+)\.( Target met mastery criteria\.| \(Phase: [A-Z_]+\))?(?: Notes: (.*)\.)?$/;
const ADDED_RE = /^ {2}• (.+): addressed this session; no trial data recorded\.(?: (.*))?$/;

const BEHAVIOR_COUNT_RE = /^ {2}(\d+) (.+) behavior events? recorded\.$/;
const BEHAVIOR_ABC_RE   = /^ {2}ABC data was collected for (\d+) behavior instances?\.$/;
const BEHAVIOR_BOILERPLATE = [
  /^ {2}Behavior intervention plan procedures were implemented as written\.$/,
  /^ {2}No significant target behaviors were observed during this session\.$/,
  /^ {2}.+ demonstrated appropriate participation and engagement throughout\.$/,
  /^ {2}Reinforcement was delivered contingent on appropriate responding and task completion\.$/,
];

/* GOALS ADDRESSED is missing from the earliest (July 2026) notes. */
const HEADINGS = ["SESSION SUMMARY", "GOALS ADDRESSED", "PROGRESS", "BEHAVIORAL OBSERVATIONS"] as const;
const OPTIONAL_HEADING = "GOALS ADDRESSED";

/**
 * Strict: every line of the note must be one the old generator writes, or the
 * note is refused. A note somebody edited by hand is therefore never rewritten.
 */
export function parseLegacyBtNote(content: string): LegacyParse {
  /* Whitespace-only lines count as blank; runs of spaces inside a line are
     collapsed (early notes carry a double space where the session type was
     blank). Neither changes a fact. */
  const lines = content
    .replace(/\r\n/g, "\n").trimEnd().split("\n")
    .map((l) => (l.trim() === "" ? "" : l.replace(/(\S) {2,}/g, "$1 ")));

  const present = HEADINGS.filter((h) => h !== OPTIONAL_HEADING || lines.includes(h));
  const at = present.map((h) => lines.indexOf(h));
  if (at.some((i) => i < 0)) return { ok: false, reason: "not the old layout" };
  if (at[0] !== 0) return { ok: false, reason: "text before the summary" };
  for (let i = 1; i < at.length; i++) {
    if (at[i] <= at[i - 1]) return { ok: false, reason: "sections out of order" };
    if (lines.filter((l) => l === present[i]).length !== 1) return { ok: false, reason: "a heading appears twice" };
  }
  const section = (h: (typeof HEADINGS)[number]): string[] => {
    const k = present.indexOf(h);
    if (k < 0) return [];
    return lines.slice(at[k] + 1, k + 1 < at.length ? at[k + 1] : lines.length);
  };

  /* Summary: exactly one line, then a blank. */
  const sum = section("SESSION SUMMARY");
  if (sum.length !== 2 || sum[1] !== "") return { ok: false, reason: "summary is not one paragraph" };
  const m = SUMMARY_RE.exec(sum[0]);
  if (!m?.groups) return { ok: false, reason: "summary wording changed" };
  const g = m.groups;

  /* Goals addressed: only used to find each goal's skill area. */
  const addressed: { label: string; list: string }[] = [];
  for (const l of section("GOALS ADDRESSED")) {
    if (l === "" || l === "  No targets recorded.") continue;
    const a = /^ {2}• ([^:]+): (.+)$/.exec(l);
    if (!a) return { ok: false, reason: "goals-addressed line changed" };
    addressed.push({ label: a[1], list: a[2] });
  }
  const categoryOf = (title: string): string | null => {
    const hits = addressed.filter((x) => x.list.includes(title));
    return hits.length === 1 ? hits[0].label : null;
  };

  /* Progress. */
  const goals: BtGoalFact[] = [];
  const added: BtAddedFact[] = [];
  for (const l of section("PROGRESS")) {
    if (l === "" || l === "  No trial data recorded.") continue;
    if (/^ {2}Mastery Achieved: .+ met mastery criteria this session\.$/.test(l)) continue;
    if (/^ {2}New Targets Introduced: .+\.$/.test(l)) continue;
    const s = SCORED_RE.exec(l);
    if (s) {
      goals.push({
        title:    s[1],
        category: categoryOf(s[1]),
        trials:   Number(s[2]),
        pct:      Number(s[3]),
        prompts:  s[4],
        mastered: s[5] === " Target met mastery criteria.",
        notes:    s[6] ?? "",
      });
      continue;
    }
    const a = ADDED_RE.exec(l);
    if (a) {
      added.push({ title: a[1], category: categoryOf(a[1]), note: a[2] ?? "" });
      continue;
    }
    return { ok: false, reason: "progress line changed" };
  }

  /* Behavior. */
  const counts: string[] = [];
  let abc = 0;
  for (const l of section("BEHAVIORAL OBSERVATIONS")) {
    if (l === "") continue;
    const c = BEHAVIOR_COUNT_RE.exec(l);
    if (c) { counts.push(`${c[1]} ${c[2]}`); continue; }
    const x = BEHAVIOR_ABC_RE.exec(l);
    if (x) { abc = Number(x[1]); continue; }
    if (BEHAVIOR_BOILERPLATE.some((re) => re.test(l))) continue;
    return { ok: false, reason: "behavior line changed" };
  }

  const totalTrials = g.trials ? Number(g.trials) : 0;
  /* The numbers in the summary must agree with the goal lines, or something
     was edited and the note is left alone. */
  if (totalTrials !== goals.reduce((s, x) => s + x.trials, 0)) return { ok: false, reason: "trial totals disagree" };
  if ((g.goals ? Number(g.goals) : 0) !== goals.length) return { ok: false, reason: "goal count disagrees" };
  if ((g.added ? Number(g.added) : 0) !== added.length) return { ok: false, reason: "added-goal count disagrees" };

  return {
    ok: true,
    facts: {
      clientName:   g.client,
      providerName: g.provider,
      dateStr:      g.date,
      /* Early notes left the session type blank. */
      modeLabel:    g.mode.trim() || "therapy",
      goals,
      added,
      totalTrials,
      overallPct:   g.pct ? Number(g.pct) : 0,
      behavior:     counts.length > 0 ? { counts: counts.join(", "), abc } : null,
    },
  };
}

/* ─── Recommendations / Next Session Focus the generators used to write ───── */

const GENERATED_REC_NEXT_LINES: RegExp[] = [
  // Aug – Oct 22 generator
  /^ {2}• Continue maintenance probes for mastered targets: .+\.$/,
  /^ {2}• Review prompt hierarchy and reinforcement schedule for targets below 60% accuracy: .+\.$/,
  /^ {2}• Consider advancing mastery criteria or introducing generalization probes for high-performing targets: .+\.$/,
  /^ {2}• Continue consistent data collection across all active targets\.$/,
  /^ {2}• Implement behavior intervention plan procedures with fidelity\.$/,
  /^ {2}• Collect trial data for goals addressed without data this session: .+\.$/,
  /^ {2}• Continue acquisition targets: .+\.$/,
  /^ {2}• Continue baseline data collection for newly introduced goals\.$/,
  /^ {2}• Adjust teaching procedures for targets where accuracy is below 60%\.$/,
  /^ {2}• Identify new skill targets to replace mastered goals as clinically appropriate\.$/,
  /^ {2}• Continue implementation of current treatment plan\.$/,
  // Oct 22 – Dec 14 generator
  /^ {2}• Review prompting and reinforcement below 60%: .+\.$/,
  /^ {2}• Consider advancing or probing generalization at or above 80%: .+\.$/,
  /^ {2}• Begin maintenance probes: .+\.$/,
  /^ {2}• Continue the current treatment plan as written\.$/,
  /^ {2}• Collect data on: .+\.$/,
  /^ {2}• Adjust teaching procedures for targets below 60%\.$/,
  /^ {2}• Continue baseline data collection on newly introduced goals\.$/,
  /^ {2}• Identify replacement targets for mastered goals\.$/,
  /^ {2}• Continue implementation of the current treatment plan\.$/,
];

/** True when EVERY line is one a generator wrote, i.e. nobody typed in it. */
export function isGeneratedRecOrNextText(text: string): boolean {
  const lines = text.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) return true;
  return lines.every((l) => GENERATED_REC_NEXT_LINES.some((re) => re.test(l)));
}
