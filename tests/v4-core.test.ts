import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makePolicy,reviewActive, type Snapshot, type Part } from "../src/v4-core.ts";
import { sha256 } from "../src/v4-digest.ts";
import { v4Report } from "../src/v4-report.ts";

function fixture(split=false):Snapshot {
  const part=(i:number):Part=>({
    uid:split?"u":"u"+i,slot:split?["A","B"][i]:"",ref:split?"U1":"R"+(1+i),primitive:"p"+i,
    value:"1kΩ",device:"/device",attributes:{valuePresent:true,"Rated Voltage":"10V"},
    bom:{addIntoBom:true,manufacturer:"",manufacturerId:"",supplier:"",supplierId:""},
    pins:[{number:String(i*2+1),net:"SIG"},{number:String(i*2+2),net:null}]});
  return {schemaVersion:4,project:"A",issues:[],pages:[0,1].map(i=>({
    id:"page"+i,title:"P"+i,schematic:"s",parts:[part(i)]}))};
}
const at=(s:Snapshot,i=0)=>s.pages[i].parts[0];
const confirmed=(s:Snapshot)=>({...makePolicy(s),confirmed:true});
function alter(fn:(x:Snapshot)=>void,split=false){
  const a=fixture(split),b=structuredClone(a);
  fn(b);
  return reviewActive(a,b,confirmed(a));
}
test("portable SHA-256 matches crypto, including Unicode and padding boundaries",()=>{
  for(const s of ["","板卡Ω😀",...([55,56,63,64,65,120,65537].map(n=>"a".repeat(n)))])
    assert.equal(sha256(s),createHash("sha256").update(s).digest("hex"));
});
test("binding ignores iteration order and temporary path IDs, binds observed design",()=>{
  const a=fixture(),b=structuredClone(a);
  b.project="other-temp";b.pages.reverse();at(b).pins.reverse();
  assert.deepEqual(makePolicy(a),makePolicy(b));
  at(b).pins[0].net="new";
  assert.notEqual(makePolicy(a).baseDigest,makePolicy(b).baseDigest);
});
test("UID authorization follows the physical part through a ref swap",()=>{
  const a=fixture(),b=structuredClone(a);
  at(b).ref="R2";at(b,1).ref="R1";
  const p=confirmed(a);
  p.required.push({uid:"u0",slot:"",from:"1kΩ",to:"2kΩ"});
  assert.equal(reviewActive(a,b,p).status,"block");
  at(b,1).value="2kΩ";
  assert.equal(reviewActive(a,b,p).status,"block");
  at(b,1).value="1kΩ";at(b).value="2kΩ";
  const r=reviewActive(a,b,p);
  assert.equal(r.status,"pass");
  assert.equal(r.findings.filter(f=>f.type==="renumber").length,2);
  assert.equal(r.findings.find(f=>f.type==="authorized")?.ref,"R2");
});
test("split UID has two locations and four pins, distinct permissions and a single physical count",()=>{
  const s=fixture(true),p=confirmed(s),b=structuredClone(s);
  p.required.push({uid:"u",slot:"B",from:"1kΩ",to:"2kΩ"});
  at(b,1).value="2kΩ";
  const r=reviewActive(s,b,p);
  assert.deepEqual(r.coverage,{parts:2,pages:2,devices:1,pins:4});
  assert.equal(r.status,"pass");assert.equal(r.findings[0].page,"page1");
  at(b).value="2kΩ";
  assert.equal(reviewActive(s,b,p).status,"block");
});
test("moving an intact symbol between pages of a schematic is traceable",()=>{
  const r=alter(s=>s.pages[0].parts.push(s.pages[1].parts.pop()!));
  assert.equal(r.status,"pass");assert.equal(r.findings[0].type,"move");
});
test("ambiguous identities, unobserved attributes and incomplete pins never pass",()=>{
  for(const change of [
    (s:Snapshot)=>at(s).uid="",(s:Snapshot)=>at(s).slot="B",(s:Snapshot)=>at(s).slot="",
    (s:Snapshot)=>at(s).device="",(s:Snapshot)=>at(s).ref="U2",(s:Snapshot)=>at(s).pins[0].number="3",
    (s:Snapshot)=>at(s).pins[0].net=" ",(s:Snapshot)=>at(s).bom.manufacturer=null,
    (s:Snapshot)=>s.issues.push("unverified-pin"),(s:Snapshot)=>at(s).pins=[],
  ]) assert.equal(alter(change,true).status,"review",String(change));
  assert.equal(alter(s=>at(s).ref="R2").status,"review");
});
test("positive unauthorized edits survive independent missing evidence",()=>{
  assert.equal(alter(s=>{s.issues.push("unverified-pin");at(s).value="5k";}).status,"block");
});
test("unknown material fields cannot hide a proven rewire",()=>{
  const r=alter(s=>{
    at(s).bom.supplier=null;
    s.issues.push("unreadable-attribute");
    const pins=at(s,1).pins;
    pins[0].net=null;
    pins[1].net="SIG";
  });
  assert.equal(r.status,"block");
  assert.equal(r.findings.filter(f=>f.type==="connection"&&f.severity==="block").length,3);
  assert.ok(r.findings.some(f=>f.severity==="review"));
});
test("missing netlist evidence alone must not be called a proven disconnect",()=>{
  const r=alter(s=>{s.issues.push("unverified-pin"); at(s,1).pins.shift();});
  assert.equal(r.status,"review");
  assert.ok(!r.findings.some(f=>f.severity==="block"));
});
test("an unavailable Value is not an observed empty value",()=>{
  const r=alter(s=>{s.issues.push("unreadable-properties");at(s).value="";at(s).attributes!.valuePresent=null;});
  assert.equal(r.status,"review");
  assert.equal(alter(s=>{at(s).value="";at(s).attributes!.valuePresent=false;}).status,"block");
});
test("only a complete, confirmed, unambiguous exact policy grants authority",()=>{
  const s=fixture(),p=confirmed(s),goal={uid:"u0",slot:"",from:"1kΩ",to:"2kΩ"};
  for (const policy of [makePolicy(s),{...p,baseDigest:"wrong"},{...p,allow:true},
    {...p,required:[goal,goal]},{...p,required:[{...goal,uid:"none"}]},
    {...p,required:[{...goal,from:"3k"}]},{...p,required:[{...goal,to:""}]}])
    assert.equal(reviewActive(s,s,policy).status,"review");
});
test("identity addition/removal, BOM, device and rating changes block",()=>{
  for(const f of [(s:Snapshot)=>at(s).uid="new",(s:Snapshot)=>s.pages.pop(),
    (s:Snapshot)=>at(s).bom.addIntoBom=false,(s:Snapshot)=>at(s).device="/another",
    (s:Snapshot)=>at(s).attributes!["Rated Voltage"]="5V",(s:Snapshot)=>at(s).pins.pop(),
    (s:Snapshot)=>at(s).pins.push({number:"99",net:null})])
    assert.equal(alter(f).status,"block",String(f));
  const removed=alter(s=>s.pages.pop()!);
  assert.ok(removed.findings.filter(f=>f.type==="part-missing").every(f=>!f.primitive&&!f.page));
});
test("renaming a cross-page net preserves topology, split/merge/detach do not",()=>{
  const renamed=alter(s=>s.pages.forEach(p=>p.parts[0].pins[0].net="X"));
  assert.equal(renamed.status,"pass");assert.equal(renamed.findings[0].type,"net-rename");
  for(const net of [null,"X"])assert.equal(alter(s=>at(s).pins[0].net=net).status,"block");
  assert.equal(alter(s=>at(s).pins[1].net="SIG").status,"block");
});
test("same net name and size with a changed peer also flags the untouched page",()=>{
  const r=alter(s=>{const pins=at(s,1).pins;pins[0].net=null;pins[1].net="SIG"});
  assert.equal(r.status,"block");
  const f=r.findings.find(f=>f.page==="page0")!;
  assert.ok(f.message.includes("R2.3")&&f.message.includes("R2.4"));
});
test("net names are local to a schematic",()=>{
  const s=fixture();s.pages[1].schematic="another";
  const b=structuredClone(s);at(b).pins[0].net="RENAMED";
  assert.equal(reviewActive(s,b,confirmed(s)).status,"pass");
});
test("report escapes untrusted values",()=>{
  const r=alter(s=>at(s).value="<script>alert(1)</script>");
  assert.ok(!v4Report(r,false).includes("<script>"));
});
test("CLI replay reports and rejects malformed input, duplicate keys and output reuse",t=>{
  const dir=mkdtempSync(join(tmpdir(),"v4-replay-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const a=fixture(),b=structuredClone(a);
  const save=(name:string,data:any)=>writeFileSync(join(dir,name),JSON.stringify(data));
  save("a",a);save("b",b);save("p",confirmed(a));
  const run=(dest:string)=>spawnSync(process.execPath,["src/cli.ts","v4-replay","--base",join(dir,"a"),
    "--candidate",join(dir,"b"),"--policy",join(dir,"p"),"--out",join(dir,dest)],{windowsHide:true}).status;
  assert.equal(run("ok"),0);assert.equal(run("ok"),3);
  at(b).value="unexpected";save("b",b);
  assert.equal(run("blocked"),1);
  assert.equal(JSON.parse(readFileSync(join(dir,"blocked","result.json"),"utf8")).status,"block");
  save("p",makePolicy(a));assert.equal(run("pending"),2);
  writeFileSync(join(dir,"p"),'{"confirmed":true,"confirmed":false}');assert.equal(run("dup"),3);
  save("p",confirmed(a));save("b",{...b,extra:1});assert.equal(run("invalid"),3);
});
