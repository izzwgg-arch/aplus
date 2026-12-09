/**
 * The goal bank: every goal the clinic has written, offered back as reusable
 * wording so nobody types (or invents) the same goal twice.
 *
 * It is the saved Goal Library templates PLUS every goal on a child's program,
 * read live — nothing is copied into the library, so a goal written for one
 * child is available for the next one immediately and the two cannot drift.
 * The child's name is taken out ("Dovid will wash…" -> "(Client) will wash…")
 * and the same goal on several children is one entry that says how many use it.
 *
 * Pure module: shared by the API (building) and the browser (searching).
 */

import { replaceClientNamePlaceholders } from "./sanitizeHtml";

export const CLIENT_PLACEHOLDER = "(Client)";
/** Entries that come from children's programs, not from a saved template. */
export const CLIENT_GOAL_ID_PREFIX = "goal:";

export type GoalBankEntry = {
  id: string;
  source: "template" | "clients";
  title: string;
  operationalDefinition: string | null;
  targetType: string;
  masteryRule: unknown;
  promptHierarchy: string[];
  baseline: string | null;
  notes: string | null;
  category: string | null;
  skillArea: string | null;
  domain: string | null;
  isActive: boolean;
  usageCount: number;
  isFavoriteForUser: boolean;
  isRecentlyUsed: boolean;
  /** Children (the viewer may open) who have this goal. */
  clients: GoalBankChild[];
};

/** `pronoun`: how this child's own goals are written, null when they do not say. */
export type GoalBankChild = { id: string; name: string; pronoun: Pronoun | null };
export type Pronoun = "he" | "she";

export type GoalBankTemplate = Omit<
  GoalBankEntry,
  "source" | "clients" | "isFavoriteForUser" | "isRecentlyUsed"
> & { isFavoriteForUser?: boolean; isRecentlyUsed?: boolean };

export type ClientGoalRow = {
  id: string;
  definition: string;
  baseline: string | null;
  notes: string | null;
  targetType: string;
  masteryRule: unknown;
  promptHierarchy: string[];
  category: string | null;
  skillArea: string | null;
  client: { id: string; name: string };
};

export function isTemplateId(id: string | null | undefined): id is string {
  return Boolean(id) && !id!.startsWith(CLIENT_GOAL_ID_PREFIX);
}

/* ─── Taking the child's name out ────────────────────────────────────────── */

/** Words that open a goal without being anybody's name. */
const NOT_A_NAME = new Set(
  ("the a an he she they it his her their client child student learner parent parents mother father mom dad " +
    "caregiver therapist staff teacher when while if given after before during upon once with without in on at by " +
    "for from to and or who that this these those will i we you each every all no not").split(" "),
);

/** Names that are also ordinary words — never swapped out mid-sentence. */
const ALSO_A_WORD = new Set(
  ("will may mark art grace hope joy rose pat bill max rich frank faith dawn june april summer green brown black " +
    "white gray grey gold silver blue red stern fried fine good long short small young strong sharp stone wood " +
    "field book cook baker page price rice bell ball day king").split(" "),
);

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function replaceWord(text: string, word: string, ignoreCase: boolean): string {
  const re = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(word).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`,
    ignoreCase ? "giu" : "gu",
  );
  return text.replace(re, CLIENT_PLACEHOLDER);
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = Math.min(up + 1, row[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return row[b.length];
}

/** "Yisroel" for "Yisrol": same first letter and about one slip per 3 letters. */
function looksLikeName(word: string, nameTokens: string[]): boolean {
  const w = word.toLowerCase();
  return nameTokens.some(
    (n) => n[0] === w[0] && editDistance(w, n) <= Math.max(1, Math.floor(Math.min(w.length, n.length) / 3)),
  );
}

const nameTokensOf = (name: string) => name.trim().split(/[\s-]+/).filter(Boolean);

/** The word(s) a goal opens with, before "will": "Dovid will…" -> "Dovid". */
function leadingSubject(text: string): string | null {
  const m = /^\s*((?:[\p{L}'’.-]+\s+){1,3}?)will\b/iu.exec(text);
  if (!m) return null;
  const subject = m[1].trim();
  return subject.split(/\s+/).some((w) => NOT_A_NAME.has(w.toLowerCase())) ? null : subject;
}

/**
 * A child's goal with the child's name swapped for "(Client)". `nicknames` are
 * extra names the same child goes by (see learnNicknames).
 */
export function genericWording(
  text: string | null | undefined,
  clientName: string,
  nicknames: string[] = [],
): string {
  let out = (text ?? "").replace(/\s+/g, " ").trim();
  if (!out) return "";
  const tokens = nameTokensOf(clientName);

  if (tokens.length > 1) {
    out = replaceWord(out, tokens.join(" "), true);
    out = replaceWord(out, [...tokens].reverse().join(" "), true);
  }
  const subject = leadingSubject(out);
  if (subject) {
    const lower = tokens.map((t) => t.toLowerCase());
    const isChild = subject
      .split(/\s+/)
      .every((w) => looksLikeName(w, lower) || nicknames.some((n) => n.toLowerCase() === w.toLowerCase()));
    if (isChild) out = out.replace(subject, CLIENT_PLACEHOLDER);
  }
  tokens.forEach((token, i) => {
    if (token.length < 3 || ALSO_A_WORD.has(token.toLowerCase())) return;
    // The first name in any capitalisation; the rest only when written as a name.
    out = replaceWord(out, token, i === 0);
  });
  for (const nick of nicknames) out = replaceWord(out, nick, false);

  const ph = escapeRegExp(CLIENT_PLACEHOLDER);
  return out.replace(new RegExp(`${ph}(?:\\s+${ph})+`, "g"), CLIENT_PLACEHOLDER);
}

/**
 * A child is often written under a name that is nowhere in their record
 * ("Izzy" for "Israel"). A word that opens two or more of ONE child's goals and
 * nobody else's is that child's everyday name; behaviours ("Aggression will…",
 * "Tantrums will…") are ruled out by their endings.
 */
export function learnNicknames(rows: ClientGoalRow[]): Map<string, string[]> {
  const bySubject = new Map<string, { word: string; count: number; clients: Set<string> }>();
  for (const row of rows) {
    const subject = leadingSubject(row.definition);
    if (!subject || /\s/.test(subject) || subject.length < 3) continue;
    const key = subject.toLowerCase();
    if (/(ing|ion|ment|iou?r|ness|ance|ence|ity|ism|s)$/.test(key) || ALSO_A_WORD.has(key)) continue;
    const seen = bySubject.get(key) ?? { word: subject, count: 0, clients: new Set<string>() };
    seen.count += 1;
    seen.clients.add(row.client.id);
    bySubject.set(key, seen);
  }
  const out = new Map<string, string[]>();
  for (const { word, count, clients } of bySubject.values()) {
    if (count < 2 || clients.size !== 1) continue;
    const id = [...clients][0];
    const proper = word[0].toUpperCase() + word.slice(1);
    out.set(id, [...(out.get(id) ?? []), ...new Set([word, proper])]);
  }
  return out;
}

/* ─── Same goal? ─────────────────────────────────────────────────────────── */

const PLACEHOLDER_RE = /\{\{\s*(?:client|client name|clientname|child|learner|student)\s*\}\}|[([]\s*(?:client|client name|clientname|child|learner|student)\s*[)\]]/gi;

const words = (text: string | null | undefined) =>
  (text ?? "")
    .replace(PLACEHOLDER_RE, " ")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const SAME_PRONOUN: Record<string, string> = {
  he: "they", she: "they", him: "them", his: "their", her: "their", hers: "their",
  himself: "themself", herself: "themself",
};

/**
 * Two goals are the same goal when only the child, he/she, punctuation or
 * spacing differ. Nothing else is folded: "will hit" and "will not hit" must
 * never meet.
 */
export function goalKey(title: string): string {
  const w = words(title).map((x) => SAME_PRONOUN[x] ?? x);
  if (w[0] === "will") w.shift();
  return w.join(" ");
}

/* ─── He / she ───────────────────────────────────────────────────────────── */

const HE = /\b(?:he|him|his|himself)\b/gi;
const SHE = /\b(?:she|her|hers|herself)\b/gi;

/** Which of he/she a text uses; null when neither or both appear. */
export function pronounIn(text: string | null | undefined): Pronoun | null {
  const he = (text ?? "").match(HE)?.length ?? 0;
  const she = (text ?? "").match(SHE)?.length ?? 0;
  return he && !she ? "he" : she && !he ? "she" : null;
}

/** Each child's pronoun, by majority of their own goals. */
function learnPronouns(rows: ClientGoalRow[]): Map<string, Pronoun> {
  const votes = new Map<string, number>();
  for (const row of rows) {
    const p = pronounIn(`${row.definition} ${row.notes ?? ""}`);
    if (p) votes.set(row.client.id, (votes.get(row.client.id) ?? 0) + (p === "he" ? 1 : -1));
  }
  return new Map([...votes].filter(([, n]) => n !== 0).map(([id, n]) => [id, n > 0 ? "he" : "she"]));
}

/** After one of these (or at the end) "her" is "him"; before anything else it is "his". */
const AFTER_OBJECT = "to|for|in|on|at|by|with|from|of|and|or|but|when|while|if|that|what|how|where|as|into|up|down|out|off|before|after|during|until|a|an|the";
const HER_OBJECT = new RegExp(`\\bher(?=\\s*(?:$|[.,;:!?)(])|\\s+(?:${AFTER_OBJECT})\\b)`, "gi");

/**
 * Rewrites he/she for another child. A text that mentions both is about two
 * people and is returned as it is.
 */
export function withPronoun(text: string, to: Pronoun): string {
  const from = pronounIn(text);
  if (!from || from === to) return text;
  const put = (re: RegExp, word: string) => (t: string) =>
    t.replace(re, (m) => (m[0] === m[0].toUpperCase() ? word[0].toUpperCase() + word.slice(1) : word));
  const steps =
    to === "she"
      ? [put(/\bhimself\b/gi, "herself"), put(/\bhe\b/gi, "she"), put(/\b(?:him|his)\b/gi, "her")]
      : [put(/\bherself\b/gi, "himself"), put(/\bshe\b/gi, "he"), put(/\bhers\b/gi, "his"), put(HER_OBJECT, "him"), put(/\bher\b/gi, "his")];
  return steps.reduce((t, step) => step(t), text);
}

/** How a child's goals in the bank are written, if they have any. */
export function childPronoun(bank: GoalBankEntry[], clientId: string): Pronoun | null {
  for (const entry of bank) {
    const child = entry.clients.find((c) => c.id === clientId);
    if (child) return child.pronoun;
  }
  return null;
}

/**
 * Library wording made ready for one child: FIRST name filled in (goals are
 * written that way) and he/she matched when the child's own goals tell which.
 */
export function wordingForChild(
  text: string | null | undefined,
  child: { name: string; pronoun: Pronoun | null },
): string {
  const named = replaceClientNamePlaceholders(text ?? "", child.name.trim().split(/\s+/)[0]);
  return child.pronoun ? withPronoun(named, child.pronoun) : named;
}

export function entryForChild(
  entry: GoalBankEntry,
  child: { name: string; pronoun: Pronoun | null },
): GoalBankEntry {
  return {
    ...entry,
    title: wordingForChild(entry.title, child),
    operationalDefinition: wordingForChild(entry.operationalDefinition ?? entry.baseline, child) || null,
  };
}

/* ─── Building ───────────────────────────────────────────────────────────── */

/** The teaching criteria only: dates and status belong to the child. */
function reusableMastery(rule: unknown): Record<string, unknown> | null {
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return null;
  const { openedDate, baselineDate, masteredDate, status, ...rest } = rule as Record<string, unknown>;
  void openedDate; void baselineDate; void masteredDate; void status;
  return Object.keys(rest).length ? rest : null;
}

/** `Target.baseline` holds either a description or a level ("Low", "20%"). */
function descriptionOf(row: ClientGoalRow): string {
  if (row.notes?.trim()) return row.notes;
  return (row.baseline ?? "").trim().length > 25 ? row.baseline! : "";
}

function mostCommon(values: (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const v of values) if (v?.trim()) counts.set(v.trim(), (counts.get(v.trim()) ?? 0) + 1);
  let best: string | null = null;
  for (const [v, n] of counts) if (best === null || n > counts.get(best)!) best = v;
  return best;
}

/**
 * Merges saved templates with children's goals (pass rows NEWEST FIRST).
 * A template wins over the same wording on a child, and an INACTIVE template
 * hides it — that is how a goal is removed from the library without touching
 * the child who has it.
 */
export function buildGoalBank(
  templates: GoalBankTemplate[],
  rows: ClientGoalRow[],
  opts: { includeInactive?: boolean } = {},
): GoalBankEntry[] {
  const nicknames = learnNicknames(rows);
  const groups = new Map<string, { row: ClientGoalRow; title: string }[]>();
  // A template saved straight off a child's goal still carries that child's name.
  const namedWording = new Map<string, ClientGoalRow>();
  for (const row of rows) {
    const title = genericWording(row.definition, row.client.name, nicknames.get(row.client.id));
    if (title !== row.definition) namedWording.set(goalKey(row.definition), row);
    const key = goalKey(title);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ row, title });
  }
  const pronouns = learnPronouns(rows);
  const clientsOf = (group: { row: ClientGoalRow }[]): GoalBankChild[] =>
    [...new Map(group.map(({ row }) => [row.client.id, row.client])).values()]
      .map((c) => ({ ...c, pronoun: pronouns.get(c.id) ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));

  const out: GoalBankEntry[] = [];
  const covered = new Set<string>();
  for (const t of templates) {
    const named = namedWording.get(goalKey(t.title));
    const generic = (text: string | null) =>
      named && text ? genericWording(text, named.client.name, nicknames.get(named.client.id)) : text;
    const title = generic(t.title)!;
    const key = goalKey(title);
    covered.add(key);
    if (!t.isActive && !opts.includeInactive) continue;
    out.push({
      ...t,
      title,
      operationalDefinition: generic(t.operationalDefinition),
      source: "template",
      isFavoriteForUser: t.isFavoriteForUser ?? false,
      isRecentlyUsed: t.isRecentlyUsed ?? false,
      clients: clientsOf(groups.get(key) ?? []),
    });
  }

  for (const [key, all] of groups) {
    if (covered.has(key)) continue;
    // On a tie the wording comes from a goal that also has a description, so the
    // two are about the same child (his/her) and belong together.
    const group = [...all].sort((x, y) => Number(Boolean(descriptionOf(y.row))) - Number(Boolean(descriptionOf(x.row))));
    const title = mostCommon(group.map((g) => g.title))!;
    const lead = group.find((g) => g.title === title)!.row;
    const described = [lead, ...group.map((g) => g.row)].find((r) => descriptionOf(r));
    const description = described
      ? genericWording(descriptionOf(described), described.client.name, nicknames.get(described.client.id))
      : "";
    const category = mostCommon(group.map((g) => g.row.category));
    out.push({
      id: `${CLIENT_GOAL_ID_PREFIX}${lead.id}`,
      source: "clients",
      title,
      // A description that only repeats the goal adds nothing.
      operationalDefinition: description && goalKey(description) !== key ? description : null,
      targetType: lead.targetType,
      masteryRule: reusableMastery(lead.masteryRule),
      promptHierarchy: lead.promptHierarchy,
      baseline: null,
      notes: null,
      category,
      skillArea: mostCommon(group.map((g) => g.row.skillArea)),
      domain: category,
      isActive: true,
      usageCount: 0,
      isFavoriteForUser: false,
      isRecentlyUsed: false,
      clients: clientsOf(group),
    });
  }
  return out;
}

/* ─── Searching ──────────────────────────────────────────────────────────── */

/** Words nearly every goal contains; they never decide a match. */
const FILLER = new Set("will learn learns be able to the a an and or of in on at for with his her their he she they is".split(" "));

/** "hand" finds "hands", "washing" finds "wash". */
function wordMatches(typed: string, word: string): boolean {
  if (word.startsWith(typed)) return true;
  return word.length >= 4 && typed.startsWith(word) && typed.length - word.length <= 3;
}

export type GoalSearchContext = {
  /** The child being typed for: their name in the box is not a search word. */
  clientName?: string;
  skillArea?: string | null;
  category?: string | null;
  limit?: number;
};

function sameLabel(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = words(a).join(" ");
  return x !== "" && x === words(b).join(" ");
}

/**
 * Goals matching what has been typed so far, best first. Words may come in any
 * order. With nothing to go on yet (empty box, or only "Dovid will") it offers
 * goals from the same skill area, then the most used ones.
 */
export function searchGoalBank(
  entries: GoalBankEntry[],
  query: string,
  ctx: GoalSearchContext = {},
): GoalBankEntry[] {
  const names = nameTokensOf(ctx.clientName ?? "").map((n) => n.toLowerCase());
  const typed = words(query);
  const search = typed.filter((w, i) => {
    if (FILLER.has(w)) return false;
    if (i < names.length && names.includes(w)) return false;
    // One short word that could be the start of the name ("Car" for Carlos) is
    // a search word only if some goal really has it.
    if (typed.length === 1 && w.length >= 2 && names.some((n) => n.startsWith(w))) {
      return entries.some((e) => words(e.title).some((t) => t.startsWith(w)));
    }
    return true;
  });

  const popularity = (e: GoalBankEntry) =>
    (e.isFavoriteForUser ? 6 : 0) + (e.isRecentlyUsed ? 2 : 0) + Math.min(e.clients.length + e.usageCount, 10) / 2;
  const context = (e: GoalBankEntry) =>
    (sameLabel(e.skillArea, ctx.skillArea) ? 4 : 0) +
    (sameLabel(e.category, ctx.category) || sameLabel(e.domain, ctx.category) ? 2 : 0);

  const scored: { entry: GoalBankEntry; hits: number; score: number }[] = [];
  for (const entry of entries) {
    if (search.length === 0) {
      scored.push({ entry, hits: 0, score: context(entry) * 10 + popularity(entry) });
      continue;
    }
    const title = words(entry.title);
    const rest = words([entry.operationalDefinition, entry.skillArea, entry.category, entry.domain, entry.notes].filter(Boolean).join(" "));
    let hits = 0;
    let score = 0;
    for (const w of search) {
      if (title.some((t) => wordMatches(w, t))) { hits += 1; score += 10; }
      else if (rest.some((t) => wordMatches(w, t))) { hits += 1; score += 3; }
    }
    if (hits === 0) continue;
    if (goalKey(entry.title).startsWith(goalKey(query))) score += 15;
    scored.push({ entry, hits, score: score + context(entry) + popularity(entry) });
  }

  const full = scored.filter((s) => s.hits === search.length);
  // Someone part-way through a long sentence still wants the near ones.
  const near = search.length >= 3 ? scored.filter((s) => s.hits < search.length && s.hits / search.length >= 0.6) : [];
  const byScore = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    b.score - a.score || a.entry.title.localeCompare(b.entry.title);
  return [...full.sort(byScore), ...near.sort(byScore)].map((s) => s.entry).slice(0, ctx.limit);
}
