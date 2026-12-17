import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { review } from "../src/review.ts";

// Every call loads fresh synthetic data; no input mutates another test.
function fixture(name: string) {
  return JSON.parse(readFileSync(new URL("../examples/" + name + ".json", import.meta.url), "utf8"));
}
function sample(candidate = "pass", policy = "policy") {
  return { base: fixture("base"), next: fixture(candidate), auth: fixture(policy) };
}
function check({ base, next, auth }: ReturnType<typeof sample>, status: "pass" | "block" | "review") {
  const result = review(base, next, auth);
  assert.equal(result.status, status, JSON.stringify(result.findings));
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.coverage.pins, "not-checked");
  assert.ok(result.findings.every(f => f.message.trim() && f.type.trim()));
  if (status === "pass") {
    assert.ok(result.findings.every(f => f.severity === "info"));
  } else {
    assert.ok(result.findings.some(f => f.severity === status));
  }
  return result;
}

test("only R1 changed: both pages were compared and target evidence is present", () => {
  const r = check(sample(), "pass");
  assert.equal(r.evidence, "fixture");
  assert.deepEqual(r.coverage.expectedPages, ["P1", "P2"]);
  assert.deepEqual(r.coverage.comparedPages, ["P1", "P2"]);
  assert.ok(r.findings.some(f => f.page === "P1" && f.ref === "R1" && f.severity === "info"
    && f.before === "1kΩ" && f.after === "2kΩ"));
});

test("same candidate, different authorization: R2 blocks only without explicit allowance", () => {
  const s = sample("extra-r2");
  const r = check(s, "block");
  assert.ok(r.findings.some(f => f.ref === "R1" && f.severity === "info"));
  assert.ok(r.findings.some(f => f.page === "P2" && f.ref === "R2" && f.severity === "block"
    && f.before === "10kΩ" && f.after === "2kΩ"));
  s.auth = fixture("policy-allow-r2");
  check(s, "pass");
  // An optional allowance is not a second required change.
  check(sample("pass", "policy-allow-r2"), "pass");
});

test("required target unchanged or changed to the wrong value: block", () => {
  const s = sample("unchanged");
  assert.ok(check(s, "block").findings.some(f => f.ref === "R1" && f.severity === "block"));
  const wrong = sample();
  wrong.next.pages[0].components[0].value = "3kΩ";
  check(wrong, "block");
});

test("missing P2: not a deletion and not a pass, whether base or candidate is incomplete", () => {
  const r = check(sample("missing-page"), "review");
  assert.deepEqual(r.coverage.comparedPages, ["P1"]);
  assert.deepEqual(r.coverage.expectedPages, ["P1", "P2"]);
  assert.ok(!r.findings.some(f => f.severity === "block"));
  const s = sample();
  s.base.pages.pop();
  check(s, "review");
});

test("a known violation on P1 still blocks when P2 is missing", () => {
  const s = sample("missing-page");
  s.next.pages[0].components[0].value = "3kΩ";
  const r = check(s, "block");
  assert.ok(r.findings.some(f => f.severity === "review"));
  assert.ok(r.findings.some(f => f.severity === "block" && f.ref === "R1"));
});

test("untrusted authorization or mismatched baseline must not yield a verdict", () => {
  for (const target of ["pass", "extra-r2"]) {
    const s = sample(target);
    s.auth.confirmed = false;
    check(s, "review");
    s.auth.confirmed = true;
    s.auth.baseSha256 = "d".repeat(64);
    check(s, "review");
    s.auth.baseSha256 = s.base.sha256;
    s.auth.required[0].from = "7kΩ";
    check(s, "review");
  }
});

test("empty coverage, duplicate identities or additional unlisted pages require review", () => {
  const empty = sample();
  empty.next.pages = [];
  check(empty, "review");
  const dupPage = sample();
  dupPage.next.pages.push(structuredClone(dupPage.next.pages[0]));
  check(dupPage, "review");
  const dupRef = sample();
  dupRef.next.pages[0].components.push(structuredClone(dupRef.next.pages[0].components[0]));
  check(dupRef, "review");
  const extra = sample();
  extra.next.pages.push({id: "P3", components: [{ref:"R3", kind:"resistor", value:"10kΩ"}]});
  check(extra, "review");
});

test("mixed provenance is labelled and not silently accepted as EDA", () => {
  const s = sample();
  s.next.source = "eda"; // Metadata edge case only; no live capture.
  assert.equal(check(s, "review").evidence, "mixed");
});

test("a value allowance cannot authorize deletion, a new part, or a change of kind", () => {
  const s = sample("pass", "policy-allow-r2");
  const components = s.next.pages[1].components;
  const original = components.pop();
  check(s, "block");
  components.push(original, {ref: "R3", kind: "resistor", value: "10kΩ"});
  check(s, "block");
  components.pop();
  original.kind = "capacitor";
  check(s, "block");
});

test("page-scoped policy does not grant access to another page's same reference", () => {
  const s = sample("pass", "policy-allow-r2");
  s.base.pages[0].components.push({ref:"R2", kind:"resistor", value:"10kΩ"});
  s.next.pages[0].components.push({ref:"R2", kind:"resistor", value:"3kΩ"});
  const r = check(s, "block");
  assert.ok(r.findings.some(f => f.page === "P1" && f.ref === "R2" && f.severity === "block"));
});

test("exact ohm equivalents pass for resistors; evidence preserves candidate notation", () => {
  for (const value of ["2000Ω", "2.0kΩ", "0.002MΩ"]) {
    const s = sample();
    s.next.pages[0].components[0].value = value;
    s.next.pages[1].components[0].value = "10000Ω";
    const r = check(s, "pass");
    assert.ok(r.findings.some(f => f.ref === "R1" && f.after === value));
  }
});

test("no rounding or case folding can silently pass a different resistance", () => {
  for (const value of ["2mΩ", "2MΩ", "2000.0000000000000001Ω"]) {
    const s = sample();
    s.next.pages[0].components[0].value = value;
    check(s, "block");
  }
});

test("unreadable resistor target or candidate: review, never guess", () => {
  const s = sample();
  s.next.pages[0].components[0].value = "2kΩ ±5% / ?";
  check(s, "review");
  const t = sample();
  t.auth.required[0].to = "TBD";
  check(t, "review");
});

test("non-resistors must not be compared using resistance units", () => {
  const s = sample();
  s.base.pages[0].components[1].value = "1000Ω";
  s.next.pages[0].components[1].value = "1kΩ";
  check(s, "block");
});

test("reordering is not a design edit; repeated reviews preserve every input", () => {
  const s = sample();
  s.next.pages[0].components.reverse();
  s.next.pages.reverse();
  const saved = structuredClone(s);
  const first = check(s, "pass");
  assert.deepEqual(check(s, "pass"), first);
  assert.deepEqual(s, saved);
});

test("duplicate required targets need clarification; an allowance cannot override a requirement", () => {
  const dup = sample();
  dup.auth.required.push({...dup.auth.required[0], to: "3kΩ"});
  check(dup, "review");
  const conflict = sample("unchanged");
  conflict.auth.allow.push({page:"P1",ref:"R1",field:"value"});
  check(conflict, "block");
});

test("unassigned designators and two empty page exports cannot prove coverage", () => {
  const s = sample();
  s.next.pages[1].components[0].ref = s.base.pages[1].components[0].ref = "R?";
  check(s, "review");
  const twoEmpty = sample();
  twoEmpty.base.pages[1].components = [];
  twoEmpty.next.pages[1].components = [];
  check(twoEmpty, "review");
});

test("R2 ↔ R? is not proof of deletion or addition; independently paired edits still count", () => {
  for (const side of ["base", "next"] as const) {
    const s = sample();
    s[side].pages[1].components[0].ref = "R?";
    const r = check(s, "review");
    assert.deepEqual(r.coverage.comparedPages, ["P1"]);
    assert.ok(!r.findings.some(f => f.severity === "block"));
  }
  const s = sample();
  s.next.pages[0].components[0].ref = "R?";
  s.next.pages[0].components[1].value = "470nF";
  const r = check(s, "block");
  assert.ok(r.findings.some(f => f.ref === "C1" && f.severity === "block"));
  assert.ok(!r.findings.some(f => f.ref === "R1" && f.severity === "block"));
});
