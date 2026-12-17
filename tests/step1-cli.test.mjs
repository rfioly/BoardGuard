import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
test("standalone schematic page is visible but never granted project authority",()=>{
 const d=mkdtempSync(join(tmpdir(),"boardguard-step1-cli-"));
 try{
  const src="examples/eda-original/T0-baseline/sch/Divider/P1.esch2";
  const out=join(d,"sheet");
  const r=spawnSync(process.execPath,["src/cli.ts","inspect-design","--project",src,"--out",out],{encoding:"utf8"});
  assert.equal(r.status,2,r.stderr);
  const preview=JSON.parse(readFileSync(join(out,"preview.json"),"utf8"));
  assert.equal(preview.status,"needs-eda-verify");
  assert.equal(preview.designContentSha256,null);
  assert.equal(preview.pages[0].parts[0].ref,"R1");
  assert(preview.issues.some(x=>x.code==="standalone-page-no-project-manifest"));
 }finally{rmSync(d,{recursive:true,force:true});}
});
