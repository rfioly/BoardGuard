// Verify this checkout using shipped synthetic inputs and, optionally, pinned native archives.
// No dependency downloads, editor sessions, network calls, commits or publishing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const [folder, flag, archive, ...extra] = process.argv.slice(2);
if (!folder || (!flag && archive) || (flag && (flag !== "--frozen" || !archive)) || extra.length)
  throw Error("用法：node scripts/verify-candidate.mjs 新输出目录 [--frozen 已解压的固定 V2 归档目录]");
assert.ok(Number(process.versions.node.split(".")[0]) >= 24, "需要 Node.js 24 或更高版本");

const root = fileURLToPath(new URL("../", import.meta.url));
const requested = resolve(folder);
const out = join(await realpath(dirname(requested)), basename(requested));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const reportFile = join(out, "candidate-verification.json");
const readJson = async path => JSON.parse(await readFile(path, "utf8"));

const frozen = archive ? await realpath(archive) : null;
if (frozen) {
  const inside = relative(frozen,out);
  assert.ok(isAbsolute(inside) || inside === ".." || inside.startsWith(".."+sep), "输出目录必须在归档输入之外");
}
await mkdir(out);

const run = (args, timeout = 30_000) =>
  spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout, maxBuffer: 16_000_000 });

const git = (...args) => {
  const x = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 3000, maxBuffer: 1_000_000 });
  return x.status === 0 && !x.error ? x.stdout.trim() : null;
};
const head = git("rev-parse", "--verify", "HEAD");
const tree = git("status", "--porcelain", "--untracked-files=normal");
const provenance = {
  commit: head && /^[0-9a-f]{40,64}$/.test(head) ? head : null,
  cleanWorkingTree: tree === null ? null : tree === "",
};
const proof = {
  schemaVersion: 1,
  evidenceMode: "offline-candidate-verification",
  node: process.version,
  platform: process.platform,
  ...provenance,
  verdict: "failed",
  tests: null,
  syntheticRuns: [],
  frozenReplay: { status: "not-run" },
  limits: "仅自动测试、合成场景及可选固定快照离线回放；不启动 EDA 或模型，不是新增真机、盲测、制板许可或赛事提交。",
};

async function checks() {
  const tests = run(["--test"], 300_000);
  await writeFile(join(out,"tests.log"), (tests.stdout ?? "") + (tests.stderr ?? ""), {flag:"wx"});
  proof.tests = { exit: tests.status, log: "tests.log", timedOut: tests.error?.code === "ETIMEDOUT" };
  assert.ifError(tests.error);
  assert.equal(tests.status, 0, "自动测试失败：详见 tests.log");

  const samples = [
    ["only-R1","pass.json",0,"pass","通过","target-met","P1","R1"],
    ["extra-R2","extra-r2.json",1,"block","拦截","unauthorized","P2","R2"],
    ["missing-page","missing-page.json",2,"review","待复核","missing-page","P2",null],
    ["missed-goal","unchanged.json",1,"block","拦截","target-missed","P1","R1"],
  ];
  const policy = join(root,"examples","policy.json");
  const base = join(root,"examples","base.json");
  const policySha256 = digest(await readFile(policy));
  const basis = await readJson(base);
  for (const [name, candidateName, code, status, label, finding, page, ref] of samples) {
    const candidate = join(root,"examples",candidateName);
    const dest = join(out,name);
    const replay = run(["src/cli.ts","replay","--base",base,"--candidate",candidate,"--policy",policy,"--out",dest]);
    assert.ifError(replay.error);
    assert.equal(replay.status,code,`${name}：退出码与预期不符`);
    const result = await readJson(join(dest,"result.json"));
    const current = await readJson(candidate);
    assert.equal(result.status,status);
    assert.equal(result.evidence,"fixture");
    assert.equal(result.inputs.mode,"replay");
    assert.equal(result.inputs.policySha256,policySha256);
    assert.equal(result.inputs.baseSha256,basis.sha256);
    assert.equal(result.inputs.candidateSha256,current.sha256);
    assert.equal(result.coverage.pins,"not-checked");
    assert.ok(result.findings.some(f=>f.type===finding && f.page===page && (f.ref??null)===ref),name+"：证据定位不符");
    if (name === "missing-page")
      assert.ok(!result.findings.some(f=>f.page===page && f.type==="removed"),"不能把缺页当作器件删除");
    const html = await readFile(join(dest,"report.html"),"utf8");
    assert.ok(html.includes(label) && html.includes(policySha256),name+"：HTML 缺少结论或授权摘要");
    const diff = await readJson(join(dest,"diff.json"));
    assert.equal(diff.baseSha256,basis.sha256);
    assert.equal(diff.candidateSha256,current.sha256);
    if (name === "missed-goal") assert.deepEqual(diff.changes, []);
    proof.syntheticRuns.push({ name, status, exit:code, finding, page, ref,
      report: name+"/report.html", result: name+"/result.json", diff: name+"/diff.json" });
  }

  if (frozen) {
    const dest = join(out,"frozen-replay");
    proof.frozenReplay = { status:"failed" };
    const replay = run(["evidence/windows-v2/replay-frozen.mjs",frozen,dest],120_000);
    assert.ifError(replay.error);
    assert.equal(replay.status,0,"固定实机快照回放失败");
    const showcase = run(["evidence/windows-v2/showcase.mjs",dest]);
    assert.ifError(showcase.error);
    assert.equal(showcase.status,0,"固定实机快照演示页校验失败");
    const record = await readJson(join(dest,"replay-proof.json"));
    assert.equal(record.mode,"stored-eda-evidence-offline-replay");
    assert.equal(record.rows.length,6);
    assert.equal(record.rows[0].diffSha256,record.rows[1].diffSha256);
    proof.frozenReplay = { status:"passed", cases:record.rows.length, files:record.verifiedEvidenceFiles,
      proof:"frozen-replay/replay-proof.json", showcase:"frozen-replay/showcase.html" };
  }
}

try {
  await checks();
  proof.verdict = "passed";
} catch (e) {
  proof.failure = e instanceof Error ? e.message : "检查失败";
  process.exitCode = 1;
}
await writeFile(reportFile, JSON.stringify(proof,null,2)+"\n",{flag:"wx"});
console.log((proof.verdict === "passed" ? "离线候选复核通过：" : "离线候选复核失败：")+reportFile);
