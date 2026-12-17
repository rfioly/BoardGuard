import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,writeFile,rm,cp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {previewLooseProject,compareLooseProjects} from "../src/l1-reader.ts";

const samples="examples/eda-original";
const fixture=(id:string)=>join(samples,id);
const sheet=(d:string)=>join(d,"sch","Divider","P1.esch2");
const sha=async(p:string)=>createHash("sha256").update(await readFile(p)).digest("hex");

test("loose raw preview detects one actual resistor value change without emitting sign-off",async()=>{
  const base=fixture("T0-baseline"),candidate=fixture("T3-only-r-one");
  const before=await Promise.all([sha(sheet(base)),sha(sheet(candidate))]);
  const result=await compareLooseProjects(base,candidate);
  assert.equal(result.status,"needs-eda-verify");
  assert.equal(result.source,"loose-file-preview");
  assert.match(result.base.designContentSha256??"",/^[a-f0-9]{64}$/);
  assert.notEqual(result.base.designContentSha256,result.candidate.designContentSha256);
  assert.deepEqual(result.changes,[{page:"e9f1122f3aa4596f",ref:"R1",field:"Value",before:"1kΩ",after:"2kΩ"}]);
  assert.ok(result.base.issues.some(x=>x.code==="formula-or-unresolved-attribute"));
  assert.ok(!Object.hasOwn(result.base.pages.find(x=>x.title==="P1")!.parts[0].properties,"Name"));
  assert.deepEqual(await Promise.all([sha(sheet(base)),sha(sheet(candidate))]),before);
});
test("archived project remains unsupported and absent manifest page is not an inferred deletion",async()=>{
  const archive=await previewLooseProject("unopened.epro2");
  assert.equal(archive.status,"needs-eda-verify");
  assert.ok(archive.issues.some(x=>x.code==="archive-needs-official-import"));
  const r=await compareLooseProjects(fixture("T0-baseline"),fixture("T4-missing-page"));
  assert.ok(r.issues.some(x=>x.code==="page-only-in-base-manifest"));
  assert.ok(!r.changes.some(x=>x.ref==="R2"));
});
test("known child layout, version and parser coverage bound a diagnostic digest",async()=>{
 const tmp=await mkdtemp(join(tmpdir(),"boardguard-preview-"));
 try{
  const dir=join(tmp,"copy");await cp(fixture("T0-baseline"),dir,{recursive:true});
  const a=await previewLooseProject(dir);
  await writeFile(join(dir,"notes.txt"),"notes");
  const path=sheet(dir);
  const body=await readFile(path,"utf8");
  await writeFile(path,body.replace(/"ticket":1,/u,'"ticket":501,').replace(/"updateTime":1797500766913/u,'"updateTime":1797500766999'));
  const b=await previewLooseProject(dir);
  assert.equal(a.designContentSha256,b.designContentSha256);
  // Generic unsupported version, not a vulnerability reproduction.
  await writeFile(path,body.replace(/4\.1\.128/g,"4.1.200"));
  const c=await previewLooseProject(dir);
  assert.equal(c.designContentSha256,null);
  assert.ok(c.issues.some(x=>x.code==="unknown-document-schema"));
 }finally{await rm(tmp,{recursive:true,force:true});}
});
