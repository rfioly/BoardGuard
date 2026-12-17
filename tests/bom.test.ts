// Synthetic snapshots only. No app installation, real project, model or network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync,readFileSync,writeFileSync,rmSync,existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { prepareModelInput,prepareDraft } from "../src/assist.ts";
import { diffSnapshots } from "../src/diff.ts";
import { review } from "../src/review.ts";

const cli = fileURLToPath(new URL("../src/cli.ts",import.meta.url));
const example = (name:string) => readFileSync(new URL("../examples/"+name,import.meta.url),"utf8");
const load = (name:string) => JSON.parse(example(name+".json"));
function current(name:string) {
  const snap=load(name);
  snap.schemaVersion=2;
  for (const page of snap.pages) for (const part of page.components) {
    part.bom={addIntoBom:true,manufacturer:"",manufacturerId:"",supplier:"",supplierId:""};
  }
  return snap;
}
function run(t:TestContext,a:any,b:any,policy:any,expected:number) {
  const root=mkdtempSync(join(tmpdir(),"bg-bom-test-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  for (const [k,value] of Object.entries({a,b,policy})) writeFileSync(join(root,k),JSON.stringify(value));
  const p=spawnSync(process.execPath,[cli,"replay","--base","a","--candidate","b","--policy","policy","--out","report"],
    {cwd:root,encoding:"utf8",timeout:15000});
  assert.equal(p.status,expected,p.stderr||p.stdout||String(p.error));
  const content=(f:string)=>readFileSync(join(root,"report",f),"utf8");
  if(expected===3) { assert.equal(existsSync(join(root,"report")),false); return; }
  return {report:content("report.html"),diff:JSON.parse(content("diff.json")),result:JSON.parse(content("result.json"))};
}

test("CLI: R1 target met; excluding R2 blocks even with Value permission, diff independent of policy",t=>{
  const a=current("base"),b=current("pass");
  b.pages[1].components[0].bom.addIntoBom=false;
  const p=run(t,a,b,load("policy"),1)!;
  const q=run(t,a,b,load("policy-allow-r2"),1)!;
  assert.equal(p.result.coverage.bom,"checked");
  assert.equal(p.diff.coverage.bom,"checked");
  assert.deepEqual(p.diff,q.diff);
  assert.ok(p.result.findings.some((f:any)=>f.type==="target-met"&&f.ref==="R1"));
  const expected={page:"P2",ref:"R2",field:"bom.addIntoBom",before:"true",after:"false"};
  const {message,...block}=p.result.findings.find((f:any)=>f.type==="bom-changed");
  assert.deepEqual(block,{...expected,type:"bom-changed",severity:"block"});
  assert.deepEqual(p.diff.changes.filter((f:any)=>f.ref==="R2"),[{...expected,change:"modified"}]);
  assert.match(p.report,/不加入 BOM.*R2.*bom\.addIntoBom.*true.*false/s);
});

test("CLI: four independent protected BOM text fields and escaped report; unconfirmed policy only reviews",t=>{
  const a=current("base"),b=current("pass");
  Object.assign(b.pages[1].components[0].bom,{manufacturer:"<b>literal</b>",manufacturerId:"ID-47",supplier:"sample",supplierId:"REF"});
  const p=run(t,a,b,load("policy"),1)!;
  assert.deepEqual(p.diff.changes.filter((c:any)=>c.ref==="R2").map((c:any)=>c.field),
    ["bom.manufacturer","bom.manufacturerId","bom.supplier","bom.supplierId"]);
  assert.match(p.report,/&lt;b&gt;literal&lt;\/b&gt;/);
  assert.ok(!p.report.includes("<b>literal</b>"));
  const q=run(t,a,b,{...load("policy"),confirmed:false},2)!;
  assert.deepEqual(p.diff,q.diff);
  assert.ok(q.result.findings.every((f:any)=>f.severity!=="block"));
});

test("CLI: explicit false stays observable; a missing observation is review, not unchanged",t=>{
  const a=current("base"),b=current("pass");
  a.pages[1].components[0].bom.addIntoBom=false;
  b.pages[1].components[0].bom.addIntoBom=false;
  assert.equal(run(t,a,b,load("policy"),0)!.result.coverage.bom,"checked");
  b.pages[1].components[0].bom.addIntoBom=null;
  const r=run(t,a,b,load("policy"),2)!;
  assert.equal(r.result.coverage.bom,"partial");
  assert.equal(r.diff.coverage.bom,"partial");
  assert.ok(r.result.findings.some((f:any)=>f.type==="bom-unavailable"&&f.before==="false"&&f.after===undefined));
  assert.ok(r.diff.gaps.some((g:any)=>g.reason==="bom-unavailable"&&g.ref==="R2"&&g.field==="bom.addIntoBom"));
  assert.match(r.report,/BOM 证据不全/);
  a.pages[1].components[0].bom.addIntoBom=null;
  assert.equal(review(a,b,load("policy")).status,"review");
  b.pages[1].components[0].bom.supplier="X";
  assert.equal(review(a,b,load("policy")).status,"block");
});

test("CLI: two legacy snapshots remain explicitly scoped, mixed versions cannot pass",t=>{
  const legacy=run(t,load("base"),load("pass"),load("policy"),0)!;
  assert.equal(legacy.result.coverage.bom,"not-checked");
  assert.equal(legacy.diff.coverage.bom,"not-checked");
  assert.match(legacy.report,/未检查 BOM/);
  const r=run(t,current("base"),load("pass"),load("policy"),2)!;
  assert.ok(r.result.findings.some((f:any)=>f.type==="bom-snapshot-version"));
  assert.equal(r.diff.coverage.bom,"partial");
  assert.equal(review(load("base"),current("pass"),load("policy")).status,"review");
});

test("CLI: BOM schema is closed and typed, policy cannot authorize BOM changes with unknown rules",t=>{
  const a=current("base");
  for (const update of [{addIntoBom:"no"},{supplier:10},{vendor:"invented"},{manufacturerId:undefined}]) {
    const b=current("pass");
    Object.assign(b.pages[1].components[0].bom,update);
    run(t,a,b,load("policy"),3);
  }
  const b=current("pass");
  delete b.pages[1].components[0].bom;
  run(t,a,b,load("policy"),3);
  const policy=load("policy-allow-r2");
  policy.allow[0].field="bom.addIntoBom";
  run(t,a,current("pass"),policy,3);
});

test("duplicate identity cannot prove BOM change; contradictory same-digest reads and missing pages review",()=>{
  const a=current("base"),b=current("pass");
  b.pages[1].components.push(structuredClone(b.pages[1].components[0]));
  b.pages[1].components[0].bom.addIntoBom=false;
  const r=review(a,b,load("policy"));
  assert.equal(r.status,"review");
  assert.ok(!r.findings.some(f=>f.type==="bom-changed"));
  assert.equal(diffSnapshots(a,b).coverage.bom,"partial");
  assert.equal(review(a,current("missing-page"),load("policy")).coverage.bom,"partial");
  a.source="eda";  // synthetic contradiction, NOT native evidence
  const c=structuredClone(a);
  c.pages[1].components[0].bom.manufacturer="Untrusted";
  assert.equal(review(a,c,{...load("policy"),required:[]}).status,"review");
  assert.ok(diffSnapshots(a,c).gaps.some(g=>g.reason==="same-digest-different-read"));
  c.pages[1].components[0].bom.manufacturer="";
  c.pages[1].components[0].bom=Object.fromEntries(Object.entries(c.pages[1].components[0].bom).reverse());
  assert.equal(review(a,c,{...load("policy"),required:[]}).status,"pass");
});

test("BOM never leaks into value-only model projection and cannot create wider permissions",()=>{
  const a=current("base");
  a.pages[0].components[0].bom.supplier="PRIVATE-TEST";
  const request=example("assist/request.txt");
  assert.deepEqual(prepareModelInput(a,request),load("assist/input"));
  const draft=prepareDraft(a,request,load("assist/model.fixture"));
  assert.equal(draft.status,"ready");
  assert.equal(draft.confirmed,false);
  assert.ok(!JSON.stringify(draft).includes("PRIVATE-TEST"));
});

test("CLI: no checked BOM coverage for an added or removed component, even when other pairs were observed",t=>{
  for (const action of ["added","removed"]) {
    const a=current("base"),b=current("pass");
    if (action==="added") {
      b.pages[0].components.push({...b.pages[0].components[1],ref:"C2"});
    } else {
      b.pages[0].components.pop();
    }
    const r=run(t,a,b,load("policy"),1)!;
    assert.ok(r.result.findings.some((f:any)=>f.type===action));
    assert.equal(r.result.coverage.bom,"partial");
    assert.equal(r.diff.coverage.bom,"partial");
    assert.match(r.report,/BOM 证据不全/);
  }
});

test("CLI: unknown identity and absent optional getter evidence review without a separate block",t=>{
  const a=current("base"),b=current("pass");
  b.pages[1].components[0].bom.supplier=null;
  const partial=run(t,a,b,load("policy"),2)!;
  assert.equal(partial.diff.coverage.bom,"partial");
  assert.equal(partial.result.coverage.bom,"partial");
  assert.ok(partial.result.findings.every((f:any)=>f.severity!=="block"));
  const c=current("pass");
  c.pages[1].components[0].ref="R?";
  const ambiguous=run(t,a,c,load("policy"),2)!;
  assert.equal(ambiguous.diff.coverage.bom,"partial");
  assert.equal(ambiguous.result.coverage.bom,"partial");
  assert.ok(ambiguous.result.findings.every((f:any)=>f.type!=="bom-changed"));
});
