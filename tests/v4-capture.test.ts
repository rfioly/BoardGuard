import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureActive } from "../src/v4-capture.ts";
import { collectV4 } from "../src/v4-native.ts";

function fake(fault = "") {
  let page = "", exports = 0;
  const eda = {
    dmt_Project:{
      waitForReady:async()=>true,
      getCurrentProjectInfo:async()=>({uuid:"project",data:[{itemType:"Board",schematic:{
        uuid:"s",page:[{uuid:"b"},{uuid:"a"}],
      }}]}),
    },
    dmt_EditorControl:{
      openDocument:async(id:string)=>{page=id;return "tab"+id;},
      waitForDocumentReady:async()=>true,
    },
    dmt_SelectControl:{getCurrentDocumentInfo:async()=>({
      documentType:1,parentProjectUuid:"project",uuid:page,tabId:exports && fault==="focus"?"wrong":"tab"+page,
    })},
    sch_Document:{waitForAllDocsConsistent:async()=>({ok:true})},
    sch_PrimitiveComponent:{
      getAllPrimitiveId:async()=>fault==="inventory"?["e1","e2"]:["e1"],
      getAll:async()=>[{
        getState_ComponentType:()=>"part",getState_PrimitiveId:()=>"e1",getState_UniqueId:()=>"u",
        getState_Designator:()=>"U1",getState_SubPartName:()=>fault==="slot"?"a":page,
        getState_OtherProperty:()=>fault==="lost-properties"?undefined:({Value:fault==="bad-value"?null:"5k","Rated Voltage":"10V","Channel ID":"ignored"}),
        getState_AddIntoPcb:()=>true,getState_Name:()=>"={Value}",getState_Footprint:()=>undefined,
        getState_Component:()=>fault==="unbound"?undefined:({libraryUuid:"",uuid:"device"}),
        getState_AddIntoBom:()=>false,getState_Manufacturer:()=>undefined,getState_ManufacturerId:()=>undefined,
        getState_Supplier:()=>"",getState_SupplierId:()=>"",
      }],
      getAllPinsByPrimitiveId:async()=>[{pinNumber:page==="a" || fault==="repeated"?"1":"2"}],
    },
    sch_Netlist:{getNetlist:async()=>{
      exports++;
      const component = {
        props:{Designator:fault==="ref"?"U2":"U1","Unique ID":fault==="uid"?"other":"u"},
        pinInfoMap:{
          "1":{number:"1",net:fault==="drift"?"other":"signal"},
          "2":fault==="missing"?undefined:{number:"2",net:fault==="unknown"?null:""},
          "3":fault==="extra"?{number:"3",net:"extra"}:undefined,
        },
      };
      const raw = JSON.stringify({projectId:fault==="foreign"?"other":"project",components:{u:component}});
      return fault==="dupe"?raw.replace('"net":"signal"','"net":"","net":"signal"'):raw;
    }},
  };
  return {eda,exports:()=>exports};
}

test("V4 collects a split UID across two pages from one complete netlist",async()=>{
  const f = fake();
  const got = await captureActive(f.eda);
  assert.equal(f.exports(),1);
  assert.deepEqual(got.issues,[]);
  const [a,b] = got.pages.map((p:any)=>p.parts[0]);
  assert.equal(a.device,"/device");
  assert.equal(a.bom.addIntoBom,false);
  assert.equal(a.attributes["Rated Voltage"],"10V");
  assert.equal(a.attributes["Channel ID"],undefined);
  assert.deepEqual([a.slot,b.slot],["a","b"]);
  assert.deepEqual(a.pins,[{number:"1",net:"signal"}]);
  assert.deepEqual(b.pins,[{number:"2",net:null}]);
});

test("V4 distinguishes unreadable Value from a confirmed missing field",async()=>{
  for(const fault of ["lost-properties","bad-value"]) {
    const got=await captureActive(fake(fault).eda);
    assert.equal(got.pages[0].parts[0].attributes.valuePresent,null);
    assert.ok(got.issues.length);
  }
});

test("V4 does not invent disconnected pins or accept ambiguous coverage",async()=>{
  for (const fault of ["missing","unknown","repeated","extra","slot","ref","uid","dupe","foreign","inventory","unbound"]) {
    const got = await captureActive(fake(fault).eda);
    assert.ok(got.issues.length,fault);
    if (["missing","unknown","ref","uid","dupe","foreign"].includes(fault))
      assert.deepEqual(got.pages[1].parts[0].pins,[],fault);
  }
  await assert.rejects(captureActive(fake("focus").eda),/焦点/);
});

test("V4 CLI runs the shipped probe twice, verifies the disk manifest and destroys its own session",async t=>{
  const dir = mkdtempSync(join(tmpdir(),"bg-v4-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,"板.eprj3");
  const sessionId = "9a4493a7-d706-4ac2-987b-e51382a643bb";
  for (const mode of ["ok","unstable","manifest"]) {
    const ids = mode==="manifest"?["a","c"]:["a","b"];
    const sheets = Object.fromEntries(ids.map(uuid=>[uuid,{uuid,schematic_uuid:"s",title:"图"+uuid}]));
    writeFileSync(file,JSON.stringify({profile:{sheets,schematics:{s:{uuid:"s"}}}}));
    let copy = "", calls = 0, closed = false;
    const read = collectV4(file,"mock",async args=>{
      let value;
      switch (args[0]) {
        case "doctor":value={connected:true,versionMatch:true,resultChannel:true,bridgeVersion:"4.1.128"};break;
        case "open":copy=args[args.indexOf("--path")+1];value={path:copy,headless:true,sessionId};break;
        case "invoke":{
          const eda = fake(++calls===2 && mode==="unstable"?"drift":"").eda;
          value = await runInNewContext("(async()=>{"+args[args.indexOf("--code")+1]+"})()",{eda,setTimeout,clearTimeout},{timeout:1000});
          break;
        }
        case "session":
          assert.deepEqual(args,["session","close","--session",sessionId,"--destroy"]);
          value={sessionId,status:"closed",headless:true};closed=true;break;
        default:throw Error("unknown command");
      }
      return JSON.stringify({ok:true,value});
    });
    if (mode==="ok") {
      const result:any = await read;
      assert.match(result.rawSha256,/^[0-9a-f]{64}$/);
      assert.equal(result.pages[0].title,"图a");
      assert.deepEqual(result.issues,[]);
    } else await assert.rejects(read,mode==="manifest"?/清单/:/两次采集/);
    assert.equal(calls,mode==="manifest"?1:2);
    assert.notEqual(copy,file);
    assert.equal(closed,true);
    assert.equal(existsSync(copy),false);
  }
});


test("V4 sidebar bounds a non-settling waitForReady call",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const f = fake();
  f.eda.dmt_Project.waitForReady = () => new Promise<boolean>(()=>{});
  const result = captureActive(f.eda);
  t.mock.timers.tick(3000);
  await assert.rejects(result,/超时/);
});
