import test from "node:test";
import assert from "node:assert/strict";
import {compareL1ToL2} from "../src/l1-golden.ts";
import {previewLooseProject} from "../src/l1-reader.ts";

const preview=(source="loose-file-preview")=>({schemaVersion:1,status:"needs-eda-verify",source,
 designContentSha256:"a".repeat(64),issues:[],
 pages:[{id:"s",title:"Page One",schematicTitle:"Schematic",readStatus:"observed",
  parts:[{ref:"R1",partSlot:"R",properties:{Value:"1kΩ",Name:"literal","Unique ID":"U","Add into BOM":"yes","Convert to PCB":"no","Manufacturer Part":"M",Tolerance:"1%"}}]}]});
const snapshot=()=>({schemaVersion:3,source:"eda",sha256:"b".repeat(64),expectedPages:["s"],
 pages:[{id:"s",title:"Page One",schematicName:"Schematic",issues:[],
  components:[{ref:"R1",value:"1kΩ",bom:{addIntoBom:true,manufacturerId:"M"},
   device:{name:"literal",uniqueId:"U",subPartName:"R",addIntoPcb:false,valuePresent:true,ratings:{Tolerance:"1%"}}}]}]});
const at=(x:ReturnType<typeof compareL1ToL2>,field:string)=>x.checks.find(c=>c.field===field);
test("compare supported fields as literal scoped diagnostics, for loose and archive projections",()=>{
 for (const p of [preview(),preview("epro2-preview")]){
  const x=compareL1ToL2(p,snapshot());
  assert.equal(x.status,"scoped-agreement");
  for (const field of ["value","name","uniqueId","partSlot","addIntoBom","addIntoPcb","manufacturerId","rating.Tolerance"])
   assert.equal(at(x,field)?.state,"agree",field);
  assert.equal(at(x,"supplier")?.state,"unobserved");
  assert.equal(at(x,"connectivity")?.state,"out-of-scope");
  assert.equal(x.authority,"diagnostic-only");
  assert.equal(x.inputs.sameProjectProven,false);
 }
});
test("strict exact comparison: representation changes and boolean differences remain visible",()=>{
 const s=snapshot();
 s.pages[0].components[0].value="1000Ω";
 s.pages[0].components[0].bom.addIntoBom=false;
 const x=compareL1ToL2(preview(),s);
 assert.equal(x.status,"disagreement");
 assert.deepEqual(at(x,"value"),{page:"s",ref:"R1",field:"value",state:"mismatch",l1:"1kΩ",l2:"1000Ω"});
 assert.equal(at(x,"addIntoBom")?.state,"mismatch");
});
test("unobserved, duplicate and incomplete input is not equated",()=>{
 let s=snapshot(), p=preview();
 s.pages[0].components[0].device.valuePresent=false;
 assert.equal(compareL1ToL2(p,s).status,"insufficient-evidence");
 s=snapshot();
 s.pages[0].components.push({...s.pages[0].components[0]});
 let x=compareL1ToL2(p,s);
 assert.equal(x.status,"insufficient-evidence");
 assert.equal(at(x,"part.inventory")?.reason,"missing-or-ambiguous-component-pair");
 p.pages[0].readStatus="incomplete";
 x=compareL1ToL2(p,snapshot());
 assert.equal(x.status,"insufficient-evidence");
 assert.equal(at(x,"value"),undefined);
});
test("an unconfirmed EDA source label, unsupported property values and conflicts are not evidence",()=>{
 let s=snapshot(); s.source="fixture";
 assert.equal(compareL1ToL2(preview(),s).status,"insufficient-evidence");
 const p=preview();
 p.pages[0].parts[0].properties["Add into BOM"]="true";
 p.pages[0].parts[0].properties.Value="={AnotherValue}";
 const x=compareL1ToL2(p,snapshot());
 assert.equal(x.status,"insufficient-evidence");
 assert.equal(at(x,"value")?.state,"unobserved");
 assert.equal(at(x,"addIntoBom")?.state,"unobserved");
});
test("existing loose fixture can be compared to a deliberately slim historical snapshot",async()=>{
 const p=await previewLooseProject("examples/eda-original/T0-baseline");
 const s={schemaVersion:1,source:"eda",sha256:"b".repeat(64),expectedPages:["038bd8419c89c281","e9f1122f3aa4596f"],pages:[
  {id:"038bd8419c89c281",components:[{ref:"R2",value:"10kΩ"}]},
  {id:"e9f1122f3aa4596f",components:[{ref:"R1",value:"1kΩ"}]},
 ]};
 const x=compareL1ToL2(p,s);
 assert.deepEqual(x.valueScope,{checksAgreed:2,complete:true});
 assert.equal(x.counts.mismatch,0);
 assert.ok(x.counts.unobserved>0);
});
