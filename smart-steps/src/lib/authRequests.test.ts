import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptedFileType, answerAddress, canOpenReceived, cleanEmail, cleanFilename, defaultSubject, htmlToText,
  isFromInsurer, newToken, oneLine, readStructure, replyAddress, requestForEmail, tokensInRecipients,
} from "./authRequests";

const BOX = "info@clinic.example";
const T = "abcdefghjkmnpqr2";
const known = { tokens: new Map([[T, "req-1"]]), sentIds: new Map([["<out-1@clinic.example>", "req-1"]]) };
const match = (recipients: string, references = "") => requestForEmail({ recipients, references }, BOX, known);

describe("which emails belong to a request", () => {
  test("the request's own reply address does, in any header form", () => {
    assert.equal(match(replyAddress(BOX, T)), "req-1");
    assert.equal(match(`To: "Clinic" <INFO+AUTH${T.toUpperCase()}@Clinic.Example>`), "req-1");
    assert.equal(match(`To: a@b.example, info+auth${T}@clinic.example\r\nCc: c@d.example`), "req-1");
  });
  test("a reply to an email we sent does", () => {
    assert.equal(match(BOX, "References: <x@y> <out-1@clinic.example>"), "req-1");
  });
  test("ordinary mail does not", () => {
    assert.equal(match(BOX), null);
    assert.equal(match(BOX, "In-Reply-To: <payroll@elsewhere.example>"), null);
    assert.equal(match("info+other@clinic.example"), null);
  });
  test("a made-up token or a look-alike address does not", () => {
    assert.equal(match(replyAddress(BOX, "zzzzzzzzzzzzzzzz")), null);
    assert.equal(match(`xinfo+auth${T}@clinic.example`), null);
    assert.equal(match(`info+auth${T}@clinic.example.evil.example`), null);
    assert.equal(match(`info+auth${T}@clinicXexample`), null);
    assert.equal(match(`info+auth${T}x@clinic.example`), null);
  });
  test("tokens are long and never repeat", () => {
    const all = new Set(Array.from({ length: 2000 }, newToken));
    assert.equal(all.size, 2000);
    for (const t of all) assert.deepEqual(tokensInRecipients(replyAddress(BOX, t), BOX), [t]);
  });
});

describe("who an answer may go to", () => {
  test("a case worker at the insurer, otherwise the listed address", () => {
    assert.equal(answerAddress("Jane@plan.example", "auth@plan.example"), "jane@plan.example");
    assert.equal(answerAddress("x@evil.example", "auth@plan.example"), "auth@plan.example");
    assert.equal(answerAddress(null, "auth@plan.example"), "auth@plan.example");
  });
  test("a shared mail service is not a company", () => {
    assert.equal(isFromInsurer("someone@gmail.com", "plan@gmail.com"), false);
    assert.equal(isFromInsurer("plan@gmail.com", "plan@gmail.com"), true);
    assert.equal(isFromInsurer("a@notplan.example", "auth@plan.example"), false);
  });
});

describe("what is sent", () => {
  test("one plain address only", () => {
    assert.equal(cleanEmail(" Auth@Plan.Example "), "auth@plan.example");
    for (const bad of ["a@b.example,c@d.example", "a@b", "Jane <a@b.example>", "a@b.example\nBcc: x@y.example", "", null])
      assert.equal(cleanEmail(bad), null);
  });
  test("the subject has initials, not the name, and no line breaks", () => {
    assert.equal(defaultSubject("Sample Child"), "ABA authorization request - SC");
    assert.equal(oneLine("a\r\nBcc: x", 50), "a Bcc: x");
  });
  test("files are checked by name and content", () => {
    const pdf = new TextEncoder().encode("%PDF-1.7");
    assert.equal(acceptedFileType("a.pdf", pdf), "application/pdf");
    assert.equal(acceptedFileType("a.exe", pdf), null);
    assert.equal(acceptedFileType("a.pdf", new TextEncoder().encode("MZ......")), null);
    assert.equal(cleanFilename("..\\..\\x/report.pdf"), "report.pdf");
    assert.equal(canOpenReceived("approval.PDF"), true);
    assert.equal(canOpenReceived("run.exe"), false);
    assert.equal(canOpenReceived("constructor"), false);
  });
});

describe("reading a reply", () => {
  test("finds the text and the attachments", () => {
    const s = readStructure({
      type: "multipart/mixed",
      childNodes: [
        { type: "multipart/alternative", part: "1", childNodes: [{ type: "text/plain", part: "1.1" }, { type: "text/html", part: "1.2" }] },
        { type: "application/pdf", part: "2", size: 9, disposition: "attachment", dispositionParameters: { filename: "approval.pdf" } },
      ],
    });
    assert.equal(s.text, "1.1");
    assert.equal(s.html, "1.2");
    assert.deepEqual(s.files, [{ part: "2", filename: "approval.pdf", contentType: "application/pdf", size: 9 }]);
  });
  test("a plain email has one part", () => assert.equal(readStructure({ type: "text/plain" }).text, "1"));
  test("HTML becomes text", () => {
    assert.equal(htmlToText("<style>p{}</style><p>Approved &amp; sent</p><script>x()</script><p>&lt;b&gt;</p>"), "Approved & sent\n<b>");
  });
});
