import test from "node:test";
import assert from "node:assert/strict";
import {buildIdentityHints} from "../src/identity-hints.ts";
import {review} from "../src/review.ts";

const part=(id:string|null,slot:string|null,ref:string,device="device")=>({
 ref,kind:"part",value:"",
 bom:{addIntoBom:true,manufacturer:"",manufacturerId:"",supplier:"",supplierId:""},
 device:{name:"demo",addIntoPcb:true,footprint:"library/fp",footprintName:"SOT",
  deviceUuid:device,deviceLibraryUuid:"library",uniqueId:id,subPartName:slot,valuePresent:false,ratings:{}},
});
type Part=ReturnType<typeof part>;
const page=(id:string,components:Part[],issues:string[]=[])=>
 ({id,title:"图页 "+id,schematicName:"主板",issues,components});
const snapshot=(pages:ReturnType<typeof page>[],sha="a",source:"fixture"|"eda"="fixture")=>
 ({schemaVersion:3 as const,source,sha256:sha.repeat(64),expectedPages:pages.map(x=>x.id),pages});

test("identity observations augment display without changing refs, policy or verdict",()=>{
 const a=snapshot([page("p1",[part("U-1","","R1")]),page("p2",[])]);
 const b=snapshot([page("p2",[part("U-1","","R5")]),page("p1",[])],"b");
 const auth={schemaVersion:1 as const,baseSha256:a.sha256,confirmed:true,required:[],allow:[]};
 const original=structuredClone([a,b,auth]);
 const verdict=review(a,b,auth);
 const out=buildIdentityHints(a,b);
 assert.equal(out.status,"hints-only");assert.equal(out.source,"fixture");
 assert.deepEqual(out.hints,[{kind:"possible-ref-and-page-change",uniqueId:"U-1",subPartName:"",
  before:{page:"p1",ref:"R1",pageTitle:"图页 p1"},after:{page:"p2",ref:"R5",pageTitle:"图页 p2"}}]);
 assert.equal(verdict.status,"block");
 assert.deepEqual(review(a,b,auth),verdict);
 assert.deepEqual([a,b,auth],original);
});

test("multipart grouping requires an identical named slot set and same library-device evidence",()=>{
 const a=snapshot([page("p1",[part("U-1","A","U1")]),page("p2",[part("U-1","B","U1")])]);
 const b=snapshot([page("p1",[part("U-1","A","U1")]),page("p2",[part("U-1","B","U3")])],"b");
 const out=buildIdentityHints(a,b);
 assert.equal(out.multipart[0].uniqueId,"U-1");
 assert.deepEqual(out.multipart[0].slots.map(x=>x.subPartName),["A","B"]);
 assert.equal(out.hints[0].kind,"possible-ref-rename");
 assert.equal(out.hints[0].subPartName,"B");
 b.pages[1].components[0].device.subPartName="C";
 const mismatch=buildIdentityHints(a,b);
 assert.deepEqual(mismatch.multipart,[]);
 assert.deepEqual(mismatch.hints,[]);
 assert.ok(mismatch.issues.some(x=>x.code==="slot-set-changed"));
});

test("duplicate slots and cross-UID shared coordinates are not matched",()=>{
 const a=snapshot([page("p1",[part("U-1","A","U1")]),page("p2",[part("U-1","A","U2")])]);
 const b=snapshot([page("p1",[part("U-1","A","U4"),part("U-2","B","U4")]),page("p2",[])],"b");
 const out=buildIdentityHints(a,b);
 assert.deepEqual(out.hints,[]);assert.deepEqual(out.multipart,[]);
 assert.ok(out.issues.some(x=>x.code==="ambiguous-id-or-slot"));
 assert.ok(out.issues.some(x=>x.code==="ambiguous-coordinate"));
});

test("blank UID does not establish identity; unreadable IDs and incomplete coverage disable matching",()=>{
 const a=snapshot([page("p",[part("U-1","","R1"),part("","","R2")])]);
 const b=snapshot([page("p",[part("U-1","","R5"),part("","","R6")])],"b");
 assert.deepEqual(buildIdentityHints(a,b).hints.map(x=>x.uniqueId),["U-1"]);
 b.pages[0].components[1].device.uniqueId=null;
 assert.equal(buildIdentityHints(a,b).status,"not-checked");
 b.pages[0].components.pop();
 b.expectedPages.push("missing");
 assert.equal(buildIdentityHints(a,b).status,"not-checked");
 b.expectedPages.pop();
 b.pages[0].issues=["unproven-empty-page"];
 assert.equal(buildIdentityHints(a,b).status,"not-checked");
});

test("old, mixed-source and contradictory same-digest inputs cannot provide identity evidence",()=>{
 const a=snapshot([page("p",[part("U-1","","R1")])],"a","eda");
 const b=snapshot([page("p",[part("U-1","","R5")])],"a","eda");
 assert.equal(buildIdentityHints(a,b).issues[0]?.code,"same-digest-different-observation");
 assert.equal(buildIdentityHints(a,{...b,source:"fixture"}).issues[0]?.code,"different-source");
 assert.equal(buildIdentityHints(a,{...b,schemaVersion:2}).status,"not-checked");
 b.sha256="b".repeat(64);
 b.pages[0].components[0].device.deviceUuid="different";
 assert.equal(buildIdentityHints(a,b).issues[0]?.code,"device-reference-changed");
 assert.deepEqual(buildIdentityHints(a,b).hints,[]);
});
