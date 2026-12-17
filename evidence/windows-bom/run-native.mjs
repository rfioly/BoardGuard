import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const [fixtureDir, lceda, outputDir, ...extra] = process.argv.slice(2);
assert(fixtureDir && lceda && isAbsolute(lceda) && outputDir && !extra.length,
  "用法：node evidence/windows-bom/run-native.mjs 已解压的固定样本目录 绝对EDA程序路径 新输出目录");
const root = await realpath(fixtureDir);
const requested = resolve(outputDir);
const out = join(await realpath(dirname(requested)), basename(requested));
const rel = relative(root, out);
assert(isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep), "新输出目录必须在固定样本目录外");
const cli = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const json = async f => JSON.parse(await readFile(f, "utf8"));
const evidence = await readFile(join(root,"native-getters-evidence.json"));
assert.equal(sha(evidence), "96be0bad0b8a0912914cd88e9f3381cc41555e62271bf2fb0ba8dab7f66f6fb8", "固定原生样本的证据清单摘要有误");
const manifest = JSON.parse(evidence);
const names = ["BOM-control", "BOM-R2-excluded", "BOM-R2-manufacturer"];
async function ensureFixtures() {
  for (const tag of names) {
    const rows = manifest.data.find(x=>x.tag===tag);
    for (const [name, digest] of Object.entries(rows.files)) {
      const parts = [tag,...name.split("\\")];
      const input = join(root,...parts);
      assert.equal(relative(root,await realpath(input)),join(...parts),"样本路径不得重定向");
      assert.equal(sha(await readFile(input)),digest,tag+" 文件摘要不一致："+name);
    }
  }
}
await ensureFixtures();
await mkdir(out);
function cliRun(args, expected) {
  const command = spawnSync(process.execPath,[cli,...args],{encoding:"utf8",timeout:120000});
  if (command.error) throw command.error;
  assert.equal(command.status,expected,args[0]+"："+command.stderr);
  return command.status;
}
const project = k => join(root,k,"boardguard-divider.eprj3");
const capture = k => join(out,"capture-"+k);
for (const name of names) cliRun(["capture","--project",project(name),"--lceda",lceda,"--out",capture(name)],0);
const archived = k => join(capture(k),"snapshot.json");
const first = await json(archived(names[0]));
assert.equal(first.source,"eda");
assert.equal(first.schemaVersion,2);
const rule = join(out,"control-policy.json");
await writeFile(rule,JSON.stringify({schemaVersion:1,confirmed:true,baseSha256:first.sha256,required:[],allow:[]})+"\n",{flag:"wx"});
const rows = [];
for (const [i,name] of names.entries()) {
  const dest = join(out,"report-"+name);
  const exit = cliRun(["replay","--base",archived(names[0]),"--candidate",archived(name),"--policy",rule,"--out",dest],i===0?0:1);
  const result = await json(join(dest,"result.json"));
  const snap = await json(archived(name));
  const compact = s => s.pages.flatMap(p=>p.components.map(c=>[p.id,c.ref,c.value]));
  assert.deepEqual(compact(snap),compact(first),"BOM 见证中器件和阻值不可变化");
  const fields = result.findings.filter(f=>f.severity==="block").map(({page,ref,field,before,after})=>({page,ref,field,before,after}));
  const expected = [[],["bom.addIntoBom"],["bom.manufacturer","bom.manufacturerId"]][i];
  assert.deepEqual(fields.map(f=>f.field).sort(),expected);
  assert.ok(fields.every(f=>f.ref==="R2"&&f.page===first.pages.find(p=>p.components.some(c=>c.ref==="R2")).id));
  rows.push({name,exit,status:result.status,fields,sha256:snap.sha256});
}
await ensureFixtures();
await writeFile(join(out,"native-bom-proof.json"),JSON.stringify({platform:process.platform,node:process.version,inputsUnchanged:true,
  meaning:"Windows 原理图器件 BOM 属性实采，随后以固定空授权离线比对；非 PCB 成品 BOM或装配验收。",rows},null,2)+"\n",{flag:"wx"});
console.log("BOM 固定样本三组完成：对照通过，R2 排除及厂商变化拦截。");
