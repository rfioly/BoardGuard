import {createHash} from "node:crypto";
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

test("an allowed resistor edit must still have a parseable value; report is bound to exact policy bytes",()=>{
 const t=mkdtempSync(join(tmpdir(),"boardguard-policy-evidence-"));
 try{
  const p=json("examples/policy.json");
  const candidate=json("examples/pass.json");
  const r2=candidate.pages.find((x:any)=>x.id==="P2").components.find((x:any)=>x.ref==="R2");
  const allow={page:"P2",ref:"R2",field:"value"};
  const narrow=join(t,"narrow.json"),wide=join(t,"wide.json"),wideCompact=join(t,"wide-compact.json"),c=join(t,"candidate.json");
  writeFileSync(narrow,JSON.stringify(p,null,2));
  const broad={...p,allow:[...p.allow,allow]};
  writeFileSync(wide,JSON.stringify(broad,null,2)+"\n");
  writeFileSync(wideCompact,JSON.stringify(broad));
  const exec=(which:string,name:string,exit:number)=>{
   const out=join(t,name);
   check(run(["replay","--base","examples/base.json","--candidate",c,"--policy",which,"--out",out]),exit);
   const r=json(join(out,"result.json"));
   assert.equal(r.inputs.policySha256,createHash("sha256").update(readFileSync(which)).digest("hex"));
   assert.ok(readFileSync(join(out,"report.html"),"utf8").includes(r.inputs.policySha256));
   return {r, diff:readFileSync(join(out,"diff.json"))};
  };
  writeFileSync(c,JSON.stringify(candidate));
  const a=exec(narrow,"narrow",0), b=exec(wide,"wide",0), b2=exec(wideCompact,"same-semantics",0);
  assert.notEqual(a.r.inputs.policySha256,b.r.inputs.policySha256);
  assert.notEqual(b.r.inputs.policySha256,b2.r.inputs.policySha256);
  assert.deepEqual(b.r.authorization,b2.r.authorization);
  assert.deepEqual(b.r.authorization.allow,broad.allow);
  assert.deepEqual(a.diff,b.diff);
  assert.deepEqual(b.diff,b2.diff);
  for(const [value,exit,type,name] of [
   ["???",2,"unknown-quantity","unknown"],
   ["12kΩ",0,"allowed","allowed"],
   ["10000Ω",0,"equivalent","equivalent"],
  ] as const){
   r2.value=value;
   writeFileSync(c,JSON.stringify(candidate));
   const {r}=exec(wide,name,exit);
   assert.ok(r.findings.some((f:any)=>f.ref==="R2"&&f.type===type));
  }
 }finally{rmSync(t,{recursive:true,force:true});}
});
