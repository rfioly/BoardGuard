import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";

test("CLI preview and policy template never signal acceptance",()=>{
 const d=mkdtempSync(join(tmpdir(),"boardguard-experimental-cli-"));
 try {
  const run=(...args)=>spawnSync(process.execPath,["src/cli.ts",...args],{encoding:"utf8"});
  const preview=join(d,"preview"), approval=join(d,"template");
  const base="examples/eda-original/T0-baseline", candidate="examples/eda-original/T3-only-r-one";
  const p=run("preview","--base",base,"--candidate",candidate,"--out",preview);
  assert.equal(p.status,2,p.stderr);
  const diff=JSON.parse(readFileSync(join(preview,"preview.json"),"utf8"));
  assert.equal(diff.status,"needs-eda-verify");
  assert.ok(diff.changes.some(r=>r.ref==="R1"&&r.before==="1kΩ"&&r.after==="2kΩ"));
  const q=run("policy-template","--base","examples/base.json","--out",approval);
  assert.equal(q.status,2,q.stderr);
  const policy=JSON.parse(readFileSync(join(approval,"policy.json"),"utf8"));
  const index=JSON.parse(readFileSync(join(approval,"page-map.json"),"utf8"));
  assert.equal(policy.confirmed,false);
  assert.equal(index.approved,false);
  const r=run("replay","--base","examples/base.json","--candidate","examples/pass.json","--policy",join(approval,"policy.json"),"--out",join(d,"verify"));
  assert.equal(r.status,2,r.stderr);
 }finally{rmSync(d,{recursive:true,force:true});}
});
