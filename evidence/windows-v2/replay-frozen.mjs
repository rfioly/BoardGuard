import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const [archiveDir, outputDir, ...extra] = process.argv.slice(2);
if (!archiveDir || !outputDir || extra.length)
  throw new Error("用法: node evidence/windows-v2/replay-frozen.mjs 已解压的固定证据目录 新输出目录");

const root = await realpath(archiveDir);
const requested = resolve(outputDir);
const out = join(await realpath(dirname(requested)), basename(requested));
const rel = relative(root, out);
assert(isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep), "输出不得写入原始证据目录");
const paths = [
  ["T1-both", "P", 1, "block"], ["T1-both", "Q", 0, "pass"],
  ["T2-unchanged", "P", 1, "block"], ["T3-only-r-one", "P", 0, "pass"],
  ["T4-missing-page", "P", 2, "review"], ["T4-missing-page", "Q", 2, "review"],
];
const captures = new Set(["T0-baseline", ...paths.map(([candidate]) => candidate)]);
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const manifestBytes = await readFile(join(root, "EVIDENCE-SHA256.json"));
assert.equal(sha(manifestBytes), "700b18b1f6294b5c3c261670eca5877f7250b846fd269e16d51eff7f7bff05d1", "非本仓库固定 V2 证据清单");
const manifest = JSON.parse(manifestBytes);
const checked = Object.create(null);
async function verify(parts, expected) {
  assert.match(expected ?? "", /^[a-f0-9]{64}$/);
  const file = join(root, ...parts);
  assert.equal(relative(root, await realpath(file)), join(...parts), "证据文件不得经符号链接重定向");
  assert.equal(sha(await readFile(file)), expected, parts.join("/") + "：证据摘要不一致");
  checked[parts.join("/")] = expected;
}
for (const name of ["P.json", "Q.json"]) await verify([name], manifest[name]);
for (const name of captures)
  await verify(["capture-" + name, "snapshot.json"], manifest["capture-" + name]?.["snapshot.json"]);
for (const [candidate, policy] of paths) {
  const name = candidate + "-" + policy;
  for (const file of ["report.html","result.json"]) await verify([name, file], manifest[name]?.[file]);
}

await mkdir(out);
const cli = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const rows = [];
const snap = name => join(root, "capture-" + name, "snapshot.json");
for (const [candidate, policy, exit, status] of paths) {
  const name = candidate + "-" + policy;
  const dest = join(out, name);
  const run = spawnSync(process.execPath,
    [cli, "replay", "--base", snap("T0-baseline"), "--candidate", snap(candidate),
      "--policy", join(root, policy + ".json"), "--out", dest],
    { encoding: "utf8", timeout: 15_000 });
  if (run.error) throw run.error;
  assert.equal(run.status, exit, name + "：" + run.stderr);
  const result = await json(join(dest, "result.json"));
  const original = await json(join(root, name, "result.json"));
  assert.equal(result.status, status);
  assert.equal(result.evidence, "eda");
  const {policySha256, ...legacyInputs} = result.inputs;
  assert.deepEqual(legacyInputs, original.inputs);
  assert.equal(policySha256, manifest[policy + ".json"]);
  // 新增覆盖字段可以保留；已验证字段及判断不应丢失。
  for (const k of ["expectedPages", "comparedPages", "pins"])
    assert.deepEqual(result.coverage[k], original.coverage[k]);
  const semantic = ({page,ref,field,before,after,type,severity,expected}) =>
    ({page,ref,field,before,after,type,severity,expected});
  const isBom = f => f.field === "bom" || f.field?.startsWith("bom.");
  assert.ok(result.findings.filter(isBom).every(f => f.severity === "info"), "V1 留档不得推断 BOM 变化");
  assert.deepEqual(result.findings.filter(f => !isBom(f)).map(semantic), original.findings.map(semantic));
  const html = await readFile(join(dest,"report.html"), "utf8");
  assert.ok(html.includes("BoardGuard") && html.length > 1000);
  rows.push({name, status, exit, baseSha256: result.inputs.baseSha256, candidateSha256: result.inputs.candidateSha256,
    policySha256: manifest[policy + ".json"], resultSha256: sha(await readFile(join(dest, "result.json"))),
    reportSha256: sha(await readFile(join(dest, "report.html"))), diffSha256: sha(await readFile(join(dest, "diff.json")))});
}
assert.equal(rows[0].diffSha256, rows[1].diffSha256, "同一份候选换规则不得改变独立差异");
await writeFile(join(out,"replay-proof.json"), JSON.stringify({
  mode:"stored-eda-evidence-offline-replay", node:process.version, platform:process.platform,
  verifiedEvidenceFiles:Object.keys(checked).length, rows,
  limits:"非实时采集；非第二台 Windows；非真人盲测。"
}, null, 2) + "\n", {flag:"wx"});
console.log("固定的 Windows EDA 原证据：6 条离线复跑完成。");
