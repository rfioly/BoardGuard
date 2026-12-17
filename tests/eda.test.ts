/** Simulated EDA protocol only. No desktop, real design, credentials or network. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { captureTimeout, collectEda } from "../src/eda.ts";
import { deviceProbeCode, probeCode } from "../src/eda-probe.ts";
import { deviceAwareKind } from "../src/device-capture.ts";

const sessionId = "4bd90306-976f-4212-8355-34cb4cc6b109";
const doctor = {connected:true, versionMatch:true, resultChannel:true, bridgeVersion:"4.1.128.eafc08c8"};
const closed = {sessionId, status:"closed", headless:true};
const sheets = ["p1","p2"].map((uuid,i) => ({uuid, title:"P"+(i+1), schematic_uuid:"s1"}));
const project = JSON.stringify({profile:{
  sheets:Object.fromEntries(sheets.map(s => [s.uuid,s])), schematics:{s1:{uuid:"s1",name:"Schematic1"}},
}}) + "\r\n";
const nested = (path:string) => join(dirname(path), "SHEET", "电源.esch");
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

function workspace(t:TestContext) {
  const root = mkdtempSync(join(tmpdir(), "BG 模拟 & 测试-"));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  function create(name:string, data="original\r\n") {
    const path = join(root, name, "电源 验证.eprj3");
    mkdirSync(dirname(nested(path)), {recursive:true});
    writeFileSync(path, project);
    writeFileSync(nested(path), data);
    return path;
  }
  return {root, create, base:create("基线"), exe:join(root,"lceda-pro")};
}

// Run only the adapter's fixed probe against this synthetic editor. No code
// from the fixture files, CLI responses, or a user project is evaluated.
async function probe(values:string[], fault="", deviceAware=false) {
  let active = "", read = false, attempts = 0;
  const page = () => active === "p1" ? 0 : 1;
  const eda = {
    sys_Environment:{getEditorCurrentVersion:() => "4.1.128"},
    dmt_Project:{
      waitForReady:async () => fault !== "cold" || ++attempts >= 3,
      getCurrentProjectInfo:async () => ({
        uuid:"project", data:[{schematic:{uuid:fault === "wrong-owner" ? "other" : "s1",page:sheets
          .slice(0, fault === "omit-page" ? 1 : 2).map(s => ({uuid:s.uuid,name:"NOT DISK "+s.title}))}},
          ...(fault === "unknown-project" ? [{itemType:"Simulation schematic"}] : [])],
      }),
    },
    dmt_EditorControl:{
      openDocument:async (id:string) => {active = id; return "tab-"+id;},
      waitForDocumentReady:async () => fault !== "not-ready",
    },
    dmt_SelectControl:{getCurrentDocumentInfo:async () => ({
      uuid:fault === "stale-tab" ? "p1" : active, tabId:read && fault === "focus-loss" ? "other-tab" : "tab-"+active,
      documentType:1, parentProjectUuid:fault === "wrong-project" ? "foreign" : "project",
    })},
    sch_Document:{waitForAllDocsConsistent:async () => ({ok:fault !== "inconsistent-doc"})},
    sch_PrimitiveComponent:{
      getAllPrimitiveId:async (kind:string,crossPage:boolean) => {
        assert.equal(kind,"part"); assert.equal(crossPage,false);
        if(fault === "no-empty-proof") throw new Error("not supported");
        return fault === "id-mismatch" ? ["present"] : [];
      },
      getAll:async () => {
      read = true;
      if (fault === "frame-only" && page() === 0) return [{getState_ComponentType:()=>"sheet"}];
      if (["empty","no-empty-proof","id-mismatch","forged-empty"].includes(fault) && page() === 0) return [];
      const part = {
        getState_ComponentType:() => "part",
        getState_AddIntoBom:() => fault === "bom-unknown" ? undefined : fault !== "bom-off",
        getState_Manufacturer:() => fault === "missing-getter" ? (()=>{throw new Error("absent");})() : "",
        getState_ManufacturerId:() => undefined,
        getState_Supplier:() => "",
        getState_SupplierId:() => fault==="unbound-material"?"":"C123",
        getState_PrimitiveId:() => fault === "no-id" ? "" : "e"+active,
        getState_Designator:() => fault === "no-ref" ? "" : "R"+(page()+1),
        getState_OtherProperty:() => fault === "no-map" ? undefined : fault === "absent-value" ? {} : {Value:values[page()],Voltage:"50 V",UnrelatedPrivateField:"not collected"},
        getState_Name:() => fault === "name-unknown" ? null : "Design label",
        getState_AddIntoPcb:() => false,
        getState_Component:() => ({uuid:"device-uuid",libraryUuid:fault==="embedded-native"?"":"actual-lib"}),
        getState_Footprint:() => fault==="embedded-native"?{uuid:"",libraryUuid:undefined}:fault === "no-footprint" ? undefined : ({uuid:"footprint-uuid",libraryUuid:"fp-lib",name:"R0402"}),
        getState_UniqueId:() => "uid-"+active,
        getState_SubPartName:() => "UnitA",
      };
      if (fault === "duplicate-id") return [part, {...part, getState_Designator:() => "C1"}];
      return [part, {getState_ComponentType:() => fault === "unknown-type" ? "unknown" : "netflag"}];
    }},
  };
  return await runInNewContext("(async () => {"+(deviceAware?deviceProbeCode:probeCode)+"})()", {eda, setTimeout:(done:() => void) => done()}, {timeout:1000});
}

function simulated(w:ReturnType<typeof workspace>, fault="", values=["1kΩ","10kΩ"], deviceAware=false) {
  const calls:string[][] = [];
  let reads = 0;
  const observed = {copy:""};
  const run = async (args:string[]) => {
    calls.push(args.slice());
    const arg = (name:string) => args[args.indexOf(name)+1];
    let value:unknown;
    if (args[0] === "doctor") {
      if (fault === "garbage") return "stale output\r\n"+JSON.stringify({ok:true,value:doctor});
      value = {...doctor, connected:fault !== "disconnected", versionMatch:fault !== "bad-bridge", resultChannel:fault !== "no-channel"};
    } else if (args[0] === "open") {
      const path = observed.copy = arg("--path");
      value = {sessionId:fault === "no-session" ? undefined : sessionId, headless:fault !== "foreground",
               path:fault === "foreign" ? w.base : path, renderId:3};
      // Simulate CRLF normalization on open. Only a full private copy may change.
      assert.ok(isAbsolute(path));
      assert.notEqual(dirname(path),dirname(w.base));
      assert.equal(readFileSync(path,"utf8"),project);
      assert.equal(readFileSync(nested(path),"utf8"),readFileSync(nested(w.base),"utf8"));
      writeFileSync(path,project.trimEnd()+"\n");
      writeFileSync(nested(path),"new bytes on open");
    } else if (args[0] === "invoke") {
      ++reads;
      if (fault === "source-race" && reads === 1) writeFileSync(nested(w.base),"concurrent edit");
      const parts = fault === "inconsistent" && reads === 2 ? ["1kΩ","9kΩ"] : values;
      assert.equal(arg("--code"),deviceAware?deviceProbeCode:probeCode);
      const result = await probe(parts,fault,deviceAware);
      if (fault === "missing-v3-protocol") delete result.protocol;
      if (fault === "forged-empty") delete result.pages[0].emptyProof;
      if (fault === "unstable-device" && reads===2) result.pages[1].parts[0].device.footprint="different/footprint";
      if (fault === "bad-total") result.pages[0].total++;
      if (fault === "inconsistent-bom" && reads === 2) result.pages[1].parts[0].bom.addIntoBom = false;
      if (fault === "missing-bom") delete result.pages[0].parts[0].bom;
      value = result;
      if (fault === "stale-result" && reads === 2) return JSON.stringify({ok:false,value});
    } else if (args[0] === "session") {
      value = {...closed, sessionId:fault === "close-mismatch" ? "other" : sessionId, status:fault === "not-closed" ? "busy" : "closed"};
    } else throw new Error("Unexpected command "+args[0]);
    return "\r\n"+JSON.stringify({ok:true,value,logs:[],durationMs:3})+"\r\n";
  };
  return {calls, observed, capture:() => collectEda(w.base,w.exe,run,{deviceAware})};
}

test("simulated EDA: CRLF transport, two reads, private copy, nested digest and own-session cleanup", async t => {
  const w = workspace(t);
  const sim = simulated(w);
  const snap = await sim.capture();
  assert.deepEqual(sim.calls.map(c => c[0]),["doctor","open","invoke","invoke","session"]);
  assert.ok(sim.calls[1].includes("--headless"));
  for (const args of sim.calls.slice(2)) assert.equal(args[args.indexOf("--session")+1],sessionId);
  assert.equal(sim.calls[4][1],"close");
  assert.ok(sim.calls[4].includes("--destroy"));
  assert.equal(existsSync(sim.observed.copy),false);
  assert.equal(readFileSync(w.base,"utf8"),project);
  assert.equal(readFileSync(nested(w.base),"utf8"),"original\r\n");
  assert.equal(snap.source,"eda"); // adapter protocol label, NOT a real test record
  assert.deepEqual(snap.expectedPages, ["p1","p2"]);
  assert.deepEqual(snap.pages.map(p => [p.id,p.components[0].ref,p.components[0].value]),
    [["p1","R1","1kΩ"],["p2","R2","10kΩ"]]);
  assert.match(snap.sha256,/^[0-9a-f]{64}$/);
  assert.deepEqual(await simulated(w,"cold").capture(), snap);
  writeFileSync(nested(w.base),"new revision");
  assert.notEqual((await simulated(w).capture()).sha256,snap.sha256);
});

for (const fault of ["garbage","bad-bridge","no-channel","disconnected","foreign","foreground","no-session"]) {
  test("simulated EDA: "+fault+" cannot grant permission to invoke or close", async t => {
    const sim = simulated(workspace(t),fault);
    await assert.rejects(sim.capture);
    assert.deepEqual(sim.calls.map(c=>c[0]), ["foreign","foreground","no-session"].includes(fault) ? ["doctor","open"] : ["doctor"]);
  });
}

test("simulated native BOM access: distinguish explicit false, blank optional text and unobservable", async t => {
  const w = workspace(t);
  const capture = async (fault:string) => (await simulated(w,fault).capture()).pages[0].components[0].bom;
  assert.deepEqual(await capture("bom-off"),{addIntoBom:false,manufacturer:"",manufacturerId:"",supplier:"",supplierId:"C123"});
  assert.equal((await capture("bom-unknown"))?.addIntoBom,null);
  assert.equal((await capture("missing-getter"))?.manufacturer,null);
});

for (const fault of ["inconsistent-bom","missing-bom","not-ready","inconsistent-doc","wrong-project","wrong-owner","stale-tab","focus-loss","no-ref","no-id","no-map",
                     "duplicate-id","unknown-type","bad-total","omit-page","source-race","inconsistent",
                     "stale-result","not-closed","close-mismatch"]) {
  test("simulated EDA: reject "+fault+" and close only the owned session", async t => {
    const sim = simulated(workspace(t),fault);
    await assert.rejects(sim.capture);
    const calls = sim.calls;
    assert.equal(calls[2]?.[0],"invoke");
    if (["inconsistent","stale-result","not-closed"].includes(fault)) assert.equal(calls[3]?.[0],"invoke");
    assert.equal(calls.filter(c => c[0] === "session").length,1);
    assert.deepEqual(calls.at(-1),["session","close","--session",sessionId,"--destroy"]);
  });
}

test("simulated EDA: a nested link must not import unrelated files", {skip:process.platform==="win32"}, async t => {
  const w = workspace(t);
  const path = join(w.root,"not in project");
  writeFileSync(path,"external");
  symlinkSync(path,join(dirname(nested(w.base)),"alias"));
  const sim = simulated(w);
  await assert.rejects(sim.capture);
  assert.ok(!sim.calls.some(c=>c[0]==="open"));
  assert.equal(readFileSync(path,"utf8"),"external");
});

// The separate executable below only replays prepared JSON, never runs --code.
// This exercises actual argv handling, process output, and the user-facing CLI.
test("simulated EDA subprocess: capture → fresh live review, block, no stale fallback",
  {skip:process.platform==="win32"}, async t => {
  const w = workspace(t);
  const base = w.base, candidate = w.create("候选");
  // Positive control is explicitly unbound; a distinct material test covers
  // changing a nominal value while leaving a populated part ID unchanged.
  const data = async (values:string[]) => JSON.stringify(await probe(values,"unbound-material"));
  const baseData = await data(["1kΩ","10kΩ"]);
  const good = await data(["2kΩ","10kΩ"]);
  const bad = await data(["2kΩ","5kΩ"]);
  const unknown = await data(["2kΩ",""]);
  writeFileSync(nested(base),baseData);
  writeFileSync(nested(candidate),good);
  writeFileSync(w.exe, `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2);
const state = process.argv[1]+".state";
let value, ok = true;
switch(args[0]) {
  case "doctor": value = ${JSON.stringify(doctor)}; break;
  case "open":
    const file = args[args.indexOf("--path")+1];
    value = {sessionId:"${sessionId}", path:file, headless:true, renderId:3};
    fs.writeFileSync(state,file,{flag:"wx"});
    fs.writeFileSync(file,"normalized");
    break;
  case "invoke":
    const dir = path.dirname(fs.readFileSync(state,"utf8"));
    const record = JSON.parse(fs.readFileSync(path.join(dir,"SHEET","电源.esch"),"utf8"));
    ok = !record.error;
    value = record.payload ?? record;
    break;
  case "session":
    fs.unlinkSync(state);
    value = ${JSON.stringify(closed)}; break;
  default: process.exit(3);
}
process.stdout.write("\\r\\n"+JSON.stringify({ok,value,logs:[],durationMs:3})+"\\r\\n");
`, {mode:0o700});

  const policy = join(w.root,"授权.json");
  const run = (mode:"capture"|"review", out:string, expected:number) => {
    const flags = mode === "capture" ? ["--project",base] : ["--base",base,"--candidate",candidate,"--policy",policy];
    const child = spawnSync(process.execPath,[cli,mode,...flags,"--lceda",w.exe,"--out",out],
      {cwd:w.root, encoding:"utf8", timeout:20_000});
    assert.equal(child.status,expected,child.stderr || String(child.error));
    assert.equal(existsSync(w.exe+".state"),false);
    assert.equal(readFileSync(base,"utf8"),project);
    assert.equal(readFileSync(nested(base),"utf8"),baseData);
    assert.equal(readFileSync(candidate,"utf8"),project);
    if (expected === 3) assert.equal(existsSync(out),false);
  };
  const capture = join(w.root,"采集");
  run("capture",capture,0);
  const snap = JSON.parse(readFileSync(join(capture,"snapshot.json"),"utf8"));
  assert.match(snap.sha256,/^[0-9a-f]{64}$/);
  writeFileSync(policy,"\uFEFF"+JSON.stringify({schemaVersion:1,baseSha256:snap.sha256,confirmed:true,allow:[],
    required:[{page:"p1",ref:"R1",field:"value",from:"1kΩ",to:"2kΩ"}]}));
  for (const [label,contents,code] of [["pass",good,0],["block",bad,1],["review",unknown,2]] as const) {
    writeFileSync(nested(candidate),contents);
    const out = join(w.root,label);
    run("review",out,code);
    assert.equal(readFileSync(nested(candidate),"utf8"),contents);
    const result = JSON.parse(readFileSync(join(out,"result.json"),"utf8"));
    assert.equal(result.status,label);
    assert.deepEqual(result.coverage.comparedPages,code === 2 ? ["p1"] : ["p1","p2"]);
    assert.equal(result.coverage.pins,"not-checked");
    assert.equal(result.inputs.mode,"review");
    assert.equal(result.inputs.baseSha256,snap.sha256);
    assert.match(result.inputs.candidateSha256,/^[0-9a-f]{64}$/);
    assert.notEqual(result.inputs.candidateSha256,snap.sha256);
    const report = readFileSync(join(out,"report.html"),"utf8");
    assert.match(report,/R1/);
    assert.ok(report.includes(snap.sha256) && report.includes(result.inputs.candidateSha256));
  }
  writeFileSync(nested(candidate),JSON.stringify({error:true,payload:JSON.parse(good)}));
  run("review",join(w.root,"failed"),3);
  writeFileSync(nested(candidate),good);
  run("capture",join(dirname(base),"out"),3);
  run("review",join(dirname(nested(candidate)),"out"),3);
  const alias = join(w.root,"alias");
  symlinkSync(dirname(base),alias,"dir");
  run("capture",join(alias,"out"),3);
});

test("device-aware capture uses editable aliases only for display; preserves closed observed fields", async t => {
  const w=workspace(t);
  const capture = (fault="",value="1kΩ") => simulated(w,fault,[value,"10kΩ"],true).capture();
  const s=await capture();
  assert.equal(s.schemaVersion,3);
  assert.deepEqual(s.pages.map(p=>[p.id,p.title,p.schematicName,p.issues]),[
    ["p1","P1","Schematic1",[]],["p2","P2","Schematic1",[]]]);
  assert.deepEqual(s.pages[0].components[0].device,{
    name:"Design label",addIntoPcb:false,footprint:"fp-lib/footprint-uuid",footprintName:"R0402",
    deviceUuid:"device-uuid",deviceLibraryUuid:"actual-lib",uniqueId:"uid-p1",subPartName:"UnitA",valuePresent:true,ratings:{Voltage:"50 V"}});
  assert.equal((await capture("name-unknown")).pages[0].components[0].device?.name,null);
  assert.equal((await capture("no-footprint")).pages[0].components[0].device?.footprint,"");
  const embedded=(await capture("embedded-native")).pages[0].components[0].device;
  assert.equal(embedded?.footprint,"");
  assert.equal(embedded?.deviceLibraryUuid,"");
  assert.equal(embedded?.deviceUuid,"device-uuid");
  assert.equal((await capture("absent-value")).pages[0].components[0].device?.valuePresent,false);
  assert.equal((await capture("","")).pages[0].components[0].device?.valuePresent,true);
  assert.equal((await simulated(w).capture()).pages[0].components[0].device,undefined);
  await assert.rejects(capture("unstable-device"),/两次采集结果不一致/);
  await assert.rejects(capture("missing-v3-protocol"),/未退回旧版判定/);
});

test("device-aware capture distinguishes an observed empty page from an incomplete inventory",async t=>{
  const w=workspace(t);
  const capture = (fault:string) => simulated(w,fault,["1kΩ","10kΩ"],true).capture();
  for (const e of ["frame-only","empty"]) {
    const s=await capture(e);
    assert.deepEqual(s.pages[0].components,[]);
    assert.deepEqual(s.pages[0].issues,[]);
    assert.deepEqual(s.expectedPages,["p1","p2"]);
  }
  for(const [fault,issue] of [["no-empty-proof","unproven-empty-page"],["id-mismatch","inventory-cross-check"],
    ["unknown-type","unsupported-component:unknown"],["unknown-project","unsupported-project-item:Simulation schematic"]]){
    const s=await capture(fault);
    assert.deepEqual(s.pages[0].issues,[issue]);
    assert.equal(s.pages[1].components[0].ref,"R2");
  }
  await assert.rejects(capture("forged-empty"),/空页未得到独立佐证/);
  await assert.rejects(capture("omit-page"));
});

test("per-read invoke budgets remain bounded while allowing larger page counts",()=>{
  assert.equal(captureTimeout(2),90000);
  assert.equal(captureTimeout(8),246000);
  assert.equal(captureTimeout(20),360000);
  assert.throws(()=>captureTimeout(0));
});


test("device-aware ref semantics include narrow channel and alphabetic variants only",()=>{
  for(const s of ["R1","r1a","R1_1","CH1_R1"]) assert.equal(deviceAwareKind(s),"resistor");
  for(const s of ["C3A","CH2_C4","C1_2"]) assert.equal(deviceAwareKind(s),"capacitor");
  for(const s of ["CH4_L2","L2A"]) assert.equal(deviceAwareKind(s),"inductor");
  for(const s of ["R?","RN1","RT2","RP3","U1","R1_C1"]) assert.equal(deviceAwareKind(s),"part");
});
