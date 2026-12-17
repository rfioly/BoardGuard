import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixture = (name: string) => readFileSync(new URL("../examples/" + name + ".json", import.meta.url), "utf8");

function setup(t: TestContext, name = "pass", auth = "policy") {
  // Run in an isolated working directory; never let the CLI open a source fixture for writing.
  const dir = mkdtempSync(join(tmpdir(), "BoardGuard-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const out = join(dir, "核对 结果");
  const base = join(dir, "base.json");
  const candidate = join(dir, "candidate.json");
  const policy = join(dir, "policy.json");
  writeFileSync(base, fixture("base"));
  writeFileSync(candidate, fixture(name));
  writeFileSync(policy, fixture(auth));
  const args = ["replay", "--base", base, "--candidate", candidate, "--policy", policy, "--out", out];
  const run = (...extra: string[]) => spawnSync(process.execPath, [cli, ...args, ...extra], {
    cwd: dir, encoding: "utf8", timeout: 15_000,
  });
  return { base, candidate, policy, out, run };
}

for (const [name, policyName, status, code] of [
  ["pass", "policy", "pass", 0],
  ["extra-r2", "policy", "block", 1],
  ["extra-r2", "policy-allow-r2", "pass", 0],
  ["missing-page", "policy", "review", 2],
  ["unchanged", "policy", "block", 1],
] as const) {
  test("replay " + name + " with " + policyName + " → " + code + " " + status, t => {
    const {base, candidate, policy, out, run} = setup(t, name, policyName);
    const child = run();
    assert.equal(child.status, code, child.stderr || String(child.error));
    const data = JSON.parse(readFileSync(join(out, "result.json"), "utf8"));
    assert.equal(data.status, status);
    assert.equal(data.evidence, "fixture");
    assert.equal(data.coverage.pins, "not-checked");
    assert.ok(readFileSync(join(out, "report.html"), "utf8").trim().length > 0);
    assert.equal(readFileSync(base, "utf8"), fixture("base"));
    assert.equal(readFileSync(candidate, "utf8"), fixture(name));
    assert.equal(readFileSync(policy, "utf8"), fixture(policyName));
  });
}

test("refuse to overwrite an earlier report, even when the verdict changes", t => {
  const {out, candidate, run} = setup(t);
  assert.equal(run().status, 0);
  const prior = ["result.json", "report.html"].map(name => join(out, name));
  const saved = prior.map(file => readFileSync(file));
  writeFileSync(candidate, fixture("extra-r2"));
  assert.equal(run().status, 3);
  assert.deepEqual(prior.map(file => readFileSync(file)), saved);
});

test("malformed input, an invented component field, and an invalid digest → 3, no report", t => {
  const {candidate, out, run} = setup(t);
  const sample = JSON.parse(fixture("pass"));
  const badDigest = {...structuredClone(sample), sha256:"NOT_A_DIGEST"};
  sample.pages[0].components[0].pinsChecked = true;
  for (const bytes of ["{", JSON.stringify(sample), JSON.stringify(badDigest)]) {
    writeFileSync(candidate, bytes);
    assert.equal(run().status, 3);
    assert.equal(existsSync(out), false);
  }
});

test("reject a string confirmation, unsupported policy operation, or duplicate CLI argument", t => {
  const {policy, out, run} = setup(t);
  const p = JSON.parse(fixture("policy"));
  writeFileSync(policy, JSON.stringify({...p, confirmed:"false"}));
  assert.equal(run().status, 3);
  p.allow = [{page:"P2",ref:"R2",field:"presence"}];
  writeFileSync(policy, JSON.stringify(p));
  assert.equal(run().status, 3);
  writeFileSync(policy, fixture("policy"));
  assert.equal(run("--policy",policy).status, 3);
  assert.equal(existsSync(out), false);
});
