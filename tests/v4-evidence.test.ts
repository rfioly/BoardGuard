import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {inspectBase,makePolicy,reviewActive} from "../src/v4-core.ts";
import {parseStrictJson} from "../src/strict-json.ts";
import {v4Report} from "../src/v4-report.ts";

const read=(path:string)=>readFileSync(new URL("../evidence/v4-1217/"+path,import.meta.url));
const get=(path:string):any=>parseStrictJson(read(path+".json"));
for (const [name,expected] of Object.entries({
  "multi-vs-swap":"pass","split-vs-split-swap":"pass","linked-vs-rewired":"block",
  "linked-vs-multi":"block","linked-vs-renamed":"pass",
})) test("reproduce EDA recording "+name,()=>{
  const at=(item:string)=>get(name+"/"+item);
  const r=reviewActive(at("base"),at("candidate"),at("policy"));
  assert.equal(r.status,expected);
  assert.deepEqual({...r,mode:"v4-review"},at("result"));
  assert.equal(v4Report(r,true),read(name+"/report.html").toString().replaceAll("\r\n","\n"));
});
test("shipped templates preserve human confirmation and incomplete netlist diagnostics",()=>{
  for (const name of ["template","no-netlist"]){
    const s=get(name+"/snapshot"),check=inspectBase(s);
    assert.deepEqual(check,get(name+"/coverage"));
    assert.equal(check.issues.length===0,name==="template");
    assert.deepEqual(makePolicy(s),get(name+"/policy"));
  }
});
test("packaged bytes match the recorded EDA panel test",()=>{
  const pkg=readFileSync(new URL("../extension/boardguard_v4.0.0.eext",import.meta.url));
  assert.equal(createHash("sha256").update(pkg).digest("hex"),get("panel").packageSha256);
});
test("original 4.0.3 package matches its recorded EDA smoke",()=>{
  const record=get("../v4-403/panel");
  const bundle=read("../../extension/boardguard_v4.0.3.eext");
  assert.equal(createHash("sha256").update(bundle).digest("hex"),record.packageSha256);
  assert.deepEqual([record.initial,record.status,record.actualDom],["pass","block",true]);
  assert.notEqual(record.origin,record.page);
  assert.equal(record.ids.length,1);
});
test("4.0.4 marketplace archive is the separately verified packaging-only artifact",()=>{
  const bundle=read("../../extension/boardguard_v4.0.4.eext");
  assert.equal(createHash("sha256").update(bundle).digest("hex"),
    "b18e80a3daa4364844e0fd223e286bf43db592ce2e9bcdd684d4082468480cee");
});
test("same target and baseline, exactly one cross-page wire repaired",()=>{
  const policy=get("../v4-403/policy");
  const results=["rewired","fixed"].map(name=>{
    const at=(file:string)=>get("../v4-403/"+name+"/"+file);
    assert.deepEqual(at("policy"),policy);
    const r=reviewActive(at("base"),at("candidate"),policy);
    assert.deepEqual({...r,mode:"v4-review"},at("result"));
    assert.equal(r.findings.filter(f=>f.type==="authorized").length,1);
    return r;
  });
  assert.deepEqual(results.map(r=>r.status),["block","pass"]);
  assert.equal(results[0].baseDigest,results[1].baseDigest);
  assert.equal(results[0].findings.filter(f=>f.type==="connection").length,3);
  assert.equal(results[1].findings.length,1);
});
