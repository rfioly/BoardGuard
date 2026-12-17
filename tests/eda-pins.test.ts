/** Synthetic bridge only. Run the fixed pin probe, not project or caller code. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { collectEdaPins } from "../src/eda.ts";
import { pinProbeCode } from "../src/eda-pins-probe.ts";

const sessionId = "9a4493a7-d706-4ac2-987b-e51382a643bb";
async function observe(fault:string, second:boolean) {
  const ids = second ? ["2","1"] : ["1","2"];
  const ref = (id:string) => "R" + (fault === "duplicate-ref" ? "1" : id);
  let netlistRead = false, calls = 0;
  const eda = {
    dmt_Project:{
      waitForReady:async () => true,
      getCurrentProjectInfo:async () => ({uuid:"project",data:[{uuid:"sch",page:[{uuid:"p1"}]}]}),
    },
    dmt_EditorControl:{
      openDocument:async () => "tab1",
      waitForDocumentReady:async () => fault !== "not-ready",
    },
    dmt_SelectControl:{getCurrentDocumentInfo:async () => ({
      uuid:"p1",documentType:1,parentProjectUuid:"project",tabId:netlistRead && fault === "lost-focus" ? "tab2" : "tab1",
    })},
    sch_Document:{waitForAllDocsConsistent:async () => ({ok:!(netlistRead && fault === "stale-doc")})},
    sch_PrimitiveComponent:{
      getAll:async () => {
        calls++;
        return [
          {getState_ComponentType:() => fault === "cross-page" ? "offPageConnector" : "sheet"},
          ...ids.map(id => ({
            getState_ComponentType:() => "part",
            getState_Designator:() => fault === "ref-drift" && calls > 1 ? "C1" : ref(id),
            getState_UniqueId:() => fault === "duplicate-uid" ? "u1" : "u" + id,
            getState_PrimitiveId:() => "e" + id,
            getState_OtherProperty:() => ({Value:"1kΩ"}),
          })),
        ];
      },
      getAllPinsByPrimitiveId:async (id:string) => {
        assert.ok(["e1","e2"].includes(id));
        if (fault === "unreadable") return undefined;
        return ids.map(n => ({pinNumber:fault === "duplicate-pin" ? "1" : n,noConnected:false}));
      },
    },
    sch_Netlist:{getNetlist:async () => {
      netlistRead = true;
      const net = (number:string) => {
        if (number === "1") return fault === "unstable" && second ? "DIFFERENT" : "$1N1";
        switch (fault) {
          case "omitted-net": return undefined;
          case "null-net": return null;
          case "blank-net": return " ";
          case "unknown-net": return "unknown";
          default: return "";
        }
      };
      const components = Object.fromEntries(ids.map(id => ["u"+id,{
        props:{Designator:fault === "swapped-uid" ? ref(id === "1" ? "2" : "1") : ref(id)},
        pinInfoMap:Object.fromEntries(ids.map(n => [n,{
          number:fault === "mismatched-key" ? "2" : n, net:net(n),
          props:{"Pin Number":fault === "conflicting-number" ? "3" : n},
        }])),
      }]));
      if (fault === "missing-pin") delete components.u1.pinInfoMap["2"];
      if (fault === "extra-pin") components.u1.pinInfoMap["3"] = {number:"3",net:""};
      if (fault === "missing-part") delete components.u1;
      if (fault === "extra-part") components.u3 = components.u2;
      const payload = {projectId:fault === "foreign-project" ? "other" : "project",components};
      return fault === "invalid-json" ? "private-raw-data" : JSON.stringify(payload);
    }},
  };
  return runInNewContext("(async () => {"+pinProbeCode+"})()",{eda},{timeout:1000});
}

function simulation(t:TestContext, fault = "") {
  const dir = mkdtempSync(join(tmpdir(),"bg-pins-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const project = join(dir,"板.eprj3");
  const ids = fault === "multiple-pages" ? ["p1","p2"] : ["p1"];
  const sheets = Object.fromEntries(ids.map(uuid => [uuid,{uuid,schematic_uuid:"sch"}]));
  const bytes = JSON.stringify({profile:{sheets,schematics:{sch:{uuid:"sch"}}}});
  writeFileSync(project,bytes);
  const calls:string[] = [];
  let copy = "", sample = 0;
  const run = async (args:string[]) => {
    const arg = (key:string) => args[args.indexOf(key)+1];
    calls.push(args[0]);
    let value;
    switch (args[0]) {
      case "doctor":
        value = {connected:true,versionMatch:true,resultChannel:true,bridgeVersion:"4.1.128"};
        break;
      case "open":
        copy = arg("--path");
        assert.notEqual(copy,project);
        assert.equal(readFileSync(copy,"utf8"),bytes);
        value = {sessionId,path:copy,headless:true};
        break;
      case "invoke":
        assert.equal(arg("--code"),pinProbeCode);
        assert.equal(arg("--session"),sessionId);
        value = await observe(fault,++sample === 2);
        break;
      case "session":
        assert.deepEqual(args,["session","close","--session",sessionId,"--destroy"]);
        value = {sessionId,status:"closed",headless:true};
        break;
      default: throw new Error("unexpected action");
    }
    return JSON.stringify({ok:true,value});
  };
  const capture = () => collectEdaPins(project,"simulated",run);
  const verify = () => {
    assert.equal(readFileSync(project,"utf8"),bytes);
    assert.equal(existsSync(copy),false);
    assert.deepEqual(calls, fault === "multiple-pages" ? [] :
      ["doctor","open","invoke",...(!fault || fault === "unstable" ? ["invoke"] : []),"session"]);
  };
  return {capture,verify};
}

test("simulated EDA pins: exact inventories, sorted repeated reads, explicit empty vs auto-named nets", async t => {
  const sim = simulation(t);
  const snap = await sim.capture();
  sim.verify();
  assert.match(snap.sha256,/^[0-9a-f]{64}$/);
  assert.deepEqual(snap,{
    schemaVersion:1,source:"eda",sha256:snap.sha256,page:"p1",complete:true,
    components:["R1","R2"].map(ref => ({ref,pins:[{number:"1",net:"$1N1"},{number:"2",net:null}]})),
  });
});

for (const fault of ["multiple-pages","not-ready","foreign-project","lost-focus","stale-doc","cross-page","ref-drift",
  "duplicate-ref","duplicate-uid","swapped-uid","missing-part","extra-part","unreadable","duplicate-pin","missing-pin",
  "extra-pin","mismatched-key","conflicting-number","omitted-net","null-net","blank-net","unknown-net","invalid-json","unstable"]) {
  test("simulated EDA pins: reject "+fault, async t => {
    const sim = simulation(t,fault);
    await assert.rejects(sim.capture, (error:Error) => !error.message.includes("private-raw-data"));
    sim.verify();
  });
}
