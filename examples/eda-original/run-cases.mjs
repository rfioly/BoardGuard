#!/usr/bin/env node
// Self-authored fixture suite. Real Windows acquisition followed by offline replay.
import {spawnSync} from "node:child_process";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {dirname,isAbsolute,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const own = dirname(fileURLToPath(import.meta.url));
const cli = join(own,"../../src/cli.ts");
const [exe,dest]=process.argv.slice(2);
if(!exe||!isAbsolute(exe)||!dest) throw Error("Usage: node examples/eda-original/run-cases.mjs <absolute-lceda-pro-exe> <new-output-directory>");
const out = resolve(dest);
mkdirSync(out);
const project = k=>join(own,k,"boardguard-divider.eprj3");
const json = p=>JSON.parse(readFileSync(p,"utf8"));
const write=(path,x)=>writeFileSync(path,JSON.stringify(x,null,2)+"\n",{flag:"wx"});
function step(expected,args){
 const t=performance.now();
 const r=spawnSync(process.execPath,[cli,...args],{encoding:"utf8",windowsHide:true,timeout:360000,maxBuffer:2_000_000});
 if(r.status!==expected) throw Error(args[0]+" => expected "+expected+", got "+r.status+"\n"+(r.stderr||r.stdout||r.error||""));
 return Math.round(performance.now()-t);
}
const dirs=["T0-baseline","T1-both","T2-unchanged","T3-only-r-one","T4-missing-page"];
const captures=Object.fromEntries(dirs.map(k=>{
 const path=join(out,k);
 const elapsedMs=step(0,["capture","--project",project(k),"--lceda",exe,"--out",path]);
 const snapshot=join(path,"snapshot.json");
 if(json(snapshot).source!=="eda") throw Error("Expected real EDA snapshot");
 return [k,{snapshot,elapsedMs}];
}));
const basePath=captures[dirs[0]].snapshot;
const base=json(basePath);
const locate=(ref,to)=>{
 const found=base.pages.flatMap(p=>p.components.filter(c=>c.ref===ref).map(c=>({page:p.id,ref,field:"value",from:c.value,to})));
 if(found.length!==1) throw Error("Non-unique baseline device "+ref);
 return found[0];
};
const r1=locate("R1","2kΩ"),r2=locate("R2","4.7kΩ");
const policy=(required)=>({schemaVersion:1,baseSha256:base.sha256,confirmed:true,required,allow:required.map(({page,ref,field})=>({page,ref,field}))});
write(join(out,"P.json"),policy([r1]));write(join(out,"Q.json"),policy([r1,r2]));
const matrix=[["T1-P",dirs[1],"P",1],["T1-Q",dirs[1],"Q",0],["T2-P",dirs[2],"P",1],["T3-P",dirs[3],"P",0],["T4-P",dirs[4],"P",2]];
const rows=matrix.map(([id,key,p,expected])=>{
 const target=join(out,id);
 const elapsedMs=step(expected,["replay","--base",basePath,"--candidate",captures[key].snapshot,"--policy",join(out,p+".json"),"--out",target]);
 const res=json(join(target,"result.json"));
 return {id,expectedExit:expected,result:res.status,baseSha256:res.inputs.baseSha256,candidateSha256:res.inputs.candidateSha256,elapsedMs};
});
if(rows[0].candidateSha256!==rows[1].candidateSha256) throw Error("T1 used different candidate digests");
const pa=json(join(out,"T1-P","diff.json")),qa=json(join(out,"T1-Q","diff.json"));
if(JSON.stringify(pa)!==JSON.stringify(qa))throw Error("Independent semantic diffs changed with policy");
write(join(out,"fixture-run.json"),{source:"eda-capture-and-offline-replay",captures:Object.fromEntries(Object.entries(captures).map(([k,v])=>[k,{elapsedMs:v.elapsedMs,sha256:json(v.snapshot).sha256}])),rows});
console.log(JSON.stringify(rows,null,2));
