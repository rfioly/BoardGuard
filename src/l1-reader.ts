// Fixture-derived, read-only L1 diagnostics. Never use its output as signed
// authorization or source:"eda" snapshots. Only L2 supplies EDA observations.
import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { lstat, opendir, open, realpath } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { decodeUtf8, parseStrictJson } from "./strict-json.ts";

const LIMIT = {manifest: 2_000_000, page: 4_000_000, project: 20_000_000, pages: 128,
  folderEntries: 8192, line: 100_000, records: 20000};
const version = "4.1.128";
type ObjectRow = Record<string, unknown>;
type Issue = {code:string;page?:string;ref?:string};
type Part = {primitiveId:string;partSlot:string|null;ref:string;properties:Record<string,string>};
type Page = {id:string;title:string;schematicTitle:string;readStatus:"observed"|"incomplete";parts:Part[]};
type Preview = {schemaVersion:1;status:"needs-eda-verify";source:"loose-file-preview";
  designContentSha256:string|null;pages:Page[];issues:Issue[]};
type Change = {page:string;ref:string;field:string;before:string|null;after:string|null};

const HEADER_COMMON = new Set(["docType","uuid","client","updateTime","version","editVersion","user"]);
// Recognized container record tags, not simulated electrical behavior.
const types:Record<string,ReadonlySet<string>> = {
  SCH_PAGE:new Set(["META","CANVAS","COMPONENT","ATTR","WIRE","JUNCTION","NET_LABEL","NET_FLAG","TEXT","LINE","RECT","POLYLINE","BUS"]),
  SYMBOL:new Set(["META","CANVAS","PART","PIN","ATTR","TEXT","LINE","RECT","POLYLINE","ARC","ELLIPSE","CIRCLE","PATH","POLYGON"]),
  DEVICE:new Set(["META"]),
  SCH:new Set(["META"]),
};
const shown = new Set(["Designator","Value","Name","Unique ID","Device","Symbol","Footprint","FootprintName",
  "Add into BOM","Convert to PCB","Manufacturer","Manufacturer Part","Manufacturer Part Number","Supplier",
  "Supplier Part","Supplier Part Number","LCSC Part","Voltage","Rated Voltage","Tolerance","Power","Rated Power","Dielectric","Temperature Coefficient"]);
const row=(x:unknown):x is ObjectRow=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const atom=(x:unknown):x is string=>typeof x==="string"&&x.length>0&&x.length<=256&&!/[\p{Cc}\p{Cf}]/u.test(x);
const ident=(x:unknown):x is string=>atom(x)&&/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(x);
const segment=(x:unknown):x is string=>atom(x)&&!/[<>:"/\\|?*]/u.test(x)&&!/[. ]$/.test(x)&&
  !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(x);
const value=(s:unknown):s is string=>typeof s==="string"&&s.length<=2048&&!/[\p{Cc}\p{Cf}]/u.test(s);
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const lexical=(a:string,b:string)=>a<b?-1:a>b?1:0;
class PreviewIssue extends Error {}
const deny=(reason:string):never=>{throw new PreviewIssue(reason);};
const reason=(x:unknown)=>x instanceof PreviewIssue?x.message:"io-or-malformed-source";
// Canonical bounded strict JSON, keeping array/record order. This intentionally
// keeps all observed payload fields; it does not treat graphical changes equal.
function canonical(v:unknown):string {
  if (Array.isArray(v)) return "["+v.map(canonical).join(",")+"]";
  if (row(v)) return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";
  return JSON.stringify(v)??"null";
}
function object(text:string|Uint8Array):ObjectRow {
  const v=parseStrictJson(text);
  if(!row(v))deny("unsupported-json-object");
  return v;
}
const same=(a:BigIntStats,b:BigIntStats)=>
  a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
// Read only explicitly known manifest-derived children. Refuse a link or
// nonregular input, cap the bytes actually read, and compare metadata anew.
async function readFile(path:string,max:number,budget:{left:number}):Promise<Uint8Array>{
  const s=await lstat(path,{bigint:true});
  if (!s.isFile() || s.isSymbolicLink() || s.nlink!==1n) deny("non-regular-or-linked-source");
  const size=Number(s.size);
  if (!Number.isSafeInteger(size)||size<=0||size>max||size>budget.left) deny("input-size-out-of-scope");
  const f=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try {
    if(!same(s,await f.stat({bigint:true})))deny("source-changed-during-read");
    const out=Buffer.alloc(size+1);
    let used=0;
    while(used<out.length){
      const {bytesRead}=await f.read(out,used,out.length-used,used);
      if(!bytesRead)break;
      used+=bytesRead;
    }
    if(used!==size||!same(s,await f.stat({bigint:true}))||!same(s,await lstat(path,{bigint:true})))deny("source-changed-during-read");
    budget.left-=used;
    return out.subarray(0,used);
  }finally{await f.close();}
}
async function child(root:string,...parts:string[]){
  let p=root;
  for(const part of parts){
    if(!segment(part))deny("unsupported-local-name");
    p=join(p,part);
    if((await lstat(p)).isSymbolicLink())deny("linked-project-child");
  }
  // No archive expansion, no duplicate suffix guessing, no manifest path reads.
  if(await realpath(p)!==p)deny("noncanonical-project-child");
  return p;
}
async function projectFile(input:string){
  const ext=extname(input).toLowerCase();
  if([".epro",".epro2",".epru",".zip"].includes(ext))deny("archive-needs-official-import");
  const abs=resolve(input),s=await lstat(abs);
  if(s.isSymbolicLink())deny("linked-project-entry");
  if(s.isFile()&&ext===".eprj3")return join(await realpath(dirname(abs)),basename(abs));
  if(!s.isDirectory())deny("unsupported-project-input");
  const root=await realpath(abs);
  let found:string|undefined,n=0;
  for await(const f of await opendir(root)){
    if(++n>LIMIT.folderEntries)deny("too-many-project-directory-entries");
    if(extname(f.name).toLowerCase()!==".eprj3")continue;
    if(found||!f.isFile()||!segment(f.name))deny("ambiguous-project-entry");
    found=f.name;
  }
  if(!found)deny("missing-project-entry");
  return join(root,found);
}
function splitRecord(line:string,last:boolean){
  let depth=0,q=false;
  for(let i=0;i<line.length;i++){
    const c=line[i];
    if(q){if(c==="\\")i++;else if(c==='"')q=false;continue;}
    if(c==='"'){q=true;continue;}
    if(c==="{")depth++;
    if(c==="}"&&--depth===0&&line.slice(i+1,i+3)==="||"&&(line.endsWith("|")||last))
      return [object(line.slice(0,i+1)),object(line.slice(i+3,line.endsWith("|")?-1:undefined))] as const;
  }
  return deny("unsupported-record-frame");
}
type Header = {type:string;uuid:string};
type Rec = {type:string;id:string;data:ObjectRow};
function parseNative(bytes:Uint8Array,expectedType:"SCH_PAGE"|"SCH",expectedId:string){
  const lines=decodeUtf8(bytes).split(/\r?\n/u);
  if(lines.at(-1)==="")lines.pop();
  if(lines.length>LIMIT.records)deny("too-many-records");
  const sections = new Map<string,{head:Header;records:Rec[]}>();
  let current: {head:Header;records:Rec[]}|undefined;
  let ids = new Set<string>();
  for(const [index,line] of lines.entries()){
    if(line.length>LIMIT.line)deny("record-too-long");
    const [h,p]=splitRecord(line,index===lines.length-1);
    if(h.type==="DOCHEAD"){
      if (!ident(p.uuid)||typeof p.docType!=="string"||!Object.hasOwn(types,p.docType)||
        p.editVersion!==version||!Object.keys(p).every(k=>HEADER_COMMON.has(k))||
        !Object.keys(h).every(k=>k==="type"||k==="ticket")||p.docType==="SCH"&&expectedType!=="SCH"||
        (expectedType==="SCH"&&p.docType!=="SCH"))deny("unknown-document-schema");
      if(sections.has(p.uuid))deny("duplicate-document-id");
      current={head:{type:p.docType,uuid:p.uuid},records:[]};
      sections.set(p.uuid,current);ids=new Set();
    } else {
      if(!current||typeof h.type!=="string"||!types[current.head.type].has(h.type)||
        !ident(h.id)||!Object.keys(h).every(k=>k==="type"||k==="ticket"||k==="id"))deny("unknown-record-schema");
      if(ids.has(h.id))deny("ambiguous-record-identity");
      ids.add(h.id);current.records.push({type:h.type,id:h.id,data:p});
    }
  }
  const matched=sections.get(expectedId);
  if(!matched||matched.head.type!==expectedType||[...sections.values()].filter(s=>s.head.type===expectedType).length!==1)
    deny("document-manifest-disagreement");
  return {records:matched.records,fingerprint:hash(canonical([...sections.values()]))};
}
function observations(records:Rec[],page:string,owner:string,title:string,issues:Issue[]):Part[]{
  const meta=records.filter(x=>x.type==="META");
  if(meta.length!==1||meta[0].data.schematic!==owner||meta[0].data.title!==title)
    deny("sheet-metadata-disagrees-with-manifest");
  const parts=records.filter(x=>x.type==="COMPONENT");
  const attr=new Map<string,Rec[]>();
  const count=new Map<string,number>();
  for(const x of records)if(x.type==="ATTR"&&ident(x.data.parentId)){
    const list=attr.get(x.data.parentId)??[];
    list.push(x);attr.set(x.data.parentId,list);
  }
  const normalized:Part[]=[];
  for(const part of parts){
    if(!row(part.data.attrs)||Object.keys(part.data.attrs).length)
      issues.push({code:"nonempty-inline-properties-not-resolved",page});
    const prop:Record<string,string>=Object.create(null);
    const seen=new Set<string>(),dupes=new Set<string>();let unresolved=false;
    for(const x of attr.get(part.id)??[]){
      const {key,value:v}=x.data;
      if(typeof key!=="string"||!shown.has(key))continue;
      if(seen.has(key)){delete prop[key];dupes.add(key);}
      seen.add(key);
      if(!dupes.has(key)&&value(v)){
        // Record literal raw fields only. Never interpret editor formulas.
        if(v.trimStart().startsWith("=")){unresolved=true;continue;}
        prop[key]=v;
      }else unresolved=true;
    }
    const ref=prop.Designator;
    if(!atom(ref)||/[?？]/u.test(ref)){issues.push({code:"unassigned-or-ambiguous-reference",page});continue;}
    count.set(ref,(count.get(ref)??0)+1);
    if(unresolved)issues.push({code:"formula-or-unresolved-attribute",page,ref});
    if(!Object.hasOwn(prop,"Value")||prop.Device||prop.Symbol)
      issues.push({code:"library-inheritance-not-resolved",page,ref});
    normalized.push({primitiveId:part.id,partSlot:ident(part.data.partId)?part.data.partId:null,ref,properties:prop});
  }
  for(const [ref,n] of count)if(n!==1)issues.push({code:"non-unique-reference",page,ref});
  return normalized.filter(x=>count.get(x.ref)===1).sort((a,b)=>lexical(a.ref,b.ref));
}

export async function previewLooseProject(input:string):Promise<Preview>{
  const warnings:Issue[]=[{code:"needs-authoritative-eda-verification"}];
  const preview:Preview={schemaVersion:1,status:"needs-eda-verify",source:"loose-file-preview",
    designContentSha256:null,pages:[],issues:warnings};
  const budget={left:LIMIT.project};
  try{
    const file=await projectFile(input), root=dirname(file);
    const manifest=object(await readFile(file,LIMIT.manifest,budget));
    if(manifest.format!=="folder"||manifest.archive!==false||manifest.cbb_project!==0||!row(manifest.profile))
      deny("unknown-project-schema");
    const profile=manifest.profile;
    if(!row(profile.sheets)||!row(profile.schematics))deny("unsupported-sheet-manifest");
    const sheets=Object.entries(profile.sheets), schematics=Object.entries(profile.schematics);
    if(!sheets.length||!schematics.length||sheets.length>LIMIT.pages||schematics.length>LIMIT.pages)deny("unsupported-sheet-count");
    let complete=true;
    for(const field of ["pcbs","panels","blockSymbols","simSchematics","simulations"]){
      if(!row(profile[field])||Object.keys(profile[field]).length){
        warnings.push({code:"project-scope-not-fully-observed"});complete=false;break;
      }
    }
    const names=new Map<string,string>(),usedNames=new Set<string>(), usedPages=new Set<string>();
    const items:[string,string,string][]=[];
    const digests:string[]=[];
    for(const [id,x] of schematics.sort(([a],[b])=>lexical(a,b))){
      if(!ident(id)||!row(x)||x.uuid!==id||!segment(x.name)||usedNames.has(x.name.toLowerCase()))deny("ambiguous-schematic-manifest");
      names.set(id,x.name);usedNames.add(x.name.toLowerCase());
      try {
        const cfg=await child(root,"sch",x.name,x.name+".ecfg");
        digests.push(JSON.stringify(["schematic",id,x.name,parseNative(await readFile(cfg,LIMIT.page,budget),"SCH",id).fingerprint]));
      }catch(e){complete=false;warnings.push({code:"schematic-metadata-"+reason(e)});}
    }
    for(const [id,x] of sheets.sort(([a],[b])=>lexical(a,b))){
      if(!ident(id)||!row(x)||x.uuid!==id||!ident(x.schematic_uuid)||!segment(x.title)||!names.has(x.schematic_uuid))deny("ambiguous-sheet-manifest");
      const owner=x.schematic_uuid, name=names.get(owner)!;
      const key=JSON.stringify([name.toLowerCase(),x.title.toLowerCase()]);
      if(usedPages.has(key))deny("ambiguous-sheet-filename");
      usedPages.add(key);
      items.push([id,owner,x.title]);
    }
    for(const [id,owner,title] of items){
      const pg:Page={id,title,schematicTitle:names.get(owner)!,readStatus:"incomplete",parts:[]};
      preview.pages.push(pg);
      try{
        const path=await child(root,"sch",pg.schematicTitle,title+".esch2");
        const parsed=parseNative(await readFile(path,LIMIT.page,budget),"SCH_PAGE",id);
        pg.parts=observations(parsed.records,id,owner,title,warnings);
        pg.readStatus="observed";
        digests.push(JSON.stringify(["page",id,owner,title,parsed.fingerprint]));
      }catch(e){complete=false;warnings.push({code:reason(e),page:id});}
    }
    if(complete)preview.designContentSha256=hash(canonical(["boardguard-loose-v1",version,digests]));
  }catch(e){warnings.push({code:reason(e)});}
  return preview;
}

type ComparablePreview = Omit<Preview,"source"|"designContentSha256"> & {source:string};
export function compareObservedProjects<T extends ComparablePreview,U extends ComparablePreview>(base:T,candidate:U){

  const changes:Change[]=[];
  const issues:Issue[]=[];
  const seen=new Map(base.pages.map(x=>[x.id,x]));
  const ids=new Set(candidate.pages.map(x=>x.id));
  for(const p of base.pages)if(!ids.has(p.id))issues.push({code:"page-only-in-base-manifest",page:p.id});
  for(const p of candidate.pages){
    const first=seen.get(p.id);
    if(!first){issues.push({code:"page-only-in-candidate-manifest",page:p.id});continue;}
    if(first.readStatus!=="observed"||p.readStatus!=="observed")continue;
    const refs=new Map(first.parts.map(x=>[x.ref,x]));
    const candidateRefs=new Set(p.parts.map(x=>x.ref));
    for(const old of first.parts)if(!candidateRefs.has(old.ref))
      issues.push({code:"component-pair-not-proven",page:p.id,ref:old.ref});
    // No inferred inserts/deletes, renames, inherited values or cross-page joins.
    for(const next of p.parts){
      const prev=refs.get(next.ref);
      if(!prev||prev.primitiveId!==next.primitiveId||prev.partSlot!==next.partSlot){
        issues.push({code:"component-pair-not-proven",page:p.id,ref:next.ref});continue;
      }
      const fields=new Set([...Object.keys(prev.properties),...Object.keys(next.properties)]);
      for(const field of [...fields].sort()){
        if(!Object.hasOwn(prev.properties,field)||!Object.hasOwn(next.properties,field)){
          issues.push({code:"attribute-only-observed-on-one-side",page:p.id,ref:next.ref});continue;
        }
        if(prev.properties[field]!==next.properties[field])
          changes.push({page:p.id,ref:next.ref,field,before:prev.properties[field],after:next.properties[field]});
      }
    }
  }
  return {schemaVersion:1 as const,status:"needs-eda-verify" as const,source:base.source===candidate.source?base.source:"mixed-l1-preview",base,candidate,changes,issues};
}

export async function compareLooseProjects(basePath:string,candidatePath:string){
 return compareObservedProjects(await previewLooseProject(basePath),await previewLooseProject(candidatePath));
}

export async function previewDetachedSheet(input:string):Promise<Preview>{
 const issues:Issue[]=[{code:"standalone-page-no-project-manifest"}];
 const preview:Preview={schemaVersion:1,status:"needs-eda-verify",source:"loose-file-preview",pages:[],designContentSha256:null,issues};
 try{
  if(extname(input).toLowerCase()!==".esch2")deny("unsupported-sheet-input");
  const bytes=await readFile(resolve(input),LIMIT.page,{left:LIMIT.page});
  const lines=decodeUtf8(bytes).split(/\r?\n/u);
  let id:string|undefined;
  for(const line of lines){
   if(!line.includes('"DOCHEAD"'))continue;
   const [h,v]=splitRecord(line,false);
   if(h.type==="DOCHEAD"&&v.docType==="SCH_PAGE"&&ident(v.uuid)){
    if(id)deny("document-manifest-disagreement");
    id=v.uuid;
   }
  }
  if(!id)deny("document-manifest-disagreement");
  const p=parseNative(bytes,"SCH_PAGE",id);
  const m=p.records.find(r=>r.type==="META")?.data;
  if(!m||!ident(m.schematic)||!segment(m.title))deny("unknown-sheet-metadata");
  preview.pages.push({id,title:m.title,schematicTitle:m.schematic,readStatus:"observed",
    parts:observations(p.records,id,m.schematic,m.title,issues)});
 }catch(e){issues.push({code:reason(e)});}
 return preview;
}
