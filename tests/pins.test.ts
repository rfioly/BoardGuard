import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { compareProtectedPins } from "../src/pins.ts";

// Every input in this suite is synthetic. Changing the source flag exercises
// consistency checks, not a real capture from the EDA client.
function fixture(name: string) {
  return JSON.parse(readFileSync(new URL("../examples/pins/" + name + ".json", import.meta.url), "utf8"));
}
function sample(candidate = "rename") {
  return { base: fixture("base"), next: fixture(candidate), policy: fixture("policy") };
}
type Sample = ReturnType<typeof sample>;
function verify({ base, next, policy }: Sample, status: "pass" | "block" | "review", context = "") {
  const result = compareProtectedPins(base, next, policy);
  assert.equal(result.status, status, context + " " + JSON.stringify(result.findings));
  assert.equal(result.evidence.length, result.coverage.checked);
  assert.ok(result.coverage.checked <= result.coverage.requested);
  if (status !== "pass") assert.ok(result.findings.some(f => f.code && f.message.trim()));
  return result;
}

const anchor = { ref: "R1", pin: "2" };
const oldPeer = { ref: "R2", pin: "1" };
const newPeer = { ref: "R2", pin: "2" };

test("pins: a renamed net preserves endpoints; reordered components and pins are not edits", () => {
  const s = sample();
  const r = verify(s, "pass");
  assert.equal(r.source, "fixture");
  assert.deepEqual(r.coverage, { requested: 1, checked: 1 });
  assert.deepEqual(r.evidence, [{
    ...anchor,
    before: { net: "SIG", peers: [oldPeer] },
    after: { net: "SIG_RENAMED", peers: [oldPeer] },
    removed: [], added: [],
  }]);
  s.next.components.reverse();
  for (const c of s.next.components) c.pins.reverse();
  const saved = structuredClone(s);
  assert.deepEqual(verify(s, "pass"), r);
  assert.deepEqual(s, saved);
});

test("pins: the wire moved to another pin of the same peer even though the label was retained", () => {
  const r = verify(sample("rewire"), "block");
  assert.deepEqual(r.coverage, { requested: 1, checked: 1 });
  assert.deepEqual(r.evidence, [{
    ...anchor,
    before: { net: "SIG", peers: [oldPeer] },
    after: { net: "SIG", peers: [newPeer] },
    removed: [oldPeer], added: [newPeer],
  }]);
  assert.ok(r.findings.some(f => f.code === "pin-connectivity-changed" && f.ref === anchor.ref && f.pin === anchor.pin));
});

test("pins: exhaustively check all 128 subsets of the seven other pins, with and without a rename", () => {
  // Derive the oracle directly from the fixture and desired bit mask, never from
  // production keys, verdicts or net-label equality.
  for (const name of ["SIG", "SIG_RENAMED"]) {
    for (let mask = 0; mask < 128; mask++) {
      const s = sample();
      const added = [];
      let bit = 1;
      for (const part of s.next.components) {
        for (const pin of part.pins) {
          if (part.ref === anchor.ref && pin.number === anchor.pin) {
            pin.net = name;
            continue;
          }
          pin.net = (mask & bit) ? name : null;
          if ((mask & bit) && bit !== 2) added.push({ ref: part.ref, pin: pin.number });
          bit *= 2;
        }
      }
      // The second non-anchor pin in fixture order is R2.1, the only baseline peer.
      const context = name + " " + mask.toString(2).padStart(7, "0");
      const r = verify(s, mask === 2 ? "pass" : "block", context);
      assert.deepEqual(r.evidence[0].added, added, context);
      assert.deepEqual(r.evidence[0].removed, (mask & 2) ? [] : [oldPeer], context);
    }
  }
});

test("pins: an explicit open pin is not a shared null net; a singleton net is not an open pin", () => {
  const s = sample();
  s.policy.protected = [{ ref: "R1", pin: "1" }];
  const unchanged = verify(s, "pass").evidence[0];
  assert.deepEqual(unchanged.before, { net: null, peers: [] });
  assert.deepEqual(unchanged.after, { net: null, peers: [] });
  s.next.components[0].pins[0].net = "TESTPOINT";
  const changed = verify(s, "review");
  assert.ok(changed.findings.some(f => f.code === "isolated-net-state-changed"));
  assert.deepEqual(changed.evidence[0].after, { net: "TESTPOINT", peers: [] });
  s.base.components[0].pins[0].net = "TESTPOINT";
  s.next.components[0].pins[0].net = null;
  verify(s, "review");
});

test("pins: unplugging the protected anchor removes its peer", () => {
  const s = sample();
  s.next.components[0].pins[1].net = null;
  const e = verify(s, "block").evidence[0];
  assert.deepEqual(e.removed, [oldPeer]);
  assert.deepEqual(e.after, { net: null, peers: [] });
});

test("pins: unprotected edits stay out of scope until that endpoint is protected", () => {
  const s = sample();
  s.next.components[3].pins[0].net = null;
  assert.equal(verify(s, "pass").coverage.checked, 1);
  s.policy.protected.push({ ref: "R3", pin: "2" });
  const combined = verify(s, "block");
  assert.deepEqual(combined.coverage, { requested: 2, checked: 2 });
  const edit = combined.evidence.find(e => e.ref === "R3");
  assert.deepEqual(edit?.removed, [{ ref: "R4", pin: "1" }]);
});

test("pins: absent evidence is not a disconnection, even if all remaining peers look valid", () => {
  verify(sample("incomplete"), "review");
  for (const side of ["base", "next"] as const) {
    for (const edit of [
      (x: any) => { x.complete = false; },
      (x: any) => { x.page = "P2"; },
      (x: any) => { x.components = []; },
      (x: any) => { x.components[0].pins.pop(); },
      (x: any) => { delete x.components[1].pins[0].net; },
      (x: any) => { delete x.components[3].pins[1].net; }, // Unknown even when normally open.
      (x: any) => { x.components.push(structuredClone(x.components[1])); },
      (x: any) => { x.components[1].pins[1].number = "1"; },
      (x: any) => { x.components[2].ref = "R?"; },
      (x: any) => { x.components[0].pins[1].number = 2; },
      (x: any) => { x.sha256 = "bad"; },
      (x: any) => { x.schemaVersion = 999; },
      (x: any) => { x.pages = ["P2"]; },
    ]) {
      const s = sample();
      edit(s[side]);
      verify(s, "review", side + " " + String(edit));
    }
  }
});

test("pins: different endpoint tuples with identical dotted text still identify an actual move", () => {
  const s = sample();
  for (const x of [s.base, s.next]) {
    x.components[1] = { ref: "A.B", pins: [{ number: "C", net: x === s.base ? "SIG" : null }] };
    x.components[2] = { ref: "A", pins: [{ number: "B.C", net: x === s.next ? "SIG_RENAMED" : null }] };
  }
  const e = verify(s, "block").evidence[0];
  assert.deepEqual(e.removed, [{ ref: "A.B", pin: "C" }]);
  assert.deepEqual(e.added, [{ ref: "A", pin: "B.C" }]);
});

test("pins: missing protection target never erases a proven change elsewhere", () => {
  for (const candidate of ["rename", "rewire"]) {
    const s = sample(candidate);
    s.policy.protected.push({ ref: "R9", pin: "2" });
    const r = verify(s, candidate === "rename" ? "review" : "block");
    assert.deepEqual(r.coverage, { requested: 2, checked: 1 });
    assert.ok(r.findings.some(f => f.ref === "R9" && f.severity === "review"));
  }
});

test("pins: an oversized shared-rail report cannot become a silent partial pass", () => {
  const s = sample();
  const pins = Array.from({ length: 230 }, (_, i) => ({ number: String(i + 1), net: "GND" }));
  s.base.components = s.next.components = [{ ref: "J1", pins }];
  s.policy.protected = pins.map(p => ({ ref: "J1", pin: p.number }));
  const r = verify(s, "review");
  assert.ok(r.findings.some(f => f.code === "evidence-limit"));
});

test("pins: opaque net labels are exact; padding, hidden controls and empty tokens cannot imply opens", () => {
  const s = sample();
  s.next.components[0].pins[1].net = "io:0.1/CLK";
  s.next.components[1].pins[0].net = "io:0.1/CLK";
  verify(s, "pass");
  s.next.components[1].pins[0].net = "io:0.1/clk";
  verify(s, "block");
  for (const value of ["", " ", " SIG", "SIG ", "S\u200dIG", "SIG\n", "unknown", "?", "未知", 0, false]) {
    s.next.components[1].pins[0].net = value;
    verify(s, "review", JSON.stringify(value));
  }
});

test("pins: empty, stale, unconfirmed or ambiguous policies cannot authorize any comparison", () => {
  for (const candidate of ["rename", "rewire"]) {
    const s = sample(candidate);
    for (const patch of [
      { confirmed: false }, { confirmed: "true" }, { baseSha256: s.next.sha256 },
      { protected: [] }, { protected: [anchor, anchor] }, { protected: [{ ref: "R9", pin: "9" }] },
      { protected: [{ ...anchor, page: "P2" }] }, { protected: [{ ...anchor, pin: "2 " }] },
    ]) {
      verify({ ...s, policy: { ...s.policy, ...patch } }, "review", JSON.stringify(patch));
    }
  }
});

test("pins: mixed provenance or same EDA digest with conflicting extraction never verifies", () => {
  for (const candidate of ["rename", "rewire"]) {
    const s = sample(candidate);
    s.base.source = "eda";
    assert.equal(verify(s, "review").source, "mixed");
    s.next.source = "eda";
    s.next.sha256 = s.base.sha256;
    verify(s, "review");
  }
  const equal = sample("base");
  equal.next.source = equal.base.source = "eda";
  equal.next.components.reverse();
  for (const part of equal.next.components) part.pins.reverse();
  verify(equal, "pass");
});

test("pins: legacy value snapshots and invalid input shapes must not pass the pin gate", () => {
  const s = sample();
  for (const other of [fixture("../base"), null, 1, {}, []]) {
    verify({ ...s, next: other }, "review");
    verify({ ...s, policy: other }, "review");
  }
});

// Run the exact distribution entry point with disposable copies, in a directory
// whose name contains spaces and non-ASCII text, without touching any projects.
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
function runCase(t: TestContext, s: Sample) {
  const dir = mkdtempSync(join(tmpdir(), "BoardGuard 引脚-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "报告");
  const base = join(dir, "base.json"), next = join(dir, "candidate.json"), policy = join(dir, "policy.json");
  const inputs = [base, next, policy];
  const bodies = [s.base, s.next, s.policy].map(x => JSON.stringify(x));
  inputs.forEach((file, i) => writeFileSync(file, bodies[i]));
  const run = (...extra: string[]) => spawnSync(process.execPath, [
    cli, "check-pins", "--base", base, "--candidate", next, "--policy", policy, "--out", out, ...extra,
  ], { cwd: dir, encoding: "utf8", timeout: 15_000 });
  const html = () => readFileSync(join(out, "report.html"), "utf8");
  const json = () => JSON.parse(readFileSync(join(out, "pin-result.json"), "utf8"));
  const checkInputs = () => assert.deepEqual(inputs.map(file => readFileSync(file, "utf8")), bodies);
  return { out, next, run, html, json, checkInputs };
}

for (const [candidate, code, status] of [
  ["rename", 0, "pass"], ["rewire", 1, "block"], ["incomplete", 2, "review"],
] as const) {
  test("check-pins: " + candidate + " → " + code + " " + status + " with independent JSON/HTML", t => {
    const s = sample(candidate);
    const c = runCase(t, s);
    const child = c.run();
    assert.equal(child.status, code, child.stderr || String(child.error));
    const report = c.json();
    assert.equal(report.status, status);
    assert.equal(report.source, "fixture");
    assert.equal(report.inputs.mode, "check-pins");
    assert.equal(report.inputs.baseSha256, s.base.sha256);
    assert.equal(report.inputs.candidateSha256, s.next.sha256);
    assert.deepEqual(report.evidence, verify(s, status).evidence);
    assert.match(c.html(), /合成/);
    assert.ok(c.html().includes(s.base.sha256) && c.html().includes(s.next.sha256));
    assert.equal(existsSync(join(c.out, "result.json")), false);
    c.checkInputs();
  });
}

test("check-pins: HTML escapes literal labels; JSON retains the original evidence", t => {
  const s = sample();
  const label = '<b title="net">A&B</b>';
  s.next.components[0].pins[1].net = label;
  s.next.components[1].pins[0].net = label;
  const c = runCase(t, s);
  const child = c.run();
  assert.equal(child.status, 0, child.stderr || String(child.error));
  assert.equal(c.json().evidence[0].after.net, label);
  assert.ok(!c.html().includes(label));
  assert.match(c.html(), /&lt;b .*A&amp;B&lt;\/b&gt;/);
});

test("check-pins: invalid JSON and duplicate options exit 3, and a later run cannot overwrite evidence", t => {
  const c = runCase(t, sample("rename"));
  assert.equal(c.run("--candidate", c.next).status, 3);
  assert.equal(existsSync(c.out), false);
  writeFileSync(c.next, "{");
  assert.equal(c.run().status, 3);
  assert.equal(existsSync(c.out), false);
  writeFileSync(c.next, JSON.stringify(fixture("rename")));
  assert.equal(c.run().status, 0);
  const saved = [c.html(), c.json()];
  writeFileSync(c.next, JSON.stringify(fixture("rewire")));
  assert.equal(c.run().status, 3);
  assert.deepEqual([c.html(), c.json()], saved);
});
