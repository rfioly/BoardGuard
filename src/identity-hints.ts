/** Offline display hints. Not an identity assertion, authorization map, or pin check. */
import {isDeviceObservation,isPageObservation} from "./device-capture.ts";

type JsonObject=Record<string,unknown>;
type Source="eda"|"fixture";
type Position={page:string;ref:string;pageTitle?:string};
type Observation=Position&{uniqueId:string;slot:string;library:string;device:string;schematic:string|null};
type Index={source:Source;digest:string;groups:Map<string,Observation[]>;invalid:Set<string>;usable:boolean};
type Side="base"|"candidate";
export type IdentityIssue={
 code:"incomplete-inventory"|"identity-not-observed"|"ambiguous-coordinate"|"ambiguous-id-or-slot"|
 "missing-device-reference"|"different-source"|"same-digest-different-observation"|"slot-set-changed"|"device-reference-changed";
 side?:Side; page?:string; ref?:string; uniqueId?:string;
};
export type IdentityHint={
 kind:"possible-ref-rename"|"possible-page-move"|"possible-ref-and-page-change";
 uniqueId:string; subPartName:string; before:Position; after:Position;
};
export type IdentityMultipart={
 uniqueId:string;
 slots:{subPartName:string;before:Position;after:Position}[];
};
export type IdentityHints={
 schemaVersion:1; status:"hints-only"|"not-checked"; source:Source|null;
 hints:IdentityHint[]; multipart:IdentityMultipart[]; issues:IdentityIssue[];
};

const obj=(x:unknown):x is JsonObject=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const clean=(x:unknown,max=255):x is string=>typeof x==="string"&&x.length>0&&x.length<=max&&
 x===x.trim()&&!/[\p{Cc}\p{Cf}]/u.test(x);
const id=(x:unknown):x is string=>clean(x)&&!/[?？]/u.test(x);
const same=(a:Observation,b:Observation)=>a.library===b.library&&a.device===b.device;
const position=(p:Observation):Position=>({page:p.page,ref:p.ref,...(p.pageTitle?{pageTitle:p.pageTitle}:{})});
const key=(...v:unknown[])=>JSON.stringify(v);

function index(input:unknown,side:Side,issues:IdentityIssue[]):Index|undefined {
 if(!obj(input)||input.schemaVersion!==3||(input.source!=="fixture"&&input.source!=="eda")||
    !clean(input.sha256,64)||!/^[0-9a-f]{64}$/.test(input.sha256))return;
 const result:Index={source:input.source,digest:input.sha256,groups:new Map(),invalid:new Set(),usable:true};
 const missing=(page?:string)=>{result.usable=false;issues.push({code:"incomplete-inventory",side,...(page?{page}:{})});};
 if(!Array.isArray(input.expectedPages)||!input.expectedPages.length||!input.expectedPages.every(id)||
    !Array.isArray(input.pages)){missing();return result;}
 const expected=new Set(input.expectedPages);
 if(expected.size!==input.expectedPages.length)missing();
 const seen=new Set<string>();
 const coordinates=new Map<string,Set<string>>();
 for(const page of input.pages) {
  if(!obj(page)||!id(page.id)||!expected.has(page.id)||seen.has(page.id)||
     !Array.isArray(page.components)||!isPageObservation(page)||page.issues.length>0){
   missing(obj(page)&&id(page.id)?page.id:undefined);continue;
  }
  seen.add(page.id);
  for(const part of page.components){
   const device=obj(part)?part.device:undefined;
   if(!obj(part)||!isDeviceObservation(device)||device.uniqueId===null||
      (device.uniqueId!==""&&!id(device.uniqueId))){
    result.usable=false;issues.push({code:"identity-not-observed",side,page:page.id,
     ...(obj(part)&&id(part.ref)?{ref:part.ref}:{})});continue;
   }
   if(!id(part.ref)){
    if(device.uniqueId!=="") result.invalid.add(device.uniqueId);
    issues.push({code:"identity-not-observed",side,page:page.id});continue;
   }
   const at=key(page.id,part.ref);
   if(!coordinates.has(at))coordinates.set(at,new Set());
   coordinates.get(at)!.add(device.uniqueId);
   if(device.uniqueId==="")continue; // explicit empty vs unavailable
   if(device.subPartName===null||(device.subPartName!==""&&!id(device.subPartName))){
    result.invalid.add(device.uniqueId);
    issues.push({code:"identity-not-observed",side,page:page.id,ref:part.ref,uniqueId:device.uniqueId});continue;
   }
   if(!id(device.deviceLibraryUuid)||!id(device.deviceUuid)){
    result.invalid.add(device.uniqueId);
    issues.push({code:"missing-device-reference",side,page:page.id,ref:part.ref,uniqueId:device.uniqueId});continue;
   }
   const uid=device.uniqueId;
   const row:Observation={uniqueId:uid,slot:device.subPartName,library:device.deviceLibraryUuid,
    device:device.deviceUuid,page:page.id,ref:part.ref,schematic:page.schematicName,
    ...(clean(page.title,512)?{pageTitle:page.title}:{})};
   if(!result.groups.has(uid))result.groups.set(uid,[]);
   result.groups.get(uid)!.push(row);
  }
 }
 for(const page of expected)if(!seen.has(page))missing(page);
 for(const [at,ids] of coordinates)if(ids.size>1){
  const [page,ref]=JSON.parse(at) as [string,string];
  issues.push({code:"ambiguous-coordinate",side,page,ref});
  for(const uid of ids)result.invalid.add(uid);
 }
 for(const [uid,rows] of result.groups){
  // Blank slot can describe a single assigned component, never a multipart group.
  const slots=new Set(rows.map(x=>x.slot));
  if(slots.size!==rows.length||(rows.length>1&&
     (slots.has("")||!clean(rows[0].schematic,512)||rows.some(x=>x.schematic!==rows[0].schematic||!same(x,rows[0]))))){
   result.invalid.add(uid);issues.push({code:"ambiguous-id-or-slot",side,uniqueId:uid});
  }
 }
 return result;
}

function projection(i:Index){
 return key([...i.invalid].sort(),[...i.groups.values()].flatMap(rows=>rows.map(r=>
  key(r.uniqueId,r.slot,r.page,r.ref,r.library,r.device,r.schematic))).sort());
}

/** Conservative one-to-one suggestions. Never rekey a policy, decide continuity, or modify a verdict. */
export function buildIdentityHints(base:unknown,candidate:unknown):IdentityHints {
 const out:IdentityHints={schemaVersion:1,status:"not-checked",source:null,hints:[],multipart:[],issues:[]};
 const a=index(base,"base",out.issues),b=index(candidate,"candidate",out.issues);
 if(!a||!b)return out;
 if(a.source!==b.source){out.issues.push({code:"different-source"});return out;}
 out.source=a.source;
 if(!a.usable||!b.usable)return out;
 if(a.source==="eda"&&a.digest===b.digest&&projection(a)!==projection(b)){
  out.issues.push({code:"same-digest-different-observation"});return out;
 }
 out.status="hints-only";
 for(const uid of [...a.groups.keys()].sort()){
  const before=a.groups.get(uid)!,after=b.groups.get(uid);
  if(!after||a.invalid.has(uid)||b.invalid.has(uid))continue;
  const to=new Map(after.map(x=>[x.slot,x]));
  if(before.length!==after.length||!before.every(x=>to.has(x.slot))){
   out.issues.push({code:"slot-set-changed",uniqueId:uid});continue;
  }
  if(!before.every(x=>same(x,to.get(x.slot)!))){
   out.issues.push({code:"device-reference-changed",uniqueId:uid});continue;
  }
  const slots:IdentityMultipart["slots"]=[];
  const bySlot=new Map(before.map(x=>[x.slot,x]));
  for(const slot of [...bySlot.keys()].sort()){
   const x=bySlot.get(slot)!,y=to.get(slot)!;
   const src=position(x),dst=position(y);
   const moved=x.page!==y.page, renamed=x.ref!==y.ref;
   slots.push({subPartName:slot,before:src,after:dst});
   if(moved||renamed)out.hints.push({kind:moved?(renamed?"possible-ref-and-page-change":"possible-page-move"):
    "possible-ref-rename",uniqueId:uid,subPartName:slot,before:src,after:dst});
  }
  if(slots.length>1)out.multipart.push({uniqueId:uid,slots});
 }
 return out;
}
