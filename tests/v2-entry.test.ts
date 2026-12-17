import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {diffSnapshots} from "../src/diff.ts";
const json=(f:string)=>JSON.parse(readFileSync(f,"utf8"));
const run=(args:string[])=>spawnSync(process.execPath,["src/cli.ts",...args],{encoding:"utf8",timeout:10000});
const check=(x:ReturnType<typeof run>,code:number)=>assert.equal(x.status,code,x.stderr||x.stdout||String(x.error));

test("standalone semantic diff does not infer removal from a missing page",()=>{
 const b=json("examples/base.json"), p=json("examples/missing-page.json");
 const r=diffSnapshots(b,p);
 assert.ok(r.gaps.some(x=>x.page==="P2"));
 assert.ok(r.changes.every(x=>x.page!=="P2"));
 assert.equal(r.coverage.pins,"not-checked");
});
test("same candidate P/Q; Q requires exact R2 target rather than allowing arbitrary changes",()=>{
 const t=mkdtempSync(join(tmpdir(),"boardguard-v2-cases-"));
 try{
  const p=json("examples/policy.json");
  const candidate=json("examples/extra-r2.json");
  candidate.pages.find((x:any)=>x.id==="P2").components.find((x:any)=>x.ref==="R2").value="4.7kΩ";
  const q={...p,required:[...p.required,{page:"P2",ref:"R2",field:"value",from:"10kΩ",to:"4.7kΩ"}],allow:p.allow};
  const cPath=join(t,"same.json"),qPath=join(t,"q.json");
  writeFileSync(cPath,JSON.stringify(candidate));
  writeFileSync(qPath,JSON.stringify(q));
  const args=["replay","--base","examples/base.json","--candidate",cPath];
  check(run([...args,"--policy","examples/policy.json","--out",join(t,"P")]),1);
  check(run([...args,"--policy",qPath,"--out",join(t,"Q")]),0);
  assert.deepEqual(json(join(t,"P","diff.json")),json(join(t,"Q","diff.json")));
  const r=json(join(t,"Q","result.json"));
  assert.ok(r.findings.some((f:any)=>f.ref==="R2"&&f.type==="target-met"));
  candidate.pages.find((x:any)=>x.id==="P2").components.find((x:any)=>x.ref==="R2").value="8kΩ";
  writeFileSync(cPath,JSON.stringify(candidate));
  check(run([...args,"--policy",qPath,"--out",join(t,"wrong-R2")]),1);
 }finally{rmSync(t,{recursive:true,force:true});}
});
