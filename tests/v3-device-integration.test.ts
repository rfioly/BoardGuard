import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";

const device=(key:string)=>({name:"={Value}",addIntoPcb:true,footprint:"local/F0402",footprintName:"0402",
 deviceUuid:"dev-"+key,deviceLibraryUuid:"local",uniqueId:"uid-"+key,subPartName:"",valuePresent:true,ratings:{Voltage:"10 V",Tolerance:"1%"}});
const bom={addIntoBom:true,manufacturer:"",manufacturerId:"",supplier:"",supplierId:""};
const base={schemaVersion:3,source:"fixture",sha256:"a".repeat(64),expectedPages:["cover","P1","P2"],pages:[
 {id:"cover",title:"说明",schematicName:"主板",issues:[],components:[]},
 {id:"P1",title:"电源",schematicName:"主板",issues:[],components:[{ref:"R1",kind:"resistor",value:"4K7",bom:{...bom},device:device("R1")}]},
 {id:"P2",title:"信号",schematicName:"主板",issues:[],components:[{ref:"R2",kind:"resistor",value:"10R",bom:{...bom},device:device("R2")}]}]};
const rule={schemaVersion:1,baseSha256:base.sha256,confirmed:true,required:[],allow:[]};

function run(edit:(x:typeof base)=>void,code:number,policy:unknown=rule, original=base){
 const d=mkdtempSync(join(tmpdir(),"boardguard-v3-devices-"));
 try{
  const c={...structuredClone(original),sha256:"b".repeat(64)}; edit(c);
  const a=join(d,"base"), b=join(d,"candidate"), p=join(d,"policy"), out=join(d,"out");
  for(const [k,v] of [[a,original],[b,c],[p,policy]] as const)writeFileSync(k,JSON.stringify(v));
  const r=spawnSync(process.execPath,["src/cli.ts","replay","--base",a,"--candidate",b,"--policy",p,"--out",out],{encoding:"utf8",timeout:10000});
  assert.equal(r.status,code,r.stderr||r.stdout||String(r.error));
  const json=(s:string)=>JSON.parse(readFileSync(join(out,s),"utf8"));
  return {result:json("result.json"),diff:json("diff.json"),html:readFileSync(join(out,"report.html"),"utf8")};
 }finally{rmSync(d,{recursive:true,force:true});}
}
test("V3 recognizes proven-empty cover and equivalent RKM values; ordinary labels do not affect UUID targeting",()=>{
 const {result,diff}=run(c=>{c.pages[1].components[0].value="4700 Ω";},0);
 assert.deepEqual(result.coverage.comparedPages,["P1","P2","cover"]);
 assert.ok(result.findings.some((x:any)=>x.type==="equivalent"));
 assert.equal(result.devices.pageLabels.P1,"主板 / 电源");
 assert.equal(diff.coverage.bom,"checked");
});
test("V3 blocks electrical inclusion, footprint and actual device Name changes",()=>{
 const {result,diff,html}=run(c=>{
  const target=c.pages[1].components[0].device;
  target.addIntoPcb=false; target.footprint="local/F0603"; target.name="Other"; target.ratings.Tolerance="5%";
 },1);
 for(const f of ["device.addIntoPcb","device.name","device.footprint","device.rating.Tolerance"]){
  assert.ok(result.findings.some((x:any)=>x.type==="device-field-changed"&&x.field===f&&x.severity==="block"));
  assert.ok(diff.changes.some((x:any)=>x.field===f));
 }
 assert.ok(html.includes("主板 / 电源 (P1)"));
});
test("incomplete inventory makes unmatched parts uncertain without hiding a proven wrong change on another page",()=>{
 const fix=(c:typeof base)=>{
  c.pages[1].issues.push("unsupported-component:module");
  c.pages[1].components=[];
 };
 const uncertain=run(fix,2);
 assert.ok(uncertain.result.findings.some((x:any)=>x.type==="page-device-coverage"));
 assert.equal(uncertain.diff.changes.some((x:any)=>x.page==="P1"&&x.field==="presence"),false);
 assert.equal(uncertain.result.findings.some((x:any)=>x.page==="P1"&&x.severity==="block"),false);
 const second=run(c=>{fix(c);c.pages[2].components[0].device.addIntoPcb=false;},1);
 assert.ok(second.result.findings.some((x:any)=>x.page==="P2"&&x.severity==="block"));
});
test("unconfirmed V3 policy cannot turn metadata comparison into a verified final block",()=>{
 const {result}=run(c=>{c.pages[1].components[0].device.addIntoPcb=false;},2,{...rule,confirmed:false});
 assert.equal(result.findings.some((x:any)=>x.severity==="block"),false);
});

test("exact joint change can approve matched part/Value, never blanket approval for footprint",()=>{
 const original=structuredClone(base);
 original.pages[1].components[0].bom.supplierId="demo-part-old";
 const from={value:"4K7",supplierId:"demo-part-old",manufacturerId:"",deviceUuid:"dev-R1",deviceLibraryUuid:"local"};
 const to={...from,value:"5K6",supplierId:"demo-part-new",deviceUuid:"dev-R1-replacement"};
 const policy={...rule,schemaVersion:2,replacements:[{page:"P1",ref:"R1",from,to}]};
 const change=(c:typeof base)=>{
  const part=c.pages[1].components[0];
  part.value=to.value; part.bom.supplierId=to.supplierId; part.device.deviceUuid=to.deviceUuid;
 };
 const success=run(change,0,policy,original);
 assert.ok(success.result.findings.some((x:any)=>x.type==="replacement-target-met"));
 assert.ok(success.result.findings.some((x:any)=>x.type==="device-change-exact"));
 assert.ok(success.html.includes("精确联动换料"));
 assert.ok(success.diff.changes.some((x:any)=>x.field==="device.deviceUuid"));
 const bad=run(c=>{change(c);c.pages[1].components[0].device.footprint="local/F0603";},1,policy,original);
 assert.ok(bad.result.findings.some((x:any)=>x.field==="device.footprint"&&x.severity==="block"));
});
