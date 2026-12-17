// Compare independent observations, never create an EDA snapshot, policy or final acceptance.
import { ratingKeys } from "./device-capture.ts";

type Obj=Record<string,unknown>;
type Scalar=string|boolean;
type State="agree"|"mismatch"|"unobserved"|"out-of-scope";
type Check={field:string,state:State,reason?:string,page?:string,ref?:string,l1?:Scalar,l2?:Scalar};
const sources=new Set(["loose-file-preview","epro2-preview","epro2-file-preview"]);
const row=(v:unknown):v is Obj=>!!v&&typeof v==="object"&&!Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==="string"&&v.length<=2048;
const key=(v:unknown):v is string=>text(v)&&v.length>0&&v.length<=256&&v===v.trim()&&!/[\p{Cc}\p{Cf}]/u.test(v);
const hash=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const bool=(v:unknown):boolean|undefined=>v==="yes"?true:v==="no"?false:undefined;
const MAX_PARTS=4096, MAX_PAGES=256, MAX_ISSUES=32768;
type Overview="scoped-agreement"|"disagreement"|"insufficient-evidence";
type Point={page?:string;ref?:string};
type SideMap={records:Map<string,Obj>;dupes:Set<string>;invalid:boolean};

function byKey(list:unknown[],field:string,kind:"id"|"ref"):SideMap {
 const records=new Map<string,Obj>(), dupes=new Set<string>();
 let invalid=false;
 for(const item of list){
  if(!row(item)||!key(item[field])||(kind==="ref"&&/[?？]/u.test(item[field]))){invalid=true;continue;}
  const id=item[field];
  if(records.has(id))dupes.add(id);
  else records.set(id,item);
 }
 return {records,dupes,invalid};
}

function fieldOf(v:Obj|undefined,n:string){
 const value=v&&Object.hasOwn(v,n)?v[n]:undefined;
 return text(value)?value:undefined;
}

function semanticFields(l1:Obj,l2:Obj,push:(field:string,a:Scalar|undefined,b:Scalar|undefined)=>void) {
 const p=row(l1.properties)?l1.properties:undefined;
 const b=row(l2.bom)?l2.bom:undefined;
 const d=row(l2.device)?l2.device:undefined;
 const ratings=d&&row(d.ratings)?d.ratings:undefined;
 const val=fieldOf(p,"Value");
 const embedded=row(l1.deviceDefaultValue)?l1.deviceDefaultValue:undefined;
 const fallback=typeof embedded?.deviceUuid==="string"&&embedded.deviceUuid===fieldOf(d,"deviceUuid")?
   fieldOf(embedded,"value"):undefined;
 // A blank capture from an absent V3 field is not a confirmed blank Value.
 const seenValue=d?.valuePresent===false?undefined:fieldOf(l2,"value");
 const literal=val?.trimStart().startsWith("=")?undefined:val;
 push("value",literal,seenValue);
 if(embedded)push("value.device-default",fallback,seenValue);
 const name=fieldOf(p,"Name");
 push("name",name?.trimStart().startsWith("=")?undefined:name,fieldOf(d,"name"));
 push("uniqueId",fieldOf(p,"Unique ID"),fieldOf(d,"uniqueId"));
 push("partSlot",fieldOf(l1,"partSlot"),fieldOf(d,"subPartName"));
 push("addIntoBom",bool(p?.["Add into BOM"]),typeof b?.addIntoBom==="boolean"?b.addIntoBom:undefined);
 push("addIntoPcb",bool(p?.["Convert to PCB"]),typeof d?.addIntoPcb==="boolean"?d.addIntoPcb:undefined);
 push("manufacturer",fieldOf(p,"Manufacturer"),fieldOf(b,"manufacturer"));
 const mpn=fieldOf(p,"Manufacturer Part");
 const alternateMpn=fieldOf(p,"Manufacturer Part Number");
 push("manufacturerId",alternateMpn!==undefined&&mpn!==alternateMpn?undefined:mpn,fieldOf(b,"manufacturerId"));
 push("supplier",fieldOf(p,"Supplier"),fieldOf(b,"supplier"));
 // Avoid presuming that display fields or vendor aliases represent the same supplier identifier.
 for(const name of ratingKeys)push("rating."+name,fieldOf(p,name),fieldOf(ratings,name));
}

function possibleValueCount(p:Obj,keyName:string) {
 if (!Array.isArray(p.pages)||p.pages.length===0||p.pages.length>MAX_PAGES)return false;
 let total=0;
 for(const x of p.pages){
  if(!row(x)||!Array.isArray(x[keyName]))return false;
  total+=x[keyName].length;
  if(total>MAX_PARTS)return false;
 }
 return true;
}

export function compareL1ToL2(preview:unknown,snapshot:unknown) {
 const checks:Check[]=[];
 const counts:Record<State,number>={"agree":0,"mismatch":0,"unobserved":0,"out-of-scope":0};
 const keyFields=new Set(["page.inventory","part.inventory","value"]);
 let blockingGap=false, exposedValues=0;
 function add(c:Check) {
  counts[c.state]++;
  if(c.state==="unobserved"&&keyFields.has(c.field))blockingGap=true;
  if(c.field==="value"&&c.state==="agree")exposedValues++;
  checks.push(c);
 }
 function pair(point:Point,field:string,l1:Scalar|undefined,l2:Scalar|undefined) {
  const present={...(l1===undefined?{}:{l1}),...(l2===undefined?{}:{l2})};
  if(l1===undefined||l2===undefined){
   add({...point,field,state:"unobserved",reason:l1===undefined?(l2===undefined?"both-not-observed":"l1-not-observed"):"l2-not-observed",...present});
  } else add({...point,field,state:l1===l2?"agree":"mismatch",...present});
 }
 const L1=row(preview)?preview:undefined, L2=row(snapshot)?snapshot:undefined;
 const valid=L1&&L2&&L1.status==="needs-eda-verify"&&L1.schemaVersion===1&&typeof L1.source==="string"&&sources.has(L1.source)&&
  Array.isArray(L1.issues)&&L1.issues.length<=MAX_ISSUES&&possibleValueCount(L1,"parts")&&
  typeof L2.schemaVersion==="number"&&[1,2,3].includes(L2.schemaVersion)&&L2.source==="eda"&&hash(L2.sha256)&&
  Array.isArray(L2.expectedPages)&&L2.expectedPages.length>0&&L2.expectedPages.length<=MAX_PAGES&&
  L2.expectedPages.every(key)&&new Set(L2.expectedPages).size===L2.expectedPages.length&&possibleValueCount(L2,"components");
 if(!valid) {
  add({field:"page.inventory",state:"unobserved",reason:"invalid-or-out-of-bounds-source-projection"});
 } else {
  const left=byKey(L1.pages as unknown[],"id","id");
  const right=byKey(L2.pages as unknown[],"id","id");
  const expected=new Set(L2.expectedPages as string[]);
  const knownIssues=(L1.issues as unknown[]).filter(row);
  const literalOnly=new Set(["derived-value-needs-eda","multipart-or-duplicate-ref-needs-eda","unverifiable-instance-attribute"]);
  const incompleteL1Page=new Set(knownIssues.filter(x=>x.code==="non-unique-reference"||x.code==="unassigned-or-ambiguous-reference").map(x=>x.page));
  const inlineUnknown=new Set(knownIssues.filter(x=>x.code==="nonempty-inline-properties-not-resolved").map(x=>x.page));
  if(left.invalid||right.invalid)add({field:"page.inventory",state:"unobserved",reason:"invalid-page-id"});
  const pages=[...new Set([...left.records.keys(),...right.records.keys(),...expected])].sort();
  for(const page of pages) {
   const a=left.records.get(page), b=right.records.get(page);
   const pageIssues=knownIssues.filter(x=>x.page===page);
   const onlyLiteral=a?.readStatus==="incomplete"&&L1.source==="epro2-preview"&&pageIssues.length>0&&
      pageIssues.every(x=>typeof x.code==="string"&&literalOnly.has(x.code));
   const nativeIssues=Array.isArray(b?.issues)?b.issues:undefined;
   const nativePartial=L2.schemaVersion===3&&!!nativeIssues?.length&&
     nativeIssues.every(x=>x==="unsupported-project-item:Simulation Schematic");
   if(!a||!b||!expected.has(page)||left.dupes.has(page)||right.dupes.has(page)||
      (a.readStatus!=="observed"&&!onlyLiteral)||(L2.schemaVersion===3&&(!nativeIssues||
        (nativeIssues.length!==0&&!nativePartial)))){
    add({page,field:"page.inventory",state:"unobserved",reason:"missing-ambiguous-or-incomplete-page"});
    continue;
   }
   if(onlyLiteral||nativePartial)add({page,field:"page.inventory",state:"unobserved",reason:"only-unambiguous-literal-fields-can-be-compared"});
   else add({page,field:"page.inventory",state:"agree"});
   pair({page},"page.title",fieldOf(a,"title"),fieldOf(b,"title"));
   pair({page},"page.schematicName",fieldOf(a,"schematicTitle"),fieldOf(b,"schematicName"));
   const ap=byKey(a.parts as unknown[],"ref","ref"), bp=byKey(b.components as unknown[],"ref","ref");
   // Literal comparison remains meaningful as an observation, but cannot close
   // completeness when the inline namespace might shadow explicit attributes.
   if(inlineUnknown.has(page))add({page,field:"part.inventory",state:"unobserved",reason:"unresolved-inline-attributes"});
   if(ap.invalid||bp.invalid||incompleteL1Page.has(page))add({page,field:"part.inventory",state:"unobserved",reason:"incomplete-component-inventory"});
   const refs=[...new Set([...ap.records.keys(),...bp.records.keys()])].sort();
   for(const ref of refs){
    const x=ap.records.get(ref), y=bp.records.get(ref), point={page,ref};
    if(!x||!y||ap.dupes.has(ref)||bp.dupes.has(ref)||incompleteL1Page.has(page)){
     add({...point,field:"part.inventory",state:"unobserved",reason:"missing-or-ambiguous-component-pair"});
     continue;
    }
    add({...point,field:"part.inventory",state:"agree"});
    semanticFields(x,y,(field,l,r)=>pair(point,field,l,r));
   }
  }
 }
 for(const field of ["device-and-footprint-identity","supplier-id-aliases","inherited-and-dynamic-properties","connectivity","drc","pcb","process-signoff"])
  add({field,state:"out-of-scope",reason:"not-compared-by-this-check"});
 const status:Overview=counts.mismatch?"disagreement":blockingGap||!exposedValues?"insufficient-evidence":"scoped-agreement";
 return {
  schemaVersion:1 as const, mode:"l1-l2-golden" as const, authority:"diagnostic-only" as const,status,
  valueScope:{checksAgreed:exposedValues,complete:!blockingGap&&exposedValues>0},
  inputs:{l1DesignContentSha256:hash(L1?.designContentSha256)?L1.designContentSha256:null,
   l2ProjectSha256:hash(L2?.sha256)?L2.sha256:null,sameProjectProven:false as const},
  counts,checks,
 };
}
