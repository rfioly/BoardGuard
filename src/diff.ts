import { equivalentValue } from "./review.ts";
import { inspectDevicePair, type DeviceSnapshot } from "./device-review.ts";

import { bomProjection, compareBom, type Bom, type BomPath, type BomCoverage } from "./bom.ts";
type Part = {ref:string,kind:string,value:string,bom?:Bom};
type Page = {id:string,components:Part[]};
type Snap = DeviceSnapshot & {schemaVersion:1|2|3,source:"eda"|"fixture",pages:(Page & DeviceSnapshot["pages"][number])[]};
type Change = {page:string,ref:string,field:"presence"|"kind"|"value"|BomPath|`device.${string}`,change:string,before?:string,after?:string};
type Gap = {page?:string,ref?:string,field?:BomPath|`device.${string}`,reason:string};
const grouped=(parts:Part[])=>{
 const m=new Map<string,Part[]>();
 for(const p of parts){const old=m.get(p.ref);if(old)old.push(p);else m.set(p.ref,[p]);}
 return m;
};
const duplicates=(xs:string[])=>new Set(xs).size !== xs.length;
const union=(a:string[],b:string[])=>[...new Set([...a,...b])].sort();
const sorted=(s:Snap)=> JSON.stringify([s.expectedPages.toSorted(),s.pages.map(p=>JSON.stringify(
  [p.id,p.components.map(c=>JSON.stringify([c.ref,c.kind,c.value,bomProjection(c.bom)])).sort()])).sort()]);

/** Independent semantic diff. Caller must validate snapshot structure. Policy isn't an input. */
export function diffSnapshots(a:Snap,b:Snap){
 const changes:Change[]=[];
 const gaps:Gap[]=[];
 const checkedPages:string[]=[];
 const expectedPages=union(a.expectedPages,b.expectedPages);
 const checkBom = a.schemaVersion>=2 || b.schemaVersion>=2;
 const device = (a.schemaVersion===3||b.schemaVersion===3)?inspectDevicePair(a,b):undefined;
 const deviceGaps:Gap[]=[];
 let comparedBom=0;
 if ((a.schemaVersion===1)!==(b.schemaVersion===1)) gaps.push({reason:"bom-snapshot-version"});
 if (a.source!==b.source) gaps.push({reason:"mixed-source"});
 if (a.source==="eda" && b.source==="eda" && a.sha256===b.sha256 && sorted(a)!==sorted(b)) gaps.push({reason:"same-digest-different-read"});
 if (!expectedPages.length) gaps.push({reason:"no-page-manifest"});
 for(const page of union(expectedPages,union(a.pages.map(p=>p.id),b.pages.map(p=>p.id)))){
  const al=a.pages.filter(p=>p.id===page),bl=b.pages.filter(p=>p.id===page);
  if (a.expectedPages.filter(p=>p===page).length!==1 || b.expectedPages.filter(p=>p===page).length!==1 ||
    al.length!==1 || bl.length!==1) {gaps.push({page,reason:"missing-or-ambiguous-page"});continue;}
  const [x]=al,[y]=bl;
  const refsA=x.components.map(p=>p.ref),refsB=y.components.map(p=>p.ref);
  const partsA=grouped(x.components),partsB=grouped(y.components);
  const uncertain=duplicates(refsA)||duplicates(refsB)||[...refsA,...refsB].some(r=>/[?？]/u.test(r));
  if (!refsA.length && !refsB.length) {
   if(a.schemaVersion===3&&b.schemaVersion===3&&x.issues?.length===0&&y.issues?.length===0){checkedPages.push(page);continue;}
   gaps.push({page,reason:"empty-page"});continue;
  }
  if (uncertain) gaps.push({page,reason:"uncertain-part-identities"});
  else checkedPages.push(page);
  for (const ref of union(refsA,refsB)){
   const aa=partsA.get(ref)??[],bb=partsB.get(ref)??[];
   if(aa.length>1||bb.length>1||/[?？]/u.test(ref)){gaps.push({page,ref,reason:"part-identity"});continue;}
   if (uncertain && (!aa.length || !bb.length)) {gaps.push({page,ref,reason:"unpaired-with-ambiguous-peers"});continue;}
   const [old]=aa,[next]=bb;
   if (!old || !next){
    if(device?.suppressPresencePages.includes(page)){gaps.push({page,ref,reason:"unpaired-with-incomplete-page"});continue;}
    changes.push({page,ref,field:"presence",change:old?"removed":"added",...(old?{before:old.kind}:{after:next.kind})}); continue;
   }
   if (checkBom) {
    const result=compareBom(old.bom,next.bom);
    comparedBom++;
    for (const {field} of result.gaps) gaps.push({page,ref,field,reason:"bom-unavailable"});
    for (const {field,before,after} of result.changes) changes.push({page,ref,field,before,after,change:"modified"});
   }
   if (old.kind!==next.kind) changes.push({page,ref,field:"kind",change:"modified",before:old.kind,after:next.kind});
   if (old.value!==next.value) {
    const equal=old.kind===next.kind ? equivalentValue(old.kind,old.value,next.value) : undefined;
    if(equal===undefined) gaps.push({page,ref,reason:"value-equivalence-unknown"});
    changes.push({page,ref,field:"value",change:equal===undefined?"raw-value-difference":equal?"equivalent":"modified",before:old.value,after:next.value});
   }
  }
 }
 if(device) for(const f of device.findings){
  const {page,ref}=f;
  const field=f.field?.startsWith("device.")?f.field as `device.${string}`:undefined;
  if(f.type==="device-field-changed"&&page&&ref&&field)
   changes.push({page,ref,field,change:"modified",before:f.before,after:f.after});
  else if(f.severity==="review") deviceGaps.push({page,ref,field,reason:f.type});
 }
 const bom:BomCoverage = !checkBom ? "not-checked" :
  !comparedBom || changes.some(c=>c.field==="presence") ||
  gaps.some(g=>g.reason!=="value-equivalence-unknown") ? "partial" : "checked";
 return {schemaVersion:1,mode:"semantic-diff",source: a.source===b.source?a.source:"mixed",
  baseSha256:a.sha256,candidateSha256:b.sha256,coverage:{expectedPages,checkedPages,pins:"not-checked",bom,...(device?{device:device.mode}:{})},changes,gaps:[...gaps,...deviceGaps]};
}
