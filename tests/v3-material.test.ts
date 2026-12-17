import assert from "node:assert/strict";
import test from "node:test";
import { type Bom } from "../src/bom.ts";
import { validateMaterialPolicy, type MaterialEndpoint, type Policy } from "../src/material-policy.ts";
import { review } from "../src/review.ts";

const id = {page:"Power",ref:"R1"};
const from = {value:"1kΩ",supplierId:"LCSC-OLD",manufacturerId:"PART-1K"};
const to = {value:"2kΩ",supplierId:"LCSC-NEW",manufacturerId:"PART-2K"};
const initial:Bom = {addIntoBom:true,supplier:"Example Seller",manufacturer:"Example Manufacturer",
  supplierId:from.supplierId,manufacturerId:from.manufacturerId};
const baseSha256 = "a".repeat(64), proposedSha256 = "b".repeat(64);
const material = (old:MaterialEndpoint = from, next:MaterialEndpoint = to) => ({
  schemaVersion:2,confirmed:true,baseSha256,required:[],allow:[],replacements:[{...id,from:old,to:next}]
} satisfies Policy);
const legacy = ():Policy => ({
  schemaVersion:1,confirmed:true,baseSha256,required:[{...id,field:"value",from:from.value,to:to.value}],allow:[]
});
function snapshots() {
  const a = {schemaVersion:2,source:"fixture",sha256:baseSha256,expectedPages:["Power","Auxiliary"],pages:[
    {id:"Power",components:[{ref:"R1",kind:"resistor",value:from.value,bom:structuredClone(initial)}]},
    {id:"Auxiliary",components:[{ref:"R1",kind:"resistor",value:"4kΩ",bom:structuredClone(initial)}]},
  ]} as const;
  const b = {...structuredClone(a),sha256:proposedSha256};
  return [a,b] as unknown as [Parameters<typeof review>[0],Parameters<typeof review>[1]];
}
function replace(b:Parameters<typeof review>[1], endpoint:MaterialEndpoint=to) {
  const c=b.pages[0].components[0];
  c.value=endpoint.value;
  c.bom={...initial,supplierId:endpoint.supplierId,manufacturerId:endpoint.manufacturerId};
  if (endpoint.supplier !== undefined) c.bom.supplier=endpoint.supplier;
  if (endpoint.manufacturer !== undefined) c.bom.manufacturer=endpoint.manufacturer;
}

test("v2 exact joint material and value authorization permits only a verified replacement",()=>{
  const [a,b]=snapshots(), p=material();
  validateMaterialPolicy(p);
  replace(b,{...to,value:"2000Ω"});
  const verified=review(a,b,p);
  assert.equal(verified.status,"pass");
  assert.equal(verified.findings.filter(x=>x.type==="bom-replacement-authorized").length,2);
  assert.ok(verified.findings.some(x=>x.type==="replacement-target-met"));
  assert.equal(review(a,b,legacy()).status,"block"); // no transitive BOM permission
});

test("changing only the value on a BOM-bound item is not a clean pass",()=>{
  const [a,b]=snapshots();
  b.pages[0].components[0].value=to.value;
  const byValue=review(a,b,legacy());
  assert.equal(byValue.status,"review");
  assert.ok(byValue.findings.some(x=>x.type==="value-changed-without-part-change"));
  assert.equal(review(a,b,material()).status,"block");
  b.pages[0].components[0].value="1000Ω";
  const styleOnly=review(a,b,{...legacy(),required:[]});
  assert.equal(styleOnly.status,"pass");
  assert.ok(!styleOnly.findings.some(x=>x.type==="value-changed-without-part-change"));
});

test("wrong linked target or undeclared change cannot inherit permission",()=>{
  const [a,b]=snapshots();
  replace(b,{...to,manufacturerId:"OTHER-PART"});
  const p=material();
  assert.equal(review(a,b,p).status,"block");
  assert.ok(review(a,b,p).findings.some(x=>x.type==="replacement-target-missed"));
  replace(b);
  b.pages[0].components[0].bom!.addIntoBom=false;
  const flag=review(a,b,p);
  assert.equal(flag.status,"block");
  assert.ok(flag.findings.some(x=>x.type==="bom-changed"&&x.field==="bom.addIntoBom"));
  b.pages[0].components[0].bom!.addIntoBom=true;
  b.pages[1].components[0].bom!.supplierId="SAME-REF-OTHER-PAGE";
  const other=review(a,b,p);
  assert.equal(other.status,"block");
  assert.ok(other.findings.some(x=>x.type==="bom-changed"&&x.page==="Auxiliary"));
});

test("exactly paired manufacturer and supplier names may be approved without broadening other fields",()=>{
  const [a,b]=snapshots();
  const replacementFrom={...from,supplier:initial.supplier!,manufacturer:initial.manufacturer!};
  const replacementTo={...to,supplier:"Another Seller",manufacturer:"Another Manufacturer"};
  replace(b,replacementTo);
  const p=material(replacementFrom,replacementTo);
  validateMaterialPolicy(p);
  assert.equal(review(a,b,p).status,"pass");
  assert.equal(review(a,b,material()).status,"block");
});

test("unknown candidate material evidence is review if all available linked fields match",()=>{
  const [a,b]=snapshots(); replace(b);
  b.pages[0].components[0].bom!.manufacturerId=null;
  const r=review(a,b,material());
  assert.equal(r.status,"review");
  assert.equal(r.coverage.bom,"partial");
  assert.ok(r.findings.some(x=>x.type==="replacement-target-unavailable"));
  assert.ok(r.findings.some(x=>x.type==="bom-replacement-pending"));
});

test("bad or unverifiable baseline invalidates the authorization; known differences remain visible",()=>{
  const [a,b]=snapshots(); replace(b);
  b.pages[1].components[0].bom!.supplierId="CHANGED";
  a.pages[0].components[0].bom!.manufacturerId=null;
  const r=review(a,b,material());
  assert.equal(r.status,"review");
  assert.ok(r.findings.some(x=>x.type==="replacement-from-unavailable"));
  assert.ok(r.findings.some(x=>x.type==="bom-changed"&&x.page==="Auxiliary"));
  a.pages[0].components[0].bom!.manufacturerId="DIFFERENT-BASE";
  const mismatch=review(a,b,material());
  assert.equal(mismatch.status,"review");
  assert.ok(mismatch.findings.some(x=>x.type==="replacement-from-mismatch"));
});

test("legacy unparseable required starting value cannot underpin a block verdict",()=>{
  const [a,b]=snapshots();
  a.pages[0].components[0].value="?";
  b.pages[1].components[0].bom!.supplierId="CHANGED";
  const r=review(a,b,legacy());
  assert.equal(r.status,"review");
  assert.ok(r.findings.some(x=>x.type==="unknown-quantity"&&x.page==="Power"));
  assert.ok(r.findings.some(x=>x.type==="bom-changed"&&x.page==="Auxiliary"));
});

test("legacy snapshots or conflicting joint rules cannot be used to approve an atomic replacement",()=>{
  const [a,b]=snapshots(); replace(b);
  for (const snap of [a,b]) {
    snap.schemaVersion=1;
    for (const page of snap.pages) for (const c of page.components) delete c.bom;
  }
  const r=review(a,b,material());
  assert.equal(r.status,"review");
  assert.ok(r.findings.some(x=>x.type==="replacement-from-unavailable"));
  const both={...material(),allow:[{...id,field:"value" as const}]};
  assert.ok(review(a,b,both).findings.some(x=>x.type==="duplicate-target"));
});

test("strict shape requires concrete declared IDs, paired optional fields, and a new material ID",()=>{
  const p=material();
  assert.throws(()=>validateMaterialPolicy({...p,allowBomChangeWithValue:true}));
  assert.throws(()=>validateMaterialPolicy(material(from,{...to,supplier:"Only one side"})));
  assert.throws(()=>validateMaterialPolicy(material(from,{...to,supplierId:"",manufacturerId:""})));
  assert.throws(()=>validateMaterialPolicy(material(from,{...from,value:to.value})));
  assert.throws(()=>validateMaterialPolicy(material(from,{...from,supplierId:""})));
  assert.throws(()=>validateMaterialPolicy({...legacy(),replacements:[]}));
  assert.doesNotThrow(()=>validateMaterialPolicy(material({...from,manufacturerId:""},{...to,manufacturerId:""})));
});

test("replacement opt-in device IDs are checked along with the value and material IDs",()=>{
  const [a,b]=snapshots(); replace(b);
  const d0={name:"Old Part",deviceUuid:"id-old",deviceLibraryUuid:"lib-example",valuePresent:true};
  const d1={...d0,name:"New Part",deviceUuid:"id-new"};
  a.schemaVersion=3; b.schemaVersion=3;
  a.pages[0].components[0].device=d0;
  b.pages[0].components[0].device=d1;
  const p=material({...from,name:"Old Part",deviceUuid:"id-old",deviceLibraryUuid:"lib-example"},
    {...to,name:"New Part",deviceUuid:"id-new",deviceLibraryUuid:"lib-example"});
  validateMaterialPolicy(p);
  assert.equal(review(a,b,p).status,"pass");
  b.pages[0].components[0].device={...d1,name:null};
  const partial=review(a,b,p);
  assert.equal(partial.status,"review");
  assert.ok(partial.findings.some(x=>x.type==="replacement-target-unavailable"));
  b.pages[0].components[0].device={...d1,deviceUuid:"id-unexpected"};
  const wrong=review(a,b,p);
  assert.equal(wrong.status,"block");
  assert.ok(wrong.findings.some(x=>x.type==="replacement-target-missed" &&
    x.message.includes("device.deviceUuid")));
  assert.throws(()=>validateMaterialPolicy(material({...from,name:"Old"},to)));
});

test("a proven zero-device v3 cover sheet is covered, not missing",()=>{
  const [a,b]=snapshots();
  for (const s of [a,b]) {
    s.schemaVersion=3;
    s.expectedPages.push("Cover");
    s.pages.push({id:"Cover",issues:[],components:[]});
  }
  replace(b);
  const assessed=review(a,b,material());
  assert.equal(assessed.status,"pass");
  assert.ok(assessed.coverage.comparedPages.includes("Cover"));
  assert.equal(assessed.coverage.bom,"checked");
  b.pages.find(p=>p.id==="Cover")!.issues=["unclassified"];
  assert.equal(review(a,b,material()).status,"review");
});
