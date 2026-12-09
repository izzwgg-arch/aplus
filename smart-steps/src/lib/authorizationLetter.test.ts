import { test } from "node:test";
import assert from "node:assert/strict";
import { letterIsComplete, letterNotes, parseAuthorizationLetter } from "./authorizationLetter";

// Shapes copied from real payer letters; every name and number is made up.

const APPROVAL_EMAIL = `Cert #: 0001234567. Notice of partial approval.
Member Name: Test Child.
Member DOB: 03/04/2022.
Cert #: 0001234567.
Hello,
The request for above member has been partially approved:
Assessment for 8 hours (97151- 32 units).
Direct 1:1 Treatment for 30 hours per week (97153- 3120 units).
Supervision of Technician for 6 hours per week (97155- 624 units).
Family Training for 2 hours per week (97156- 208 units).
Dates: 07/22/2026-01/22/2027
MVP BH Mailbox`;

const DENIAL_LETTER = `MVP HEALTH CARE mvphealthcare.com
TEST CHILD
INITIAL ADVERSE DETERMINATION
MVP ID#: 99999999900
Coverage Type: Medicaid
Service: Applied Behavior Analysis–01/19/2026–07/18/2026
Supporting Assessment for 8 hours (97152 – 32 units).
Direct 1:1 Treatment for 40 hours per week (97153 – 4160 units).
Supervision of Technician for 8 hours per week (97155 – 832 units).
Group (led by Technician) for 8 hours per week (97154 – 832 units).
DOB: 03/04/2022
Reference#: 0007654321
Dear TEST CHILD:
On 01/19/2026, you or your provider requested approval for:
Applied Behavior Analysis
On 02/06/2026, the plan approval is only for:
Supporting Assessment for 8 hours (97152 – 32 units).
Direct 1:1 Treatment for 32 hours per week (97153 – 3328 units).
Supervision of Technician for 6.4 hours per week (97155 – 665 units).
This means from 01/19/2026 to 07/18/2026, your service is approved for:
Supporting Assessment for 8 hours (97152 – 32 units).
Direct 1:1 Treatment for 32 hours per week (97153 – 3328 units).
Supervision of Technician for 6.4 hours per week (97155 – 665 units).`;

test("approval e-mail: period, cert #, member and every code", () => {
  const p = parseAuthorizationLetter(APPROVAL_EMAIL);
  assert.equal(p.payer, "MVP Health Care");
  assert.equal(p.authNumber, "0001234567");
  assert.equal(p.memberName, "Test Child");
  assert.equal(p.memberDob, "2022-03-04");
  assert.equal(p.startDate, "2026-07-22");
  assert.equal(p.endDate, "2027-01-22");
  assert.ok(p.approvedSection);
  assert.deepEqual(
    p.codes.map((c) => [c.cptCode, c.serviceType, c.units, c.weeklyHours, c.totalHours]),
    [
      ["97151", "Assessment", 32, null, 8],
      ["97153", "Direct 1:1 Treatment", 3120, 30, 780],
      ["97155", "Supervision of Technician", 624, 6, 156],
      ["97156", "Family Training", 208, 2, 52],
    ],
  );
  assert.ok(p.codes.every((c) => c.warning === null && c.minutesPerUnit === 15));
  assert.deepEqual(p.warnings, []);
  assert.ok(letterIsComplete(p));
});

test("denial letter: takes the APPROVED list, reports the code that was not approved", () => {
  const p = parseAuthorizationLetter(DENIAL_LETTER);
  assert.equal(p.coverage, "Medicaid");
  assert.equal(p.authNumber, "0007654321", "Reference#, not the member id");
  assert.equal(p.memberName, "TEST CHILD");
  assert.equal(p.startDate, "2026-01-19");
  assert.equal(p.endDate, "2026-07-18");
  assert.deepEqual(
    p.codes.map((c) => [c.cptCode, c.units, c.weeklyHours]),
    [
      ["97152", 32, null],
      ["97153", 3328, 32],
      ["97155", 665, 6.4],
    ],
    "approved numbers (32 hrs/week), never the requested 40",
  );
  assert.deepEqual(p.notApproved, [{ cptCode: "97154", serviceType: "Group (led by Technician)" }]);
  assert.match(letterNotes(p, "letter.pdf"), /Requested but not approved: 97154/);
});

test("'requested approval for:' is not an approval marker", () => {
  const p = parseAuthorizationLetter(DENIAL_LETTER.split("On 02/06/2026")[0]);
  assert.equal(p.approvedSection, false);
  assert.ok(!letterIsComplete(p), "OCR keeps reading past the request page");
});

test("a unit count that does not add up is flagged (an OCR misread)", () => {
  const p = parseAuthorizationLetter(APPROVAL_EMAIL.replace("3120 units", "8120 units").replace("32 units", "82 units"));
  const direct = p.codes.find((c) => c.cptCode === "97153");
  const assess = p.codes.find((c) => c.cptCode === "97151");
  assert.match(direct?.warning ?? "", /8,120/);
  assert.match(assess?.warning ?? "", /82/);
});

test("loose format: code and units without 'for N hours'", () => {
  const p = parseAuthorizationLetter(`Authorization Number: AB-55512
Start Date: 09/01/2026
End Date: 02/28/2027
Services approved as follows:
97153 Adaptive behavior treatment — 2,080 units
97155 Protocol modification: 416 units`);
  assert.equal(p.authNumber, "AB-55512");
  assert.equal(p.startDate, "2026-09-01");
  assert.equal(p.endDate, "2027-02-28");
  assert.deepEqual(
    p.codes.map((c) => [c.cptCode, c.units, c.totalHours]),
    [
      ["97153", 2080, 520],
      ["97155", 416, 104],
    ],
  );
});

test("nothing recognisable: warns instead of guessing", () => {
  const p = parseAuthorizationLetter("Thank you for your request. We will be in touch.");
  assert.equal(p.codes.length, 0);
  assert.equal(p.startDate, null);
  assert.equal(p.warnings.length, 2);
});
