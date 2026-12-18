// Five scenarios from section 4 of the application, sharing one V4 baseline and policy.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const evidence = join(root, "evidence", "v4-403");
const base = join(evidence, "fixed", "base.json");
const fixed = join(evidence, "fixed", "candidate.json");
const policy = join(evidence, "policy.json");
const read = path => JSON.parse(readFileSync(path, "utf8"));
const out = join(root, "out");
mkdirSync(out, { recursive: true });
const run = mkdtempSync(join(out, "goals-"));
console.log("回执第 4 节 · V4 离线复跑\n输出目录 " + run);

function inject(name, change) {
  const snapshot = read(fixed);
  // An edited snapshot cannot claim the original project's file-tree hash.
  delete snapshot.rawSha256;
  const r2 = snapshot.pages.flatMap(p => p.parts).find(p => p.ref === "R2");
  assert.equal(r2.value, "10kΩ");
  change(r2);
  const path = join(run, name + ".json");
  writeFileSync(path, JSON.stringify(snapshot, null, 2) + "\n", { flag: "wx" });
  return path;
}

const extra = inject("injected-extra", r2 => { r2.value = "4.7kΩ"; });
const missing = inject("injected-gap", r2 => { r2.bom.supplier = null; });
const rewired = join(evidence, "rewired", "candidate.json");
for (const [name, input, source, status, issues] of [
  ["01-fixed", fixed, "真机留档", "pass", []],
  ["02-extra", extra, "快照注入", "block", ["value:R2"]],
  ["03-missed", base, "原样回放", "block", ["target-missed:R1"]],
  ["04-rewired", rewired, "真机留档", "block", ["connection:R1", "connection:R2", "connection:R2"]],
  ["05-gap", missing, "快照注入", "review", ["evidence:R2"]]
]) {
  const dir = join(run, name);
  const child = spawnSync(process.execPath, [
    "src/cli.ts", "v4-replay", "--base", base, "--candidate", input, "--policy", policy, "--out", dir
  ], { cwd: root, encoding: "utf8", windowsHide: true });
  if (child.error) throw child.error;
  assert.equal(child.status, { pass: 0, block: 1, review: 2 }[status], name + " " + child.stderr);
  const result = read(join(dir, "result.json"));
  assert.equal(result.status, status);
  assert.equal(result.baseDigest, read(policy).baseDigest);
  const refs = result.findings.filter(f => f.type === "authorized").map(f => f.ref);
  assert.deepEqual(refs, input === base ? [] : ["R1"]);
  const actual = result.findings.filter(f => f.severity !== "info").map(f => f.type + ":" + f.ref);
  assert.deepEqual(actual.sort(), issues);
  assert.ok(readFileSync(join(dir, "report.html"), "utf8").includes("BoardGuard"));
  console.log([name, source, status, issues.join(", ") || "仅授权改值", name + "/report.html"].join(" · "));
}
console.log("五类结果及对象与预期一致。未运行 EDA、人工对照或官方评分。");
