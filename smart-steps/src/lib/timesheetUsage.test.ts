import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assignServices,
  defaultServicesFor,
  exactNameMatch,
  nameSimilarity,
  normalizeServiceChoice,
  parseServiceChoice,
  resolveLink,
  servicesFor,
  suggestMatch,
  timesheetTotals,
  type FeedInvoice,
  type FeedRow,
} from "./timesheetUsage";

test("default services follow the CPT code, then the service text", () => {
  assert.deepEqual(defaultServicesFor("97153", null), ["DirectCare"]);
  assert.deepEqual(defaultServicesFor(" 97155 ", "anything"), ["Supervision"]);
  assert.deepEqual(defaultServicesFor("97156", null), ["ParentTraining"]);
  assert.deepEqual(defaultServicesFor("97151", null), ["Assessment", "TreatmentPlanning"]);
  assert.deepEqual(defaultServicesFor("97154", "Direct therapy"), []); // group code: no timesheet service
  assert.deepEqual(defaultServicesFor(null, "Supervision (BCBA)"), ["Supervision"]);
  assert.deepEqual(defaultServicesFor("", "Direct therapy (RBT)"), ["DirectCare"]);
  assert.deepEqual(defaultServicesFor(null, null), []);
});

test("service choice round-trips: auto, off, list", () => {
  assert.equal(parseServiceChoice(null), "auto");
  assert.equal(parseServiceChoice(""), "auto");
  assert.equal(parseServiceChoice("NONE"), "off");
  assert.deepEqual(parseServiceChoice("Supervision,DirectCare,Bogus,Supervision"), ["Supervision", "DirectCare"]);
  assert.equal(parseServiceChoice("Bogus"), "off");
  assert.equal(normalizeServiceChoice(""), null);
  assert.equal(normalizeServiceChoice("none"), "NONE");
  assert.equal(normalizeServiceChoice("DirectCare, Supervision"), "DirectCare,Supervision");
  assert.equal(normalizeServiceChoice(undefined), null);
  assert.deepEqual(servicesFor({ cptCode: "97153", serviceType: null, timesheetServices: null }), {
    services: ["DirectCare"],
    automatic: true,
  });
  assert.deepEqual(servicesFor({ cptCode: "97153", serviceType: null, timesheetServices: "NONE" }), {
    services: [],
    automatic: false,
  });
});

test("names: exact match ignores case, spacing and word order; suggestions catch spelling", () => {
  const list = [
    { id: "1", name: "Daniel Rosenbaum", active: true },
    { id: "2", name: "Miri Klein", active: true },
    { id: "3", name: "Ari Goldstein", active: true },
    { id: "4", name: "Eli Jacobson", active: true },
    { id: "5", name: "Tova Levy", active: true },
    { id: "6", name: "Shira Levy", active: true },
  ];
  assert.equal(exactNameMatch("tova  levy", list)?.id, "5");
  assert.equal(exactNameMatch("Levy Tova", list)?.id, "5");
  assert.equal(exactNameMatch("Miri Kline", list), null);
  assert.equal(suggestMatch("Danel Rosenbaum", list)?.id, "1");
  assert.equal(suggestMatch("Miri Kline", list)?.id, "2");
  assert.equal(suggestMatch("Ari Goldstien", list)?.id, "3");
  assert.equal(suggestMatch("Eli Jakobsen", list)?.id, "4");
  assert.equal(suggestMatch("Noam Peretz Abrams", list), null);
  assert.ok(nameSimilarity("Tova Levy", "Shira Levy") < 0.75);
});

test("links: stored link wins, then exact name, NONE never links", () => {
  const list = [
    { id: "a", name: "Miri Klein", active: true },
    { id: "b", name: "Rina Adler", active: true },
  ];
  assert.deepEqual(resolveLink({ name: "Miri Kline", timesheetClientId: "a" }, list), { client: list[0], how: "manual" });
  assert.deepEqual(resolveLink({ name: "Rina Adler", timesheetClientId: null }, list), { client: list[1], how: "name" });
  assert.deepEqual(resolveLink({ name: "Rina Adler", timesheetClientId: "NONE" }, list), { client: null, how: "off" });
  // A stored link to a child that no longer exists falls back to the name.
  assert.deepEqual(resolveLink({ name: "Rina Adler", timesheetClientId: "gone" }, list), { client: list[1], how: "name" });
  assert.deepEqual(resolveLink({ name: "Miri Kline", timesheetClientId: null }, list), { client: null, how: null });
});

test("totals: period, services and child filter; invoiced, paid, not invoiced", () => {
  const invoices: Record<string, FeedInvoice> = {
    inv1: { number: "INV-1", status: "PAID", from: "2026-11-01", to: "2026-11-07", total: 100, paid: 100, lastPaymentDate: "2026-11-20" },
    inv2: { number: "INV-2", status: "DRAFT", from: "2026-11-08", to: "2026-11-14", total: 50, paid: 0, lastPaymentDate: null },
  };
  const rows: FeedRow[] = [
    { c: "k1", d: "2026-11-02", s: "DirectCare", m: 120, u: 8, a: 134.8, i: "inv1" },
    { c: "k1", d: "2026-11-03", s: "DirectCare", m: 90, u: 6, a: 101.1, i: "inv1" },
    { c: "k1", d: "2026-11-09", s: "DirectCare", m: 60, u: 4, a: 67.4, i: "inv2" },
    { c: "k1", d: "2026-12-01", s: "DirectCare", m: 30, u: 2, a: null, i: null },
    { c: "k1", d: "2026-12-02", s: "Supervision", m: 60, u: 4, a: null, i: null }, // other service
    { c: "k2", d: "2026-11-02", s: "DirectCare", m: 600, u: 40, a: 1, i: "inv1" }, // other child
    { c: "k1", d: "2026-10-31", s: "DirectCare", m: 600, u: 40, a: null, i: null }, // before period
    { c: "k1", d: "2026-11-04", s: "DirectCare", m: 60, u: 4, a: 10, i: "deleted" }, // invoice gone → not invoiced
  ];
  const t = timesheetTotals(rows, invoices, {
    timesheetClientId: "k1",
    services: ["DirectCare"],
    startDate: "2026-11-01",
    endDate: "2026-12-31",
  });
  assert.equal(t.usedHours, 6); // 2 + 1.5 + 1 + 0.5 + 1 (deleted-invoice row)
  assert.equal(t.invoicedHours, 4.5);
  assert.equal(t.invoicedAmount, 303.3);
  assert.equal(t.paidHours, 3.5);
  assert.equal(t.paidAmount, 235.9);
  assert.equal(t.notInvoicedHours, 1.5);
  assert.deepEqual(
    t.groups.map((g) => [g.key, g.hours, g.days, g.amount]),
    [
      ["month:2026-12", 0.5, 1, null],
      ["inv:inv2", 1, 1, 67.4],
      ["month:2026-11", 1, 1, null],
      ["inv:inv1", 3.5, 2, 235.9],
    ],
  );
  assert.equal(t.groups[3].invoiceNumber, "INV-1");
  assert.equal(t.groups[3].lastPaymentDate, "2026-11-20");
  assert.deepEqual(t.daily, { "2026-11-02": 2, "2026-11-03": 1.5, "2026-11-04": 1, "2026-11-09": 1, "2026-12-01": 0.5 });
});

test("paid: insurance files decide the days they cover, the invoice decides the rest", () => {
  const invoice = (status: string): FeedInvoice => ({ number: status, status, from: "", to: "", total: 0, paid: 0, lastPaymentDate: null });
  const invoices = { paid: invoice("PAID"), draft: invoice("DRAFT") };
  const row = (d: string, i: string, s = "DirectCare"): FeedRow => ({ c: "k1", d, s, m: 120, u: 8, a: 100, i });
  const rows = [
    row("2026-11-02", "draft"), // paid in full by the insurance
    row("2026-11-03", "draft"), // paid for half
    row("2026-11-04", "paid"), // invoice says paid, insurance denied it
    row("2026-11-05", "paid"), // not in any file
    row("2026-11-06", "draft"), // not in any file
  ];
  const paidDays = [
    { c: "k1", d: "2026-11-02", code: "97153", u: 8, a: 77.04 },
    { c: "k1", d: "2026-11-03", code: "97153", u: 4, a: 38.52 },
    { c: "k1", d: "2026-11-04", code: "97153", u: 0, a: 0 },
    { c: "k1", d: "2026-11-02", code: "97155", u: 4, a: 77.04 }, // other code
    { c: "k2", d: "2026-11-02", code: "97153", u: 8, a: 77.04 }, // other child
    { c: "k1", d: "2026-12-02", code: "97153", u: 8, a: 77.04 }, // after the period
  ];
  const opts = { timesheetClientId: "k1", services: ["DirectCare"], startDate: "2026-11-01", endDate: "2026-11-30" };
  for (const cptCode of ["97153", null]) {
    const t = timesheetTotals(rows, invoices, { ...opts, cptCode }, paidDays);
    assert.equal(t.usedHours, 10);
    assert.equal(t.insurancePaidHours, 3);
    assert.equal(t.insurancePaidAmount, 115.56);
    assert.equal(t.paidHours, 5);
    assert.equal(t.paidAmount, 215.56);
    assert.deepEqual(
      Object.fromEntries(t.groups.map((g) => [g.invoiceId, g.insurancePaidHours])),
      { draft: 3, paid: 0 },
    );
  }
  // An older timesheet app that sends no paidDays behaves as before.
  assert.equal(timesheetTotals(rows, invoices, opts).paidHours, 4);
});

test("a timesheet service is counted under only one code per authorization", () => {
  const r = assignServices([
    { id: "a", cptCode: "97151", serviceType: null, timesheetServices: null },
    { id: "b", cptCode: "97152", serviceType: null, timesheetServices: null },
    { id: "c", cptCode: "97153", serviceType: null, timesheetServices: null },
  ]);
  assert.deepEqual(r[0].services, ["Assessment", "TreatmentPlanning"]);
  assert.deepEqual(r[1].services, []);
  assert.deepEqual(r[1].shared, [{ service: "Assessment", countedUnder: "97151" }]);
  assert.deepEqual(r[2].services, ["DirectCare"]);
});
