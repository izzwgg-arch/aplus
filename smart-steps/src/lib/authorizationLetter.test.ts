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

test("units written before the code: '(32 units 97151)'", () => {
  const p = parseAuthorizationLetter(`Authorization #: 123456789. Notice of approval.
Member Name: Test Child.
Member DOB: 02/14/2014.
Hello,
The following ABA services have been approved:
Applied Behavior Analysis (ABA) Assessment for 8 hours (32 units 97151)
Dates: 09/01/2026-10/01/2026`);
  assert.equal(p.authNumber, "123456789");
  assert.equal(p.startDate, "2026-09-01");
  assert.equal(p.endDate, "2026-10-01");
  assert.ok(p.approvedSection);
  assert.deepEqual(
    p.codes.map((c) => [c.cptCode, c.serviceType, c.units, c.totalHours, c.weeklyHours, c.warning]),
    [["97151", "Applied Behavior Analysis (ABA) Assessment", 32, 8, null, null]],
  );
  assert.deepEqual(p.warnings, []);
  // Without the "for N hours" part, the looser pattern still finds it.
  const loose = parseAuthorizationLetter(`Approved services:
ABA assessment 32 units 97151
Dates: 09/01/2026-10/01/2026`);
  assert.deepEqual(loose.codes.map((c) => [c.cptCode, c.units]), [["97151", 32]]);
});

test("MVP provider-portal table: units and status per row", () => {
  const p = parseAuthorizationLetter(`Authorization Status Details
Authorization Reference ID: 111222333 - Partially Approved
Authorization For: TEST CHILD
Date of Birth: 07/27/2016
Effective Dates: 05/29/2026 - 11/25/2026 Primary
From To Codes Description Units
Authorized
Units
Consumed Status Reason
05/29/2026 11/25/2026 97151
Behavior identification assessment,
administered by a physician or
32 0 Approved Approval
05/29/2026 11/25/2026 97153
Adaptive behavior treatment by
protocol, administered by
2080 0 Approved MN-Not Med Nec
MNR
05/29/2026 11/25/2026 97154 Group adaptive behavior treatment
0 0 Denied MN-Not Med Nec
05/29/2026 11/25/2026 97156
208 0 Approved Approval`);
  assert.equal(p.authNumber, "111222333");
  assert.equal(p.memberName, "TEST CHILD");
  assert.equal(p.memberDob, "2016-07-27");
  assert.equal(p.startDate, "2026-05-29");
  assert.equal(p.endDate, "2026-11-25");
  assert.ok(p.approvedSection);
  assert.deepEqual(p.codes.map((c) => [c.cptCode, c.units, c.totalHours]), [["97151", 32, 8], ["97153", 2080, 520], ["97156", 208, 52]]);
  assert.deepEqual(p.notApproved.map((n) => n.cptCode), ["97154"]);
});

test("Fidelis: hours per week, approved list after the requested one, dates in words", () => {
  const p = parseAuthorizationLetter(`Reference #: 240000001
Authorized From Date: February 01, 2024
Authorized To Date: August 01, 2024
On March 6, 2024, the plan approval is only for:
3016 Units of Applied Behavior Analysis
This means from February 01, 2024 to August 01, 2024, your service is approved for:
3016 Units of Applied Behavior Analysis
97151 assessment and treatment plan development (0 assessment, 2 treatment hours)
97153 treatment by a Technician (28 hours per week)
97154 group treatment (4 hours per week)
Based on the information provided, we have approved the service listed below:
97151 assessment and treatment plan development (0 assessment, 2 treatment hours)
97153 treatment by a Technician (21 hours per week)`);
  assert.equal(p.authNumber, "240000001");
  assert.equal(p.startDate, "2024-02-01");
  assert.equal(p.endDate, "2024-08-01");
  assert.deepEqual(
    p.codes.map((c) => [c.cptCode, c.units, c.weeklyHours, c.totalHours, Boolean(c.warning)]),
    [["97151", null, null, 2, false], ["97153", null, 21, 546, true]],
  );
  assert.deepEqual(p.notApproved.map((n) => n.cptCode), ["97154"]);
});

test("'approved as requested' marker and a misprinted code", () => {
  const p = parseAuthorizationLetter(`Cert #: 260000002.
Initial ABA treatment is approved as requested from 9/1/2026 - 3/1/2027
Direct 1:1 Treatment for 23 hours per week (97153 - 2400 units)
Supervision of Technician for 2 hours per week (91755 - 208 units)`);
  assert.ok(p.approvedSection);
  assert.deepEqual(p.codes.map((c) => [c.cptCode, c.units]), [["97153", 2400], ["97155", 208]]);
  assert.match(p.codes[1].warning ?? "", /91755/);
  assert.equal(p.codes[0].warning, null);
});
