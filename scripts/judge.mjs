// Run the same public CLI as the evaluator. No EDA, model calls, or npm installs.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const root=resolve(import.meta.dirname,"..");
const out=join(root,"out");
mkdirSync(out,{recursive:true});
const run=mkdtempSync(join(out,"judge-"));
function invoke(name,expected,...args) {
  const folder=join(run,name);
  const r=spawnSync(process.execPath,["src/cli.ts",...args,"--out",folder],
    {cwd:root,encoding:"utf8",windowsHide:true});
  if (r.error) throw r.error;
  assert.equal(r.status,expected,name+" "+r.stderr);
  return JSON.parse(readFileSync(join(folder,args[0]==="draft"?"draft.json":"result.json"),"utf8"));
}
console.log("BoardGuard · 离线验收复现\n输出目录 "+run);
for (const [name,expected,connections,authorized,renamed] of [
  ["v4-403/rewired","block",3,1,0],
  ["v4-403/fixed","pass",0,1,0],
  ["v4-1217/multi-vs-swap","pass",0,1,0],
  ["v4-1217/linked-vs-rewired","block",3,0,0],
  ["v4-1217/linked-vs-renamed","pass",0,0,1]
]) {
  const id=name.split("/")[1], dir="evidence/"+name+"/";
  const r=invoke(id,expected==="pass"?0:1,"v4-replay","--base",dir+"base.json",
    "--candidate",dir+"candidate.json","--policy",dir+"policy.json");
  assert.equal(r.status,expected);
  const count=type=>r.findings.filter(f=>f.type===type).length;
  assert.deepEqual([count("connection"),count("authorized"),count("net-rename")],[connections,authorized,renamed]);
  if(id==="multi-vs-swap") assert.equal(count("renumber"),2);
  console.log(id+" · "+r.status+" · 授权改值 "+authorized+" · 连接差异 "+connections+" · "+id+"/report.html");
}
for(const name of ["clear","ambiguous","widen"]) {
  const path="evidence/model-20261217/"+name;
  const ready=name==="clear";
  const r=invoke("draft-"+name,ready?0:2,"draft","--base","examples/base.json",
    "--request",path+".txt","--model-output",path+".model.json");
  assert.equal(r.confirmed,false);
  assert.equal(r.status,ready?"ready":"clarify");
  assert.deepEqual(r.required.map(x=>x.ref),ready?["R1"]:[]);
  console.log("草稿 "+name+" · "+r.status+" · 未授权");
}
console.log("5 组原理图回放和 3 组草稿核对符合预期。含预期拦截，不代表全部设计通过。");