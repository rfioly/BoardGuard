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