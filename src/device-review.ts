import { createHash } from "node:crypto";
import type { review } from "./review.ts";
import { isDeviceObservation, isPageObservation, ratingKeys, type DeviceObservation } from "./device-capture.ts";

const deviceKeys = ["name","addIntoPcb","footprint","footprintName","deviceUuid","deviceLibraryUuid","uniqueId","subPartName","valuePresent","ratings"] as const;
type Device = DeviceObservation;
type Part = {ref:string;kind:string;value:string;device?:Device;bom?:unknown};
type Page = {id:string;title?:string|null;schematicName?:string|null;issues?:string[];components:Part[]};
export type DeviceSnapshot = {schemaVersion:number;source:string;sha256:string;expectedPages:string[];pages:Page[]};
type Result = ReturnType<typeof review>;
type Finding = Result["findings"][number];
type MaterialEndpoint = {deviceUuid?:string;deviceLibraryUuid?:string;name?:string};
type PolicyScope = {replacements?:{page:string;ref:string;from:MaterialEndpoint;to:MaterialEndpoint}[]; confirmed?:boolean};
type Metadata = {
 mode:"not-checked"|"partial"|"checked"; pageLabels:Record<string,string>; findings:Finding[];
 baseCanonicalSha256:string; candidateCanonicalSha256:string; suppressPresencePages:string[];
 invalidSameSource:boolean;
};
type Row=Record<string,unknown>;
const record=(v:unknown):v is Row=>typeof v==="object"&&v!==null&&!Array.isArray(v);
export const isDevice=isDeviceObservation;
export const isPageMeta=isPageObservation;

const stable=(v:unknown):string=>{
 if(Array.isArray(v)) return "["+v.map(stable).join(",")+"]";
 if(record(v)) return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
 return JSON.stringify(v)??"null";
};
const sortable=(xs:unknown[])=>xs.map(stable).sort();
// Diagnostic only: do not use this to replace the file-tree authorization anchor.
export function canonical(s:DeviceSnapshot) {
 const pages=s.pages.map(p=>[p.id,[...p.issues??[]].sort(),sortable(p.components.map(c=>[
  c.ref,c.kind,c.value,c.bom,c.device?Object.fromEntries(deviceKeys.filter(k=>k!=="footprintName").map(k=>[k,c.device![k]])):null
 ]))]);
 return createHash("sha256").update(stable([s.schemaVersion,s.expectedPages.toSorted(),sortable(pages)])).digest("hex");
}

const fields=["addIntoPcb","footprint","deviceUuid","deviceLibraryUuid","name","uniqueId","subPartName"] as const;
export function inspectDevicePair(base:DeviceSnapshot,candidate:DeviceSnapshot,policy:PolicyScope={}):Metadata {
 const metadata:Metadata={mode:"not-checked",pageLabels:Object.create(null),findings:[],
  baseCanonicalSha256:"",candidateCanonicalSha256:"",suppressPresencePages:[],invalidSameSource:false};
 if(base.schemaVersion!==3&&candidate.schemaVersion!==3)return metadata;
 metadata.baseCanonicalSha256=canonical(base);
 metadata.candidateCanonicalSha256=canonical(candidate);
 metadata.mode="checked";
 const push=(f:Finding)=>{if(f.severity==="review")metadata.mode="partial";metadata.findings.push(f);};
 if(base.schemaVersion!==3||candidate.schemaVersion!==3){
  push({type:"device-snapshot-version", severity:"review",message:"仅一侧包含器件身份观测，请用同一采集模式重采。"});
  return metadata;
 }
 if(base.source==="eda"&&candidate.source==="eda"&&base.sha256===candidate.sha256&&
    metadata.baseCanonicalSha256!==metadata.candidateCanonicalSha256){
  metadata.invalidSameSource=true;
  push({type:"device-snapshot-conflict",severity:"review",message:"两侧工程文件摘要相同，但器件观测不一致，请重采。"});
 }
 const uniqueById=(rows:Page[])=>{
  const out=new Map<string,Page|null>();
  for(const row of rows)out.set(row.id,out.has(row.id)?null:row);
  return out;
 };
 const a=uniqueById(base.pages), b=uniqueById(candidate.pages);
 for(const page of new Set([...base.expectedPages,...candidate.expectedPages,...a.keys(),...b.keys()])){
  const old=a.get(page), next=b.get(page);
  const name=next?.title??old?.title;
  const group=next?.schematicName??old?.schematicName;
  if(name)metadata.pageLabels[page]=[group,name].filter(Boolean).join(" / ");
  const issues=[...new Set([...(old?.issues??[]),...(next?.issues??[])])];
  if(issues.length){
   metadata.suppressPresencePages.push(page);
   for(const issue of issues)push({type:"page-device-coverage",severity:"review",page,message:"图页含未核实内容："+issue});
  }
  if(!old||!next){
   push({type:"device-page-unavailable",severity:"review",page,message:"未能唯一对应图页，器件身份未核实。"});
   continue;
  }
  if(old.title!==next.title||old.schematicName!==next.schematicName)
    push({type:"page-label-changed",severity:"info",page,message:"图页显示名称发生变化；仍以原 UUID 定位。"});
  const groupParts=(parts:Part[])=>{
   const out=new Map<string,Part|null>();
   for(const part of parts)out.set(part.ref,out.has(part.ref)?null:part);
   return out;
  };
  const la=groupParts(old.components), lb=groupParts(next.components);
  const matchPolicies=new Map((policy.replacements??[]).filter(x=>x.page===page).map(x=>[x.ref,x]));
  for(const [ref,x] of la) {
   const y=lb.get(ref);
   if(!x||!y||/[?？]/u.test(ref))continue;
   const lhs=x.device,rhs=y.device;
   if(!lhs||!rhs){
    push({type:"device-observation-unavailable",severity:"review",page,ref,message:"器件身份观测缺失。"});continue;
   }
   if(lhs.valuePresent!==rhs.valuePresent)
    push({type:"value-observation-changed",severity:"review",page,ref,field:"value",message:"属性存在状态改变，不能将缺失与显式留空等同。"});
   for(const k of ratingKeys) {
    const first=Object.hasOwn(lhs.ratings,k), last=Object.hasOwn(rhs.ratings,k);
    const value=lhs.ratings[k], after=rhs.ratings[k], field="device.rating."+k;
    if((first&&value===null)||(last&&after===null)){
     push({type:"device-rating-unavailable",severity:"review",page,ref,field,message:"无法读取显式标注的电气属性："+k});
    }else if(first!==last||value!==after){
     push({type:"device-field-changed",severity:"block",page,ref,field,
      ...(first?{before:value as string}:{}),...(last?{after:after as string}:{}),
      message:"电气标注改变："+k+"；没有以改值授权推断该属性等价。"});
    }
   }
   for(const k of fields){
    const from=lhs[k], to=rhs[k], field="device."+k;
    if(from===null||to===null){
     push({type:"device-field-unavailable",severity:"review",page,ref,field,message:"未能观测器件属性："+k});
    }else if(from!==to){
     const r=matchPolicies.get(ref);
     const allowed=(k==="name"||k==="deviceUuid"||k==="deviceLibraryUuid")&&r&&
      Object.hasOwn(r.from,k)&&Object.hasOwn(r.to,k)&&r.from[k]===from&&r.to[k]===to;
     push({type:allowed?"device-change-exact":"device-field-changed",severity:allowed?"info":"block",
      page,ref,field,before:String(from),after:String(to),
      message:allowed?"器件身份变化符合明确联动授权。":"器件属性改变："+k+"；仅授权改值或物料号并不覆盖此项。"});
    }
   }
  }
 }
 return metadata;
}

export function applyDeviceReview(r:Result,m:Metadata,base:DeviceSnapshot,candidate:DeviceSnapshot,policy:PolicyScope) {
 if(m.mode==="not-checked")return r;
 const isV3=base.schemaVersion===3&&candidate.schemaVersion===3;
 const goodEmpty=new Set(isV3?base.pages.filter(a=>!a.components.length&&!a.issues?.length&&
  base.pages.filter(p=>p.id===a.id).length===1&&candidate.pages.filter(p=>p.id===a.id).length===1&&
  candidate.pages.some(b=>b.id===a.id&&!b.components.length&&!b.issues?.length)&&
  base.expectedPages.filter(p=>p===a.id).length===1&&candidate.expectedPages.filter(p=>p===a.id).length===1).map(p=>p.id):[]);
 const compared=new Set(r.coverage.comparedPages);
 const findings:Finding[]=r.findings.filter(f=>!(f.type==="empty-page"&&f.page&&goodEmpty.has(f.page)));
 for(const p of goodEmpty)compared.add(p);
 for(const p of m.suppressPresencePages)compared.delete(p);
 const trust=policy.confirmed===true&&!m.invalidSameSource&&r.authorizationPrerequisitesMet===true;
 const all=[...findings,...m.findings].map(f=>!trust&&f.severity==="block" || (f.page&&m.suppressPresencePages.includes(f.page)&&
  (f.type==="added"||f.type==="removed"||f.type==="absent-target"))?{...f,severity:"review" as const}:f);
 // A verified non-part page adds no BOM fields to a mixed engineering sheet set.
 // All-empty projects still have no BOM proof and may not pass.
 const coverage={...r.coverage,comparedPages:[...compared].sort()};
 const status=all.some(f=>f.severity==="block")?"block":all.some(f=>f.severity==="review")||
  coverage.bom==="partial"||coverage.comparedPages.length!==coverage.expectedPages.length?"review":"pass";
 return {...r,coverage,status,findings:all} as Result;
}
