import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {compareDrc,normalizeDrc,drcFailure} from "../src/drc.ts";
import {drcProbeCode} from "../src/eda-drc-probe.ts";

const warn={rule:"CHECKFLOATPIN",type:"warn",net:"private-net",primitives:[
  {sheet:"p1",primitiveId:"ep1",designator:"R1",name:"private-pin"},
]};
const err={rule:"MISSFOOTPRINT",type:"fatalError",primitives:[{sheet:"p2",primitiveId:"ep2"}]};
const raw=(entries:unknown[])=>({state:"checked",strictPassed:entries.length===0,entries});
const report=(sha:string,entries:unknown[])=>({schemaVersion:1,sha256:sha.repeat(64),...normalizeDrc(raw(entries))});

test("DRC delta distinguishes existing, new, and resolved cases (count and severity)",()=>{
  const base=report("a",[warn,err]), candidate=report("b",[warn,warn]);
  const delta=compareDrc(base,candidate);
  assert.equal(delta.status,"block"); // strict includes added warnings
  assert.deepEqual(delta.counts,{existing:1,added:1,resolved:1});
  assert.equal(delta.existing[0].type,"warn");
  assert.equal(delta.added[0].type,"warn");
  assert.equal(delta.resolved[0].type,"fatalError");
  const improves=compareDrc(base,report("b",[err]));
  assert.equal(improves.status,"pass"); // not a clean board: one existing fatal remains
  assert.deepEqual(improves.counts,{existing:1,added:0,resolved:1});
  const worse=compareDrc(base,report("c",[warn,{...warn,type:"error"},err]));
  assert.equal(worse.status,"block");
  assert.equal(worse.added[0].type,"error");
});

test("changed DRC issue location is detected despite unchanged total",()=>{
  const delta=compareDrc(report("a",[warn]),report("b",[{...warn,primitives:[{...warn.primitives[0],sheet:"p3"}]}]));
  assert.equal(delta.status,"block");
  assert.deepEqual(delta.counts,{existing:0,added:1,resolved:1});
  assert.deepEqual(delta.added[0].locations,[{sheet:"p3",designator:"R1"}]);
});
test("status review for incomplete, mismatched, or inconsistent DRC reports",()=>{
  const base=report("a",[warn]);
  for(const candidate of [
    null,{schemaVersion:1,sha256:null,...drcFailure()},
    {...base,issueCount:2},{...base,scope:"pcb"},{...base,strict:false},{...base,strictPassed:true},
    {...base,truncated:true},
    {...base,issues:[{...base.issues?.[0],fingerprint:"unverified"}]},
    report("a",[err]), // same source bytes, contradictory evidence
  ]){
    const delta=compareDrc(base,candidate);
    assert.equal(delta.status,"review");
    assert.equal(delta.counts,null);
    assert.deepEqual(delta.added,[]);
  }
});

test("official documented DRC fields survive scalar metadata without leaking raw labels",()=>{
  const a=normalizeDrc(raw([warn]));
  const b=normalizeDrc(raw([{...warn,message:"private diagnostic",ignored:false,
    primitives:[{...warn.primitives[0],futureScalar:"private tag"}]}]));
  assert.deepEqual(a,b);
  assert.equal(b.status,"run");
  assert.deepEqual(b.issues[0].refs,["R1"]);
  assert.deepEqual(b.issues[0].locations,[{sheet:"p1",designator:"R1"}]);
  assert.doesNotMatch(JSON.stringify(b),/private|ep1/);
  assert.equal(normalizeDrc(raw([{...warn,errors:[err]}])).status,"error");
  assert.equal(normalizeDrc(raw([{...warn,rule:null,message:"empty rule"}])).status,"error");
});

test("frozen native Windows T0 is still readable, with no made-up locators",()=>{
  const p=new URL("../evidence/windows-v2/native-drc-T0.json",import.meta.url);
  const t0=JSON.parse(readFileSync(p,"utf8"));
  const delta=compareDrc(t0,structuredClone(t0));
  assert.deepEqual(delta.counts,{existing:3,added:0,resolved:0});
  const footprint=delta.existing.filter(x=>x.rule==="MISSFOOTPRINT");
  assert.equal(footprint.length,2);
  assert.ok(footprint.every(x=>x.refs.length===0 && x.locations===undefined));
});

test("probe derives a missing ref only from a unique live primitive in matching sheet",async()=>{
  let active="";
  const entries=[
    {rule:"MISSFOOTPRINT",type:"fatalError",primitives:[{sheet:"p2",primitiveId:"same-id"}]},
    {rule:"MISSFOOTPRINT",type:"fatalError",primitives:[{primitiveId:"same-id"}]}, // ambiguous, no locator
    {rule:"MISSFOOTPRINT",type:"fatalError",primitives:[{primitiveId:"unknown-id",sheet:"p1"}]},
  ];
  const eda={
    dmt_Project:{waitForReady:async()=>true,getCurrentProjectInfo:async()=>({uuid:"project",data:[
      {uuid:"sch",page:[{uuid:"p1"},{uuid:"p2"}]},
    ]})},
    dmt_EditorControl:{
      openDocument:async(id:string)=>{active=id;return "tab-"+id;},
      waitForDocumentReady:async()=>true,
    },
    dmt_SelectControl:{getCurrentDocumentInfo:async()=>({
      uuid:active,documentType:1,parentProjectUuid:"project",tabId:"tab-"+active,
    })},
    sch_Document:{waitForAllDocsConsistent:async()=>({ok:true})},
    sch_PrimitiveComponent:{getAll:async()=>[{
      getState_ComponentType:()=>"part",getState_Designator:()=>active==="p1"?"R1":"R2",
      getState_PrimitiveId:()=>"same-id",getState_OtherProperty:()=>({Value:"1kΩ"}),
    }]},
    sch_Drc:{check:async(_strict:boolean,_ui:boolean,verbose:boolean)=>verbose?entries:false},
  };
  const capture=await runInNewContext("(async()=>{"+drcProbeCode+"})()",{eda,setTimeout,clearTimeout},{timeout:1000});
  const normalized=normalizeDrc(capture.drc);
  assert.equal(normalized.status,"run");
  assert.equal(normalized.issues.length,3);
  assert.ok(normalized.issues.some(x=>x.refs[0]==="R2" && x.locations?.[0]?.sheet==="p2"));
  assert.ok(normalized.issues.some(x=>x.refs.length===0 && !x.locations));
  assert.ok(normalized.issues.some(x=>x.refs.length===0 && x.locations?.[0]?.sheet==="p1"));
  const old=normalizeDrc(raw(entries));
  assert.equal(old.status,"run");
  assert.deepEqual(old.issues.map(x=>x.fingerprint),normalized.issues.map(x=>x.fingerprint));
});
