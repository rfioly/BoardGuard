import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bindDesignPolicy, createDesignPolicy, deriveObservedSchematicAnchor, validateDesignPolicy } from "../src/design-anchor.ts";
import { validateMaterialPolicy } from "../src/material-policy.ts";
import { review } from "../src/review.ts";

const sha=(digit:string)=>digit.repeat(64);
const bom={addIntoBom:true,manufacturer:"",manufacturerId:"",supplier:"",supplierId:""};
const part={ref:"R1",kind:"resistor",value:"1 kΩ",bom,device:{name:"={Value}",addIntoPcb:false,
 footprint:"",footprintName:"",deviceUuid:"component-1",deviceLibraryUuid:"",uniqueId:"uid-1",subPartName:"",
 valuePresent:true,ratings:{Voltage:"50 V"}}};
const snap=(raw="a")=>({schemaVersion:3,source:"eda",sha256:sha(raw),expectedPages:["p1","p2"],
 pages:[{id:"p1",title:"P1",schematicName:"Main",issues:[] as string[],components:[structuredClone(part)]},
        {id:"p2",title:"P2",schematicName:"Main",issues:[] as string[],components:[] as (typeof part)[]}]});
const anchor=(value:unknown)=>{
 const m=deriveObservedSchematicAnchor(value);
 assert.equal(m.status,"observed");
 return m.designSha256;
};
test("visible native design anchor ignores raw tree and ordering, protects fields and page labels",()=>{
 const a=snap(), b=snap("b"); b.pages.reverse(); b.expectedPages.reverse();
 assert.equal(anchor(a),anchor(b));
 b.pages[1].components[0].value="2 kΩ";
 assert.notEqual(anchor(a),anchor(b));
 b.pages[1].components[0].value=part.value;
 b.pages[1].components[0].device.ratings.Voltage="100 V";
 assert.notEqual(anchor(a),anchor(b));
 b.pages[1].components[0].device.ratings.Voltage=part.device.ratings.Voltage;
 b.pages[1].title="P1 relocated";
 assert.notEqual(anchor(a),anchor(b));
});

test("preview, incomplete fields, coverage, duplicate identity, and invalid rated values cannot bind",()=>{
 const good=snap(), bad=structuredClone(good);
 for(const x of [{...good,source:"loose-file-preview"},{...good,schemaVersion:2},
                 {...good,pages:good.pages.slice(0,1)}])
  assert.equal(deriveObservedSchematicAnchor(x).status,"review");
 bad.pages[0].components[0].device.footprintName=null as any;
 assert.equal(deriveObservedSchematicAnchor(bad).status,"review");
 bad.pages[0].components[0].device.footprintName="";
 bad.pages[0].components[0].value="ambiguous";
 assert.equal(deriveObservedSchematicAnchor(bad).status,"review");
 bad.pages[0].components[0].value=part.value;
 bad.pages[1].components.push({...structuredClone(part),ref:"R2"});
 assert.equal(deriveObservedSchematicAnchor(bad).status,"review");
 bad.pages[1].components.length=0;
 bad.pages[1].issues.push("unproven-empty-page");
 assert.equal(deriveObservedSchematicAnchor(bad).status,"review");
});

test("legacy policy validates unchanged; design policy cannot be used in legacy path",()=>{
 const legacy={schemaVersion:1,baseSha256:sha("a"),confirmed:true,required:[],allow:[]};
 validateMaterialPolicy(legacy);
 const current={schemaVersion:1,scope:"observed-schematic-v1",baselineDesignSha256:anchor(snap()),
  confirmed:true,requirements:{schemaVersion:1,required:[],allow:[]}};
 validateDesignPolicy(current);
 assert.throws(()=>validateDesignPolicy(legacy));
 assert.throws(()=>validateMaterialPolicy(current));
 assert.throws(()=>validateDesignPolicy({...current,requirements:{...current.requirements,baseSha256:sha("a")}}));
});

test("fresh adapter capture: unrelated file byte changes preserve scope, supported design change fails",
 {skip:process.platform==="win32"},async t=>{
 const root=mkdtempSync(join(tmpdir(),"boardguard-anchor-test-"));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const folder=join(root,"fixture"); mkdirSync(folder);
 const executable=join(root,"lceda-pro"), project=join(folder,"test.eprj3");
 writeFileSync(project,JSON.stringify({profile:{sheets:{p1:{uuid:"p1",title:"P1",schematic_uuid:"s1"}},
  schematics:{s1:{uuid:"s1",name:"Main"}}}}));
 const value=join(folder,"value.txt");
 writeFileSync(value,part.value);
 // Test adapter subprocess. No external project or code from the inputs is run.
 writeFileSync(executable,`#!/usr/bin/env node
const fs=require("node:fs"),path=require("node:path");
const [cmd,...args]=process.argv.slice(2); const at=k=>args[args.indexOf(k)+1];
const state=process.argv[1]+".state", sessionId="4bd90306-976f-4212-8355-34cb4cc6b109";
let v;
if(cmd==="doctor")v={connected:true,versionMatch:true,resultChannel:true,bridgeVersion:"4.1.128.eafc08c8"};
else if(cmd==="open"){fs.writeFileSync(state,at("--path"),{flag:"wx"});v={sessionId,headless:true,path:at("--path"),renderId:3};}
else if(cmd==="invoke"){
 const observed=fs.readFileSync(path.join(path.dirname(fs.readFileSync(state,"utf8")),"value.txt"),"utf8");
 const p=${JSON.stringify({ref:part.ref,primitive:"primitive-1",bom,device:part.device})};
 v={project:"p",expectedPages:["p1"],pages:[{id:"p1",schematic:"s1",total:1,skipped:0,
   parts:[{...p,value:observed}],issues:[],emptyProof:"not-needed"}],protocol:3};
}
else if(cmd==="session"){fs.unlinkSync(state);v={sessionId,status:"closed",headless:true};}
else process.exit(3);
console.log(JSON.stringify({ok:true,value:v,logs:[],durationMs:0}));
`,{mode:0o700});
 const request={project,executable};
 const initial=await createDesignPolicy(request);
 assert.equal(initial.status,"needs-confirmation");
 assert.equal((await bindDesignPolicy(initial.policy,request)).status,"review");
 const policy={...initial.policy,confirmed:true};
 writeFileSync(join(folder,"notes.txt"),"not a design record");
 const bound=await bindDesignPolicy(policy,request);
 assert.equal(bound.status,"ready");
 assert.equal(bound.fullProjectApproval,false);
 assert.ok(bound.excluded.includes("nets-and-pins"));
 assert.equal(bound.observedDesignSha256,initial.observedDesignSha256);
 assert.notEqual(bound.observedBaselineRawSha256,initial.observedBaselineRawSha256);
 assert.equal(bound.runtimePolicy.baseSha256,bound.snapshot.sha256);
 assert.equal(review(bound.snapshot,bound.snapshot,bound.runtimePolicy).status,"pass");
 const legacy={schemaVersion:1 as const,confirmed:true,baseSha256:initial.observedBaselineRawSha256,allow:[],required:[]};
 assert.equal(review(bound.snapshot,bound.snapshot,legacy).status,"review");
 writeFileSync(value,"2 kΩ");
 const changed=await bindDesignPolicy(policy,request);
 assert.equal(changed.status,"review");
 assert.match(changed.reason,/官方实采的设计内容/);
});
