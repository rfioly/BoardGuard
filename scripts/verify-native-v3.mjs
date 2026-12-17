// Own schematic fixture only. Generates new isolated projects, never edits repository examples.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, cpSync, existsSync, readFileSync, writeFileSync, unlinkSync, readdirSync, lstatSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = "boardguard-divider.eprj3";
const project = (dir, name) => join(dir, name, entry);
const oldId = "BG-NATIVE-FIXTURE-10K", newId = "BG-NATIVE-FIXTURE-47K";
const targetRef = "R2", oldValue = "10kΩ", newValue = "4.7kΩ";
const coverId = "6eed1682fffee763";
const modes = new Set(["prepare", "run"]);
const [mode, directory, executable, only, ...extra] = process.argv.slice(2);
const checks = new Set(["all","material","coverage","drc"]);
assert(modes.has(mode) && directory && !extra.length && (mode==="prepare" ? !executable :
  isAbsolute(executable??"") && checks.has(only??"all")),
  "Usage: node scripts/verify-native-v3.mjs prepare DIR | run DIR ABS_EDA_EXE [all|material|coverage|drc]");
const out = resolve(directory);
const read = p => readFileSync(p,"utf8");
const json = p => JSON.parse(read(p));
const save = (p,x) => writeFileSync(p, JSON.stringify(x,null,2)+"\n",{flag:"wx"});
const hash = x => createHash("sha256").update(x).digest("hex");
function manifest(p, relative="") {
  return Object.fromEntries(readdirSync(join(p,relative)).sort().flatMap(n=>{
    const name=join(relative,n), f=join(p,name), info=lstatSync(f);
    assert(!info.isSymbolicLink());
    return info.isDirectory()?Object.entries(manifest(p,name)):
      [[name.replaceAll("\\","/"),hash(readFileSync(f))]];
  }));
}
const decode = s => s.trimEnd().split(/\r?\n/).map(x=>{
  assert(x.endsWith("|"));
  const i=x.indexOf("||");
  assert(i>0);
  return [JSON.parse(x.slice(0,i)), JSON.parse(x.slice(i+2,-1))];
});
const encode = rows => rows.map(([meta,payload])=>JSON.stringify(meta)+"||"+JSON.stringify(payload)+"|").join("\n")+"\n";
const names=["bound","value-only","explicit-change","cover","missing"];
if(mode==="prepare"){
  mkdirSync(out);
  const fixture = join(root,"examples/eda-original/T0-baseline");
  const original=manifest(fixture);
  for(const name of names)cpSync(fixture,join(out,name),{recursive:true,errorOnExist:true,force:false});
  for(const [name,value,mpn] of [["bound",oldValue,oldId],["value-only",newValue,oldId],["explicit-change",newValue,newId]]){
    const f=join(out,name,"sch","Divider","P2.esch2");
    const rows=decode(read(f));
    const sch=rows.findIndex(([m,d])=>m.type==="DOCHEAD"&&d.docType==="SCH_PAGE");
    assert(sch>=0);
    const [designator]=rows.slice(sch).filter(([m,d])=>m.type==="ATTR"&&d.key==="Designator"&&d.value===targetRef);
    assert(designator);
    const target=designator[1].parentId;
    const attr=rows.slice(sch).filter(([m,d])=>m.type==="ATTR"&&d.parentId===target&&d.key==="Value");
    assert.equal(attr.length,1);
    assert.equal(attr[0][1].value,oldValue);
    attr[0][1].value=value;
    const nextTicket=Math.max(...rows.slice(sch).map(([m])=>m.ticket))+1;
    const nextZ=Math.max(...rows.slice(sch).map(([,d])=>typeof d.zIndex==="number"?d.zIndex:0))+1;
    for(const [index,key,v] of [[0,"Manufacturer","BoardGuard Fixture, Not for Procurement"],[1,"Manufacturer Part",mpn]]){
      assert(!rows.slice(sch).some(([m,d])=>m.type==="ATTR"&&d.parentId===target&&d.key===key));
      rows.push([{type:"ATTR",ticket:nextTicket+index,id:index===0?"a5a8f47001b91359":"db673ed077de1ac9"},
        {...attr[0][1],key,value:v,x:null,y:null,keyVisible:false,valueVisible:false,zIndex:nextZ+index}]);
    }
    writeFileSync(f,encode(rows));
  }
  for(const name of ["cover","missing"]){
    const dir=join(out,name,"sch","Divider"), f=project(out,name), p=json(f);
    const src=Object.values(p.profile.sheets).find(x=>x.title==="P1");
    assert(src&&!Object.hasOwn(p.profile.sheets,coverId));
    p.profile.sheets[coverId]={...src,uuid:coverId,title:"Cover",zIndex:3};
    writeFileSync(f,JSON.stringify(p,null,2)+"\n");
    const rows=decode(read(join(dir,"P1.esch2")));
    const page=rows.findIndex(([m,d])=>m.type==="DOCHEAD"&&d.docType==="SCH_PAGE");
    const header=rows.slice(page,page+3);
    assert.deepEqual(header.map(([m])=>m.type),["DOCHEAD","META","CANVAS"]);
    header[0][1].uuid=coverId; header[1][1].title="Cover"; header[1][1].zIndex=3;
    writeFileSync(join(dir,"Cover.esch2"),encode(header),{flag:"wx"});
    if(name==="missing") unlinkSync(join(dir,"P2.esch2"));
  }
  assert.deepEqual(manifest(fixture),original);
  save(join(out,"fixture-manifest.json"), {
    source:"repository self-authored fixture; generated variants; no Windows results",
    projects:Object.fromEntries(names.map(k=>[k,manifest(join(out,k))])),
  });
  console.log("Five isolated fixture variants ready. No EDA was run.");
} else {
  assert.equal(process.platform,"win32","Native gate must run on Windows with official EDA");
  const fixtures=json(join(out,"fixture-manifest.json"));
  const verifySources=()=>{for(const k of names)assert.deepEqual(manifest(join(out,k)),fixtures.projects[k]);};
  verifySources();
  const gate=only??"all";
  const output=join(out,"evidence-"+gate);
  mkdirSync(output);
  const cli=join(root,"src","cli.ts"), summary={source:"windows-native-capture-and-offline-replay",node:process.version,gate,
    limitations:"Self-authored controlled fixtures; fabricated MPNs make no procurement or physical device claim.",rows:[]};
  function step(id, accepted, ...args){
    const time=performance.now();
    const p=spawnSync(process.execPath,[cli,...args],{encoding:"utf8",windowsHide:true,timeout:360000,maxBuffer:2_000_000});
    if(p.error)throw p.error;
    const row={id,exit:p.status,elapsedMs:Math.round(performance.now()-time)};
    save(join(output,id+".cli.json"),{...row,stdout:p.stdout,stderr:p.stderr});
    summary.rows.push(row);
    assert(accepted.includes(p.status),id+" got "+p.status+"\n"+p.stderr);
    return p.status;
  }
  function capture(name, accepted=[0]){
    const target=join(output,"capture-"+name);
    const exit=step("capture-"+name,accepted,"capture","--project",project(out,name),"--lceda",executable,"--capture-profile","device","--out",target);
    if(exit!==0){assert(!existsSync(target),"capture rejection must not emit a snapshot");return null;}
    const path=join(target,"snapshot.json"), s=json(path);
    assert.equal(s.schemaVersion,3); assert.equal(s.source,"eda");
    assert.deepEqual(s.expectedPages,[...s.pages.map(p=>p.id)].sort());
    return {s,path};
  }
  function part(s, ref){
    const flat=s.pages.flatMap(p=>p.components.filter(c=>c.ref===ref).map(c=>({...c,page:p.id})));
    assert.equal(flat.length,1,"Expected one "+ref);
    return flat[0];
  }
  function replay(id,base,candidate,rule,code,finding){
    const policy=join(output,id+".policy.json"), dest=join(output,id);
    save(policy,rule);
    step(id,[code],"replay","--base",base.path,"--candidate",candidate.path,"--policy",policy,"--out",dest);
    const result=json(join(dest,"result.json"));
    assert.equal(result.inputs.policySha256,hash(readFileSync(policy)));
    if(finding)assert(result.findings.some(finding),id+" expected exact finding absent");
    return result;
  }
  function checkMaterial(){
    const b=capture("bound"), v=capture("value-only"), m=capture("explicit-change");
    const [x,y,z]=[b,v,m].map(c=>part(c.s,targetRef));
    assert.deepEqual([x.value,y.value,z.value],[oldValue,newValue,newValue]);
    assert.deepEqual([x.bom.manufacturerId,y.bom.manufacturerId,z.bom.manufacturerId],[oldId,oldId,newId]);
    assert(x.device&&y.device&&z.device);
    assert.equal(x.page,y.page); assert.equal(x.page,z.page);
    const core={baseSha256:b.s.sha256,confirmed:true,required:[],allow:[]};
    const endpoint=p=>({value:p.value,supplierId:p.bom.supplierId,manufacturerId:p.bom.manufacturerId});
    const exact={...core,schemaVersion:2,replacements:[{page:x.page,ref:targetRef,from:endpoint(x),to:endpoint(z)}]};
    const edit={...core,schemaVersion:1,required:[{page:x.page,ref:targetRef,field:"value",from:oldValue,to:newValue}]};
    const joint=replay("joint-material",b,m,exact,0,f=>f.ref===targetRef&&f.type==="replacement-target-met"&&f.severity==="info");
    const unchanged=replay("same-bound",b,v,edit,2,f=>f.ref===targetRef&&f.type==="value-changed-without-part-change"&&f.severity==="review");
    assert.equal(joint.status,"pass"); assert.equal(unchanged.status,"review");
  }
  function checkCoverage(){
    const b=capture("cover"), page=b.s.pages.find(p=>p.id===coverId);
    assert(page&&page.title==="Cover"&&page.components.length===0&&page.issues.length===0,"Unproven empty cover");
    const policy={schemaVersion:1,baseSha256:b.s.sha256,confirmed:true,required:[],allow:[]};
    const border=replay("cover-self",b,b,policy,0);
    assert(border.coverage.comparedPages.includes(coverId));
    const missing=capture("missing",[0,3]);
    if(!missing){summary.missingPage="capture-rejected";return;}
    const knownLost=b.s.pages.find(p=>p.components.some(c=>c.ref===targetRef)).id;
    const defect=missing.s.pages.find(p=>p.id===knownLost);
    assert(!defect||defect.issues.length>0,"Native capture treated missing physical sheet as readable");
    const policy2={...policy};
    const target=join(output,"missing-native.policy.json");
    save(target,policy2);
    const dest=join(output,"missing-native");
    const rc=step("missing-native",[1,2],"replay","--base",b.path,"--candidate",missing.path,"--policy",target,"--out",dest);
    const result=json(join(dest,"result.json"));
    assert.notEqual(result.status,"pass");
    assert(!result.findings.some(f=>f.page===knownLost&&f.type==="removed"&&f.severity==="block"),
      "Missing native page cannot establish removal");
    summary.missingPage=rc===1?"independent-block":"manual-review";
  }
  function checkDrc(){
    const res=join(output,"drc");
    step("drc",[0],"drc","--project",project(out,"bound"),"--lceda",executable,"--out",res);
    const drc=json(join(res,"drc.json"));
    assert.equal(drc.status,"run");
    assert(drc.issues.length>0,"DRC fixture must have real issues");
    const protectedPages=new Set(Object.keys(json(project(out,"bound")).profile.sheets));
    for(const i of drc.issues)for(const l of i.locations??[]){
      assert(!l.sheet||protectedPages.has(l.sheet),"DRC not attributable to this fixture sheet");
      assert(!l.designator||["R1","R2"].includes(l.designator),"DRC designator not attributable to this fixture");
    }
    summary.drcLocationCount=drc.issues.reduce((sum,i)=>sum+(i.locations?.length??0),0);
    summary.drcPositionEvidence=summary.drcLocationCount?"verified-attributable-location":"native-report-provided-no-attributable-location";
    const dest=join(output,"drc-self-diff"), report=join(res,"drc.json");
    step("drc-self-diff",[0],"drc-diff","--base",report,"--candidate",report,"--out",dest);
    assert.equal(json(join(dest,"drc-diff.json")).added.length,0);
  }
  const tasks={material:checkMaterial,coverage:checkCoverage,drc:checkDrc};
  const failed=[];
  for(const [key,check] of Object.entries(tasks)){
    if(gate!=="all"&&gate!==key)continue;
    try{check();}catch(e){failed.push({key,error:e.message});}
  }
  verifySources();
  save(join(output,"native-v3-gate.json"),{...summary,failed,sourceFixturesUnchanged:true});
  if(failed.length){console.error(JSON.stringify(failed,null,2));process.exitCode=1;}
  else console.log("Native test gate completed; inspect raw reports and DRC location status.");
}
