import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseStrictJson } from "./strict-json.ts";
import { collectEda, identifyEdaProject } from "./eda.ts";
import { validateMaterialPolicy, type Policy } from "./material-policy.ts";

type Snapshot=Awaited<ReturnType<typeof collectEda>>;
type Verdict="pass"|"review"|"block";
type Rendered={status:Verdict; html:string; result:unknown; diff:unknown};
type Renderer=(base:Snapshot,candidate:Snapshot,policy:Policy,policySha256:string)=>Rendered;
const assert=(condition:unknown,message:string)=>{if(!condition)throw Error(message);};
const safeId=(s:unknown):s is string=>typeof s==="string"&&/^[a-z][a-z0-9-]{0,31}$/.test(s)&&
 !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(s);
const pathText=(s:unknown):s is string=>typeof s==="string"&&s.trim()===s&&s.length>0&&s.length<=1024&&!/[\p{Cc}\p{Cf}]/u.test(s);
const record=(r:unknown):r is Record<string,unknown>=>!!r&&typeof r==="object"&&!Array.isArray(r);
const keyset=(r:Record<string,unknown>,keys:string[])=>Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k));
const digest=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
const inside=(parent:string,child:string)=>{
 const tail=relative(parent,child);
 return tail===""||(!isAbsolute(tail)&&tail!==".."&&!tail.startsWith(".."+sep));
};
async function bounded(file:string,max:number) {
 const info=await lstat(file);
 assert(info.isFile()&&info.size<=max,"批量输入不是普通文件或超出大小限制");
 const bytes=await readFile(file);
 assert(bytes.length<=max,"批量输入超出大小限制");
 return bytes;
}
async function absent(file:string){
 try{await lstat(file);}catch(e){if((e as NodeJS.ErrnoException).code==="ENOENT")return;throw e;}
 throw Error("批量输出目录已存在，不覆盖");
}

export async function reviewBatch(args:{base:string;manifest:string;exe:string;out:string;deviceAware:boolean},
 render:Renderer, deps:{identify:typeof identifyEdaProject;capture:typeof collectEda}={identify:identifyEdaProject,capture:collectEda}){
 const spec=await realpath(args.manifest);
 const manifestBytes=await bounded(spec,96_000);
 const manifest=parseStrictJson(manifestBytes);
 if(!record(manifest)||!keyset(manifest,["schemaVersion","candidates"])||manifest.schemaVersion!==1||
    !Array.isArray(manifest.candidates)||manifest.candidates.length<2||manifest.candidates.length>12)
  throw Error("批量清单须为版本 1、含 2 至 12 项候选");
 const ids=new Set<string>();
 const entries=[];
 for(const x of manifest.candidates){
  if(!record(x)||!keyset(x,["id","project","policy"])||!safeId(x.id)||!pathText(x.project)||!pathText(x.policy)||ids.has(x.id))
   throw Error("候选 ID、工程路径或授权路径不合法，或 ID 重复");
  ids.add(x.id);
  const project=resolve(dirname(spec),x.project);
  const policyInput=resolve(dirname(spec),x.policy);
  const policyPath=await realpath(policyInput);
  const policyBytes=await bounded(policyPath,1_000_000);
  const policy=parseStrictJson(policyBytes);
  validateMaterialPolicy(policy);
  entries.push({id:x.id,project,policyInput,policyPath,policy,policySha256:digest(policyBytes)});
 }
 const parent=await realpath(dirname(resolve(args.out)));
 const output=join(parent,basename(resolve(args.out)));
 await absent(output);
 const inputPaths=[args.base,...entries.map(r=>r.project)];
 const initial=[];
 for(const path of inputPaths)initial.push(await deps.identify(path));
 for(const [i,location] of initial.entries()){
  assert(!inside(location.root,output)&&!inside(output,location.root),"批量输出目录不得与工程目录重叠");
  for(const other of initial.slice(0,i))
   assert(!inside(location.root,other.root)&&!inside(other.root,location.root),"基线和各候选须位于不同且互不嵌套的工程目录");
 }
 const fresh=async (i:number)=>{
  const location=initial[i];
  const snapshot=await deps.capture(location.source,args.exe,undefined,{deviceAware:args.deviceAware});
  assert(snapshot.source==="eda"&&snapshot.sha256===location.sha256&&snapshot.schemaVersion===(args.deviceAware?3:2),
    "采集和初始完整工程摘要不符，本批作废");
  return snapshot;
 };
 const tick=performance.now();
 const baseCapture=await fresh(0);
 const rows=[];
 const artifacts:Rendered[]=[];
 for(const [i,entry] of entries.entries()){
  const candidate=await fresh(i+1);
  const result=render(baseCapture,candidate,entry.policy,entry.policySha256);
  artifacts.push(result);
  rows.push({id:entry.id,status:result.status,baseSha256:baseCapture.sha256,candidateSha256:candidate.sha256,
    policySha256:entry.policySha256,report:entry.id+"/report.html"});
 }
 const recheck=async()=>{
  for(const [i,path] of inputPaths.entries()){
   const now=await deps.identify(path);
   assert(now.source===initial[i].source&&now.root===initial[i].root&&now.sha256===initial[i].sha256,
    "批量运行期间工程发生变化，本批作废");
  }
  assert(await realpath(args.manifest)===spec&&digest(await bounded(spec,96_000))===digest(manifestBytes),"批量清单发生变化，本批作废");
  for(const entry of entries)
   assert(await realpath(entry.policyInput)===entry.policyPath&&digest(await bounded(entry.policyPath,1_000_000))===entry.policySha256,"批量运行期间授权文件变化，本批作废");
 };
 const stage=await mkdtemp(join(parent,".boardguard-batch-"));
 let owned=false, complete=false;
 const writeJson=(file:string,value:unknown)=>writeFile(file,JSON.stringify(value,null,2)+"\n",{flag:"wx"});
 try{
  for(const [i,entry] of entries.entries()){
   const folder=join(stage,entry.id), {html,result,diff}=artifacts[i];
   await mkdir(folder);
   await writeFile(join(folder,"report.html"),html,{flag:"wx"});
   await writeJson(join(folder,"result.json"),result);
   await writeJson(join(folder,"diff.json"),diff);
  }
  await recheck();
  await mkdir(output);
  owned=true;
  for(const entry of entries)await rename(join(stage,entry.id),join(output,entry.id));
  const status=rows.some(x=>x.status==="block")?"block":rows.some(x=>x.status==="review")?"review":"pass";
  const summary={schemaVersion:1,mode:"live-baseline-reuse",status,profile:args.deviceAware?"device":"legacy",
    manifestSha256:digest(manifestBytes),nativeCaptures:1+rows.length,baselineCaptures:1,
    elapsedMs:Math.round(performance.now()-tick),rows};
  await writeJson(join(output,"batch.json"),summary);
  complete=true;
  return summary;
 }finally{
  await rm(stage,{recursive:true,force:true});
  if(owned&&!complete)await rm(output,{recursive:true,force:true});
 }
}
