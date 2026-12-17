import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createDesignPolicy } from "../src/design-anchor.ts";
import { reviewBoundDesign } from "../src/design-review.ts";

const part={ref:"R1",primitive:"primitive-1",bom:{addIntoBom:true,manufacturer:"",manufacturerId:"",supplier:"",supplierId:""},
 device:{name:"={Value}",addIntoPcb:false,footprint:"",footprintName:"",deviceUuid:"local-r",deviceLibraryUuid:"",
  uniqueId:"uid-1",subPartName:"",valuePresent:true,ratings:{}}};
const manifest={profile:{sheets:{p1:{uuid:"p1",title:"Power",schematic_uuid:"s1"}},
 schematics:{s1:{uuid:"s1",name:"Main"}}}};

function makeProjects(t:TestContext){
 const folder=mkdtempSync(join(tmpdir(),"boardguard-scope-preview-"));
 t.after(()=>rmSync(folder,{recursive:true,force:true}));
 const executable=join(folder,"lceda-pro");
 const values={base:"1kΩ",candidate:"2kΩ",wrong:"3kΩ",unknown:"??"};
 const projects=Object.fromEntries(Object.entries(values).map(([key,value])=>{
  const dir=join(folder,key);
  mkdirSync(dir);
  const source=join(dir,"circuit.eprj3");
  writeFileSync(source,JSON.stringify(manifest));
  writeFileSync(join(dir,"value.txt"),value);
  return [key,source];
 }));
 writeFileSync(executable,`#!/usr/bin/env node
const fs=require("node:fs"), path=require("node:path");
const [cmd,...args]=process.argv.slice(2), at=k=>args[args.indexOf(k)+1];
const state=process.argv[1]+".state", sessionId="4bd90306-976f-4212-8355-34cb4cc6b109";
let v;
if(cmd==="doctor")v={connected:true,versionMatch:true,resultChannel:true,bridgeVersion:"4.1.128.eafc08c8"};
else if(cmd==="open"){fs.writeFileSync(state,at("--path"),{flag:"wx"});v={sessionId,headless:true,path:at("--path"),renderId:3};}
else if(cmd==="invoke"){
 const observed=fs.readFileSync(path.join(path.dirname(fs.readFileSync(state,"utf8")),"value.txt"),"utf8");
 v={project:"q",expectedPages:["p1"],pages:[{id:"p1",schematic:"s1",total:1,skipped:0,
  parts:[{...${JSON.stringify(part)},value:observed}],issues:[],emptyProof:"not-needed"}],protocol:3};
}
else if(cmd==="session"){fs.unlinkSync(state);v={sessionId,status:"closed",headless:true};}
else process.exit(3);
console.log(JSON.stringify({ok:true,value:v,logs:[],durationMs:0}));
`,{mode:0o700});
 return {...projects,executable};
}

test("fresh scoped pair yields within-scope, block or review without an overall PASS",
 {skip:process.platform==="win32"},async t=>{
 const {base,candidate,wrong,unknown,executable}=makeProjects(t);
 const issued=await createDesignPolicy({project:base,executable});
 assert.equal(issued.status,"needs-confirmation");
 const policy={...issued.policy,confirmed:true,requirements:{schemaVersion:1,required:[
  {page:"p1",ref:"R1",field:"value",from:"1kΩ",to:"2kΩ"}],allow:[]}};
 const ok=await reviewBoundDesign(policy,{base,candidate,executable});
 assert.equal(ok.scopeVerdict,"within-scope");
 assert.equal(ok.projectVerdict,"not-issued");
 assert.equal(ok.fullProjectApproval,false);
 assert.ok(ok.excluded.includes("nets-and-pins"));
 assert.ok(!Object.hasOwn(ok,"status"));
 assert.ok(!Object.hasOwn(ok,"runtimePolicy"));
 assert.match(ok.candidateRawSha256,/^[a-f0-9]{64}$/);
 assert.notEqual(ok.baseDesignSha256,ok.candidateDesignSha256);
 assert.equal((await reviewBoundDesign(policy,{base,candidate:wrong,executable})).scopeVerdict,"block");
 const missing=await reviewBoundDesign(policy,{base,candidate:unknown,executable});
 assert.equal(missing.scopeVerdict,"review");
 assert.match(missing.reason,/标称值/);
});
