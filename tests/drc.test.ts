/** Simulated EDA only: fixed JS probe, synthetic pages and local temp copies. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { collectEdaDrc } from "../src/eda.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { drcFailure, normalizeDrc } from "../src/drc.ts";
import { drcProbeCode } from "../src/eda-drc-probe.ts";

const p1 = {sheet:"p1",primitiveId:"private-1",designator:"R1",name:"private-pin"};
const p2 = {sheet:"p2",primitiveId:"private-2",designator:"R2"};
const warn = {rule:"CHECKFLOATPIN",type:"warn",primitives:[p1]};
const err = {rule:"OUT-OUT",type:"error",net:"private-net",primitives:[p2,p1]};
const checked = (entries:unknown,strictPassed:unknown) => ({state:"checked",entries,strictPassed});

test("DRC: only consistent strict+verbose responses can establish zero", () => {
  assert.deepEqual(normalizeDrc(checked([],true)),{
    source:"eda.sch_Drc.check",scope:"schematic",strict:true,
    status:"run",issueCount:0,strictPassed:true,issues:[],
  });
  for (const raw of [
    undefined, null, true, false, [], {}, {state:"checked",strictPassed:true},
    {state:"checked",entries:[]}, checked([],false), checked([],"true"), checked([warn],true),
    checked([null],false), checked([warn,{...warn,type:"info"}],false),
    checked([{...warn,children:[warn]}],false), checked([{...warn,primitives:[{}]}],false),
    checked([{...warn,rule:"<html>"}],false), {...checked([],true),truncated:true},
  ]) {
    const result = normalizeDrc(raw);
    assert.equal(result.status,"error");
    assert.equal(result.issueCount,null);
    assert.ok(!("strictPassed" in result) && !("issues" in result));
  }
  assert.equal(drcFailure().issueCount,null);
});

test("DRC: stable order and multiplicity without leaking raw labels, locations or net names", () => {
  const rows = [warn,err,{...warn,type:"fatalError"},warn];
  const result = normalizeDrc(checked(rows,false));
  assert.equal(result.status,"run");
  assert.equal(result.strictPassed,false);
  assert.equal(result.issueCount,4);
  assert.deepEqual(result.issues.map(x=>x.type),["fatalError","error","warn","warn"]);
  assert.deepEqual(result.issues[1].refs,["R1","R2"]);
  assert.doesNotMatch(JSON.stringify(result),/private/);
  assert.deepEqual(normalizeDrc(checked([warn,rows[2],{...err,primitives:[p1,p2]},warn],false)),result);
  assert.notDeepEqual(normalizeDrc(checked([{...warn,primitives:[{...p1,name:"other"}]}],false)),
    normalizeDrc(checked([warn],false)));
});

function tree(multiple:boolean) {
  return multiple ? [{uuid:"sch",page:[{uuid:"p1"}]},{uuid:"sch2",page:[{uuid:"p2"}]}] :
    [{uuid:"sch",page:[{uuid:"p1"},{uuid:"p2"}]}];
}

async function observe(fault:string, second=false) {
  let active = "";
  const checks:boolean[][] = [];
  const eda = {
    dmt_Project:{
      waitForReady:async () => true,
      getCurrentProjectInfo:async () => ({uuid:"project",data:tree(fault==="multiple")}),
    },
    dmt_EditorControl:{
      openDocument:async (id:string) => {active=id;return "tab-"+id;},
      waitForDocumentReady:async () => true,
    },
    dmt_SelectControl:{getCurrentDocumentInfo:async () => ({
      uuid:active,documentType:1,parentProjectUuid:"project",
      tabId:checks.length && fault==="focus" ? "switched" : "tab-"+active,
    })},
    sch_Document:{waitForAllDocsConsistent:async () => ({ok:!checks.length || fault!=="stale"})},
    sch_PrimitiveComponent:{getAll:async () => [{
      getState_ComponentType:() => "part",
      getState_Designator:() => active==="p1" ? "R1" : "R2",
      getState_PrimitiveId:() => "e"+active,
      getState_OtherProperty:() => ({Value:"1kΩ"}),
    }]},
    sch_Drc:fault==="unavailable" ? undefined : {check:async (...args:boolean[]) => {
      checks.push(args);
      if (fault==="failed") throw new Error("private-raw-error");
      if (fault==="slow") return new Promise(()=>{});
      if (fault==="unsupported") return true;
      if (!args[2]) return fault==="zero";
      if (fault==="zero") return [];
      if (fault==="invalid") return undefined;
      if (fault==="changed" && second) return [{...warn,primitives:[p2]},err];
      return second ? [err,warn] : [warn,err];
    }},
  };
  const delay = (cb:()=>void, ms:number) => setTimeout(cb,fault==="slow" ? 1 : ms);
  const data = await runInNewContext("(async () => {"+drcProbeCode+"})()",{
    eda,setTimeout:delay,clearTimeout,
  },{timeout:1000});
  return {data,checks};
}

for (const fault of ["zero","multiple","unavailable","unsupported","failed","slow","stale","focus","invalid","warnings"]) {
  test("simulated DRC probe: "+fault, {timeout:2500}, async () => {
    const {data,checks} = await observe(fault);
    const result = normalizeDrc(data.drc);
    const ran = fault==="zero" || fault==="warnings";
    const skipped = fault==="multiple" || fault==="unavailable";
    assert.deepEqual(checks,skipped ? [] : ran ? [[true,false,true],[true,false,false]] : [[true,false,true]]);
    assert.equal(result.status,ran ? "run" : skipped || fault==="unsupported" ? "unavailable" : "error");
    assert.equal(result.issueCount,ran ? fault==="zero" ? 0 : 2 : null);
    if (fault==="slow") assert.equal(data.drc.state,"timeout");
    assert.doesNotMatch(JSON.stringify(data.drc),/private-raw-error/);
  });
}

function fixture(t:TestContext) {
  const dir = mkdtempSync(join(tmpdir(),"bg-drc-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const project = join(dir,"例.eprj3");
  const sheets = Object.fromEntries(["p1","p2"].map(uuid=>[uuid,{uuid,schematic_uuid:"sch"}]));
  const bytes = JSON.stringify({profile:{sheets,schematics:{sch:{uuid:"sch"}}}});
  writeFileSync(project,bytes);
  return {project,bytes};
}

for (const fault of ["warnings","zero","changed","unavailable","invoke-error","failed-close"]) {
  test("simulated collectEdaDrc: "+fault, async t => {
    const {project,bytes} = fixture(t);
    const session = "ce66ff09-2121-4862-ad14-92b08cd96c6b";
    const calls:string[][] = [];
    let copy="",sample=0;
    const result = await collectEdaDrc(project,"simulated",async args=>{
      calls.push(args);
      let value:unknown;
      switch (args[0]) {
        case "doctor":
          value = {connected:true,versionMatch:true,resultChannel:true,bridgeVersion:"4.1.128"};
          break;
        case "open":
          copy = args[args.indexOf("--path")+1];
          value = {headless:true,path:copy,sessionId:session};
          break;
        case "invoke":
          if (fault==="invoke-error") throw new Error("private-raw-error");
          value = (await observe(fault,++sample===2)).data;
          break;
        case "session":
          value = {sessionId:session,status:fault==="failed-close" ? "open" : "closed",headless:true};
          break;
      }
      return JSON.stringify({ok:true,value});
    });
    assert.notEqual(copy,project);
    assert.equal(existsSync(copy),false);
    assert.equal(readFileSync(project,"utf8"),bytes);
    assert.deepEqual(calls.map(c=>c[0]),fault==="invoke-error" ?
      ["doctor","open","invoke","session"] : ["doctor","open","invoke","invoke","session"]);
    for (const args of calls.filter(c=>c[0]==="invoke")) {
      assert.equal(args[args.indexOf("--code")+1],drcProbeCode);
      assert.equal(args[args.indexOf("--session")+1],session);
    }
    assert.deepEqual(calls.at(-1),["session","close","--session",session,"--destroy"]);
    assert.doesNotMatch(JSON.stringify(result),/private/);
    const state = fault==="unavailable" ? "unavailable" :
      fault==="warnings" || fault==="zero" ? "run" : "error";
    assert.equal(result.status,state);
    assert.equal(result.issueCount,fault==="warnings" ? 2 : fault==="zero" ? 0 : null);
    if (state==="error") assert.equal(result.sha256,null);
    else assert.match(result.sha256 ?? "",/^[a-f0-9]{64}$/);
  });
}

test("drc CLI missing EDA: independent error report, no clean count or design verdict", t=>{
  const {project} = fixture(t);
  const dir = mkdtempSync(join(tmpdir(),"bg-drc-cli-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const out = join(dir,"report");
  const cli = fileURLToPath(new URL("../src/cli.ts",import.meta.url));
  const child = spawnSync(process.execPath,[cli,"drc","--project",project,
    "--lceda",join(dir,"lceda-pro"),"--out",out],{encoding:"utf8",timeout:15000});
  assert.equal(child.status,3,child.stderr || String(child.error));
  const drc = JSON.parse(readFileSync(join(out,"drc.json"),"utf8"));
  assert.deepEqual(drc,{schemaVersion:1,sha256:null,...drcFailure()});
  assert.ok(!existsSync(join(out,"result.json")));
});
