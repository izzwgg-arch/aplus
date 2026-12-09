import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildGoalBank, childPronoun, entryForChild, genericWording, goalKey, isTemplateId, searchGoalBank, withPronoun,
  type ClientGoalRow, type GoalBankTemplate,
} from "./goalBank";

// Made-up children only.
const ANNA = { id: "c1", name: "Anna Testman" };
const BEN = { id: "c2", name: "Benjamin Green" };
const CARL = { id: "c3", name: "Carlos Sampleberg" };

let n = 0;
const row = (client: typeof ANNA, definition: string, extra: Partial<ClientGoalRow> = {}): ClientGoalRow => ({
  id: `t${++n}`, definition, baseline: null, notes: null, targetType: "DISCRETE_TRIAL", masteryRule: null,
  promptHierarchy: [], category: "Adaptive Behavior", skillArea: "Hygiene", client, ...extra,
});
const template = (title: string, extra: Partial<GoalBankTemplate> = {}): GoalBankTemplate => ({
  id: `lib${++n}`, title, operationalDefinition: null, targetType: "DISCRETE_TRIAL", masteryRule: null,
  promptHierarchy: [], baseline: null, notes: null, category: null, skillArea: null, domain: null,
  isActive: true, usageCount: 0, ...extra,
});

test("the child's name is taken out, possessives and misspellings included", () => {
  assert.equal(genericWording("Anna will wash her hands", ANNA.name), "(Client) will wash her hands");
  assert.equal(genericWording("anna will wash her hands", ANNA.name), "(Client) will wash her hands");
  assert.equal(genericWording("Anna Testman will sit", ANNA.name), "(Client) will sit");
  assert.equal(genericWording("When told, Anna will put away Anna's coat", ANNA.name), "When told, (Client) will put away (Client)'s coat");
  assert.equal(genericWording("Benjamen will sit", BEN.name), "(Client) will sit");
});

test("ordinary words are never mistaken for a name", () => {
  assert.equal(genericWording("Benjamin will sort green blocks", BEN.name), "(Client) will sort green blocks");
  assert.equal(genericWording("Aggression will decrease", ANNA.name), "Aggression will decrease");
  assert.equal(genericWording("Will Banana will peel a banana", "Will Banana"), "(Client) will peel a banana");
  assert.equal(genericWording("The child will wait", ANNA.name), "The child will wait");
});

test("an everyday name that is not in the record is learned", () => {
  const bank = buildGoalBank([], [row(BEN, "Jamie will wait his turn"), row(BEN, "Jamie will share a toy")]);
  assert.deepEqual(bank.map((e) => e.title).sort(), ["(Client) will share a toy", "(Client) will wait his turn"]);
});

test("behaviours that open several goals are not learned as names", () => {
  const bank = buildGoalBank([], [row(BEN, "Tantrums will decrease"), row(BEN, "Tantrums will last under a minute")]);
  assert.ok(bank.every((e) => e.title.startsWith("Tantrums")));
});

test("the same goal on several children is one entry; a negation is another goal", () => {
  const bank = buildGoalBank([], [
    row(ANNA, "Anna will wash her hands."), row(BEN, "Benjamin will wash  his hands"), row(CARL, "will wash his hands"),
    row(ANNA, "Anna will not hit"), row(BEN, "Benjamin will hit a ball"),
  ]);
  assert.equal(bank.length, 3);
  const wash = bank.find((e) => /wash/.test(e.title))!;
  assert.deepEqual(wash.clients.map((c) => c.id), ["c1", "c2", "c3"]);
  assert.equal(isTemplateId(wash.id), false);
  assert.notEqual(goalKey("Anna will not hit"), goalKey("Anna will hit"));
});

test("only reusable details are carried over", () => {
  const [e] = buildGoalBank([], [row(ANNA, "Anna will zip a coat", {
    baseline: "20%", notes: "Anna zips from bottom to top",
    masteryRule: { percentage: 90, openedDate: "2026-01-01", masteredDate: "2026-02-01", status: "mastered" },
  })]);
  assert.equal(e.baseline, null);
  assert.equal(e.operationalDefinition, "(Client) zips from bottom to top");
  assert.deepEqual(e.masteryRule, { percentage: 90 });
});

test("wording and description come from the same child", () => {
  const [e] = buildGoalBank([], [
    row(BEN, "Benjamin will zip his coat"), row(ANNA, "Anna will zip her coat", { notes: "Anna zips her coat alone" }),
  ]);
  assert.equal(e.title, "(Client) will zip her coat");
  assert.equal(e.operationalDefinition, "(Client) zips her coat alone");
});

test("a template replaces the same wording, an inactive one hides it", () => {
  const rows = [row(ANNA, "Anna will wash her hands")];
  const withTemplate = buildGoalBank([template("{{client}} will wash his hands")], rows);
  assert.equal(withTemplate.length, 1);
  assert.equal(withTemplate[0].source, "template");
  assert.equal(withTemplate[0].clients.length, 1);
  const hidden = template("(Client) will wash her hands", { isActive: false });
  assert.equal(buildGoalBank([hidden], rows).length, 0);
  assert.equal(buildGoalBank([hidden], rows, { includeInactive: true }).length, 1);
});

test("a template saved straight off a child's goal loses the child's name", () => {
  const bank = buildGoalBank([template("Anna will wash her hands")], [row(ANNA, "Anna will wash her hands")]);
  assert.deepEqual(bank.map((e) => [e.source, e.title]), [["template", "(Client) will wash her hands"]]);
});

const bank = buildGoalBank([], [
  row(ANNA, "Anna will wash her hands"), row(BEN, "Benjamin will wash his hands"),
  row(ANNA, "Anna will wash dishes", { skillArea: "Chores" }),
  row(BEN, "Benjamin will wait for his turn in a game", { category: "Social Skills", skillArea: "Play" }),
  row(BEN, "Benjamin will label colors", { category: "Language", skillArea: "Tacting" }),
]);
const titles = (q: string, ctx = {}) => searchGoalBank(bank, q, ctx).map((e) => e.title);

test("typing finds goals by any word, in any order, with the child's name ignored", () => {
  assert.deepEqual(titles("hands wash"), ["(Client) will wash her hands"]);
  assert.deepEqual(titles("Carlos will wash ha", { clientName: CARL.name }), ["(Client) will wash her hands"]);
  assert.equal(titles("was").length, 2);
  assert.equal(titles("was")[0], "(Client) will wash her hands"); // two children use it
  assert.deepEqual(titles("washing dishes"), ["(Client) will wash dishes"]);
  assert.deepEqual(titles("zebra"), []);
});

test("with only a name typed, goals from the same skill area come first", () => {
  for (const q of ["", "Car", "Carlos", "Carlos will", "Carlos will learn to"]) {
    const found = titles(q, { clientName: CARL.name, skillArea: "tacting", category: "Language" });
    assert.equal(found.length, 4, q);
    assert.equal(found[0], "(Client) will label colors", q);
  }
});

test("a long sentence that is slightly different still finds the near goal", () => {
  assert.equal(titles("wait patiently turn game")[0], "(Client) will wait for his turn in a game");
});

test("he/she is matched to the child", () => {
  assert.equal(withPronoun("Carlos will wash her hands when she is asked to", "he"), "Carlos will wash his hands when he is asked to");
  assert.equal(withPronoun("will answer when a peer greets her.", "he"), "will answer when a peer greets him.");
  assert.equal(withPronoun("will hand an item to the adult sitting with her at a table", "he"), "will hand an item to the adult sitting with him at a table");
  assert.equal(withPronoun("Her coat. She dresses herself", "he"), "His coat. He dresses himself");
  assert.equal(withPronoun("will tell his teacher what he needs and wait for her answer", "she"), "will tell his teacher what he needs and wait for her answer");
  assert.equal(withPronoun("will dress himself and zip his coat", "she"), "will dress herself and zip her coat");
  assert.equal(withPronoun("There is another theme here", "he"), "There is another theme here");
});

test("a picked goal is ready for the child; he/she is left alone when unknown", () => {
  const all = buildGoalBank([], [row(ANNA, "Anna will zip her coat", { notes: "Anna zips when she is told" }), row(CARL, "Carlos will tie his shoes")]);
  const zip = all.find((e) => /zip/.test(e.title))!;
  const forCarlos = entryForChild(zip, { name: CARL.name, pronoun: childPronoun(all, CARL.id) });
  assert.equal(forCarlos.title, "Carlos will zip his coat");
  assert.equal(forCarlos.operationalDefinition, "Carlos zips when he is told");
  assert.equal(childPronoun(all, "new-child"), null);
  assert.equal(entryForChild(zip, { name: "Dana New", pronoun: null }).title, "Dana will zip her coat");
});
