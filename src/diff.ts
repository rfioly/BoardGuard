import { equivalentValue } from "./review.ts";

type Part = {ref:string,kind:string,value:string};
type Page = {id:string,components:Part[]};
type Snap = {source:"eda"|"fixture",sha256:string,expectedPages:string[],pages:Page[]};
type Change = {page:string,ref:string,field:"presence"|"kind"|"value",change:string,before?:string,after?:string};
type Gap = {page?:string,ref?:string,reason:string};
const grouped=(parts:Part[])=>{
 const m=new Map<string,Part[]>();
 for(const p of parts){const old=m.get(p.ref);if(old)old.push(p);else m.set(p.ref,[p]);}
 return m;
};
const duplicates=(xs:string[])=>new Set(xs).size !== xs.length;
const union=(a:string[],b:string[])=>[...new Set([...a,...b])].sort();
const sorted=(s:Snap)=> JSON.stringify([s.expectedPages.toSorted(),s.pages.map(p=>JSON.stringify(
  [p.id,p.components.map(c=>JSON.stringify([c.ref,c.kind,c.value])).sort()])).sort()]);

/** Independent semantic diff. Caller must validate snapshot structure. Policy isn't an input. */
export function diffSnapshots(a:Snap,b:Snap){
 const changes:Change[]=[];
 const gaps:Gap[]=[];
 const checkedPages:string[]=[];
 const expectedPages=union(a.expectedPages,b.expectedPages);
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
  if (!refsA.length && !refsB.length) {gaps.push({page,reason:"empty-page"});continue;}
  if (uncertain) gaps.push({page,reason:"uncertain-part-identities"});
  else checkedPages.push(page);
  for (const ref of union(refsA,refsB)){
   const aa=partsA.get(ref)??[],bb=partsB.get(ref)??[];
   if(aa.length>1||bb.length>1||/[?？]/u.test(ref)){gaps.push({page,ref,reason:"part-identity"});continue;}
   if (uncertain && (!aa.length || !bb.length)) {gaps.push({page,ref,reason:"unpaired-with-ambiguous-peers"});continue;}
   const [old]=aa,[next]=bb;
   if (!old || !next){
    changes.push({page,ref,field:"presence",change:old?"removed":"added",...(old?{before:old.kind}:{after:next.kind})}); continue;
   }
   if (old.kind!==next.kind) changes.push({page,ref,field:"kind",change:"modified",before:old.kind,after:next.kind});
   if (old.value!==next.value) {
    const equal=old.kind===next.kind ? equivalentValue(old.kind,old.value,next.value) : undefined;
    if(equal===undefined) gaps.push({page,ref,reason:"value-equivalence-unknown"});
    changes.push({page,ref,field:"value",change:equal===undefined?"raw-value-difference":equal?"equivalent":"modified",before:old.value,after:next.value});
   }
  }
 }
 return {schemaVersion:1,mode:"semantic-diff",source: a.source===b.source?a.source:"mixed",
  baseSha256:a.sha256,candidateSha256:b.sha256,coverage:{expectedPages,checkedPages,pins:"not-checked"},changes,gaps};
}
