import test from "node:test";
import assert from "node:assert/strict";
import { captureStable, locate } from "../extension/host.ts";
import { openReview } from "../extension/index.ts";

test("4.2 opens a right panel, 4.1 without the API or with a rejected panel opens a right-aligned window",async()=>{
  for (const variant of ["ok","absent","false","throw"]) {
    const calls:any[]=[];
    const frame:any = {openIFrame:(...args:any[])=>{calls.push(args);return true;}};
    if (variant !== "absent") frame.openIFrameToPanel=(...args:any[])=>{
      calls.push(args);
      if (variant==="throw") throw new Error("unsupported");
      return variant==="ok";
    };
    const root:any=globalThis;
    root.eda={sys_IFrame:frame,sys_Window:{getViewportSize:()=>({width:1280,height:800})}};
    try { await openReview(); } finally { delete root.eda; }
    if (variant==="ok") {
      assert.equal(calls.length,1);
      assert.deepEqual(calls[0].slice(1,4),["/iframe/index.html","right","sch-attr"]);
    } else {
      assert.equal(calls.at(-1)[0],"/iframe/index.html");
      assert.equal(calls.at(-1)[4].x,900);
    }
  }
});

const target={page:"second",primitive:"sym",uid:"chip",slot:"B",ref:"U4"};
function fixture() {
  const doc={uuid:"first",tabId:"t-first",parentProjectUuid:"project",documentType:1};
  const trace:string[]=[];
  const component={
    getState_UniqueId:()=>"chip",getState_SubPartName:()=>"B",
    getState_Designator:()=>"U4",getState_PrimitiveId:()=>"sym"
  };
  const host={
    dmt_SelectControl:{getCurrentDocumentInfo:()=>({...doc})},
    dmt_EditorControl:{
      openDocument:(id:string)=>"t-"+id,
      waitForDocumentReady:()=>true,
      activateDocument:(tab:string)=>{doc.tabId=tab;doc.uuid=tab.slice(2);trace.push(tab);return true;},
      zoomToSelectedPrimitives:(tab:string)=>{trace.push("zoom:"+tab);return true;}
    },
    sch_PrimitiveComponent:{get:()=>component},
    sch_SelectControl:{
      clearSelected:()=>{trace.push("clear");},
      doSelectPrimitives:(ids:string[])=>{trace.push("select:"+ids.join());return true;},
      getAllSelectedPrimitives_PrimitiveId:()=>["sym"]
    }
  };
  return {host,trace,doc};
}

test("double capture restores original page on success, unstable reads and exceptions", async()=>{
  for (const mode of ["pass","unstable","error"]) {
    const {host,doc}=fixture();
    let n=0;
    const read=async()=>{
      host.dmt_EditorControl.activateDocument("t-second");
      if (mode==="error") throw new Error("read failed");
      return {project:"project",count:mode==="pass"?1:++n};
    };
    const pending = captureStable(host,"project",read);
    if (mode==="pass") assert.equal((await pending).count,1);
    else await assert.rejects(pending,mode==="error"?/read failed/:/不一致/);
    assert.equal(doc.uuid,"first");
  }
});

test("cross-page jump selects and zooms only the exact live UID, slot, primitive and ref",async()=>{
  const {host,trace} = fixture();
  await locate(host,"project",target);
  assert.deepEqual(trace,["t-second","clear","select:sym","zoom:t-second"]);
  for (const field of ["uid","slot","primitive","ref"]) {
    const f=fixture();
    await assert.rejects(locate(f.host,"project",{...target,[field]:"mismatch"}),/身份/);
    assert.deepEqual(f.trace,["t-second"]);
  }
});

test("project switch or focus mismatch stops selection, incorrect selection stops zoom",async()=>{
  const {host,trace}=fixture();
  await assert.rejects(locate(host,"other",target),/工程/);
  assert.deepEqual(trace,[]);
  host.dmt_EditorControl.activateDocument=()=>true;
  await assert.rejects(locate(host,"project",target),/图页/);
  assert.deepEqual(trace,[]);
  const f=fixture();
  f.host.sch_SelectControl.getAllSelectedPrimitives_PrimitiveId=()=>["other"];
  await assert.rejects(locate(f.host,"project",target),/缩放/);
  assert.ok(!f.trace.some(x=>x.startsWith("zoom")));
});
