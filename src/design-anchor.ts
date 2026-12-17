// Experimental authorization for the explicitly observed native schematic
// projection. A loose-reader digest or a supplied snapshot is never an
// authority input. Legacy file-tree-bound policies are not modified.
import { createHash } from "node:crypto";
import { collectEda } from "./eda.ts";
import { validateMaterialPolicy, type Policy } from "./material-policy.ts";
import { isBom, bomProjection } from "./bom.ts";
import { deviceProjection, isDeviceObservation, isPageObservation } from "./device-capture.ts";
import { isQuantityKind, normalizeQuantity } from "./quantities.ts";

export const designScope = "observed-schematic-v1" as const;
export const designScopeExcludes = Object.freeze([
  "nets-and-pins", "drc", "pcb-and-layout", "library-and-manufacturing-validity",
  "unobserved-schematic-properties",
] as const);
type Request = {project:string; executable:string};
type Live = Awaited<ReturnType<typeof collectEda>>;
type Rules = Omit<Extract<Policy,{schemaVersion:1}>,"baseSha256"|"confirmed"> |
  Omit<Extract<Policy,{schemaVersion:2}>,"baseSha256"|"confirmed">;
export type DesignPolicy = {
 schemaVersion:1;
 scope:typeof designScope;
 baselineDesignSha256:string;
 confirmed:boolean;
 requirements:Rules;
};
type Projection = {status:"observed"; designSha256:string; pages:number; parts:number} |
 {status:"review"; reason:string};
type Obj=Record<string,unknown>;
const rec=(x:unknown):x is Obj=>!!x&&typeof x==="object"&&!Array.isArray(x);
const exact=(x:unknown,keys:string[]):x is Obj=>rec(x)&&Object.keys(x).length===keys.length&&
 keys.every(k=>Object.hasOwn(x,k));
const text=(v:unknown,max=2048):v is string=>typeof v==="string"&&v.length<=max&&!/[\p{Cc}\p{Cf}]/u.test(v);
const identifier=(v:unknown):v is string=>text(v,255)&&v.length>0&&v===v.trim()&&!/[?？]/u.test(v);
const sha=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const unclear=(reason:string):Projection=>({status:"review",reason});
const ordered=(composite:unknown[])=>composite.map(x=>JSON.stringify(x)).sort();

/**
 * Diagnostic comparison seam, not authority. Only createDesignPolicy /
 * bindDesignPolicy may use its result for scope binding, and those functions
 * invoke official EDA capture themselves. Do not pass a user snapshot as live.
 */
export function deriveObservedSchematicAnchor(snapshot:unknown):Projection {
 if(!exact(snapshot,["schemaVersion","source","sha256","expectedPages","pages"])||
  snapshot.schemaVersion!==3||snapshot.source!=="eda"||!sha(snapshot.sha256)||
  !Array.isArray(snapshot.pages)||!Array.isArray(snapshot.expectedPages)||
  !snapshot.expectedPages.length||!snapshot.expectedPages.every(identifier))
  return unclear("缺少官方 EDA V3 器件级实采或完整页面清单");
 const expected=new Set(snapshot.expectedPages);
 if(expected.size!==snapshot.expectedPages.length||expected.size!==snapshot.pages.length)
  return unclear("页面清单不完整或有重复");
 const seen=new Set<string>(), identity=new Set<string>(), pageRows=[];
 let parts=0;
 for(const page of snapshot.pages){
  if(!exact(page,["id","title","schematicName","issues","components"])||!identifier(page.id)||
    !expected.has(page.id)||seen.has(page.id)||!isPageObservation(page)||page.issues.length!==0||
    !text(page.title,512)||!text(page.schematicName,512)||!Array.isArray(page.components))
    return unclear("图页覆盖或标识不足，无法生成授权绑定摘要");
  seen.add(page.id);
  const refs=new Set<string>(), partRows=[];
  for(const item of page.components){
   if(!exact(item,["ref","kind","value","bom","device"])||!identifier(item.ref)||refs.has(item.ref)||
     !identifier(item.kind)||!text(item.value)||!isBom(item.bom)||
     Object.values(item.bom).some(v=>v===null||(typeof v==="string"&&!text(v)))||
     !isDeviceObservation(item.device)||!identifier(item.device.uniqueId))
     return unclear("器件对应、值或物料字段不足，无法生成授权绑定摘要");
   const d=item.device;
   if([d.name,d.footprintName,d.footprint,d.deviceUuid,d.deviceLibraryUuid,d.uniqueId,d.subPartName]
    .some(v=>!text(v))||typeof d.addIntoPcb!=="boolean"||
    Object.values(d.ratings).some(v=>!text(v)))
    return unclear("器件制造字段或额定属性不完整");
   if(isQuantityKind(item.kind)&&(!d.valuePresent||normalizeQuantity(item.kind,item.value)===undefined))
    return unclear("已分类器件的标称值缺失或无法解释");
   const slot=JSON.stringify([d.uniqueId,d.subPartName]);
   if(identity.has(slot))return unclear("同一器件子槽位重复");
   identity.add(slot);
   refs.add(item.ref);
   parts++;
   // Present, explicit empty, and unobserved values are kept distinct.
   // Preserve raw literal values (ignore only row ordering and file metadata).
   partRows.push([item.ref,item.kind,item.value,bomProjection(item.bom),deviceProjection(d)]);
  }
  pageRows.push([page.id,page.title,page.schematicName,ordered(partRows)]);
 }
 if(parts===0)return unclear("未观测到器件");
 const domain=JSON.stringify(["BoardGuard native authorization anchor",designScope,snapshot.schemaVersion,
   [...expected].sort(),ordered(pageRows)]);
 return {status:"observed",designSha256:createHash("sha256").update(domain).digest("hex"),pages:seen.size,parts};
}

export function validateDesignPolicy(raw:unknown):asserts raw is DesignPolicy {
 if(!exact(raw,["schemaVersion","scope","baselineDesignSha256","confirmed","requirements"])||
  raw.schemaVersion!==1||raw.scope!==designScope||!sha(raw.baselineDesignSha256)||
  typeof raw.confirmed!=="boolean"||!rec(raw.requirements))
  throw Error("仅支持显式声明范围的器件级设计授权");
 const rules=raw.requirements;
 if(!exact(rules,rules.schemaVersion===2?["schemaVersion","required","allow","replacements"]:["schemaVersion","required","allow"]))
  throw Error("设计授权的规则字段不合法");
 validateMaterialPolicy({...rules,confirmed:raw.confirmed,baseSha256:"0".repeat(64)});
}

const capture=(r:Request)=>collectEda(r.project,r.executable,undefined,{deviceAware:true});
const info=(s:Live,p:Projection)=>({observedBaselineRawSha256:s.sha256,
 observedDesignSha256:p.status==="observed"?p.designSha256:null,
 excluded:[...designScopeExcludes],scope:designScope,fullProjectApproval:false as const});

export async function createDesignPolicy(request:Request){
 const snapshot=await capture(request), observed=deriveObservedSchematicAnchor(snapshot);
 const proof=info(snapshot,observed);
 if(observed.status==="review")return {...proof,status:"review" as const,reason:observed.reason};
 const policy:DesignPolicy={schemaVersion:1,scope:designScope,baselineDesignSha256:observed.designSha256,
  confirmed:false,requirements:{schemaVersion:1,required:[],allow:[]}};
 return {...proof,status:"needs-confirmation" as const,policy,observedPages:observed.pages,observedParts:observed.parts};
}

/** Bind only a freshly recaptured, complete and matching L2 baseline. */
export async function bindDesignPolicy(rawPolicy:unknown,request:Request){
 validateDesignPolicy(rawPolicy);
 // Copy the validated input before the asynchronous capture.
 const policy=structuredClone(rawPolicy);
 const snapshot=await capture(request), observed=deriveObservedSchematicAnchor(snapshot);
 const proof=info(snapshot,observed);
 if(observed.status==="review")return {...proof,status:"review" as const,reason:observed.reason};
 if(observed.designSha256!==policy.baselineDesignSha256)
   return {...proof,status:"review" as const,reason:"当前官方实采的设计内容与授权不符"};
 if(policy.confirmed!==true)
   return {...proof,status:"review" as const,reason:"器件级授权尚未经人工确认"};
 const runtimePolicy={...policy.requirements,confirmed:true,baseSha256:snapshot.sha256};
 validateMaterialPolicy(runtimePolicy);
 return {...proof,status:"ready" as const,observedPages:observed.pages,observedParts:observed.parts,
  snapshot,runtimePolicy};
}
