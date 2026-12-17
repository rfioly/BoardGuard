// Independent read-only implementation of the documented EPRO2 container:
// https://github.com/easyeda/easyeda-viewer/blob/6afb7258e8e46bd636240e8113a48a883f9488f8/docs/PRD.md
// Not a substitute for the EDA API or a trusted snapshot.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { crc32, inflateRawSync } from "node:zlib";
import { decodeUtf8, parseStrictJson } from "./strict-json.ts";

type Row = Record<string, unknown>;
type Issue = {code:string;page?:string;ref?:string};
type Part = {primitiveId:string;partSlot:string|null;ref:string;properties:Record<string,string>; deviceDefaultValue?:{deviceUuid:string;value:string}};
type Page = {id:string;title:string;schematicTitle:string;readStatus:"observed"|"incomplete";parts:Part[]};
export type Epro2Preview = {
 schemaVersion:1; status:"needs-eda-verify"; source:"epro2-preview";
 designContentSha256:string|null; pages:Page[]; issues:Issue[];
};
const limit = {archive:32_000_000, stream:24_000_000, metadata:128_000, entries:1024, lines:400_000,
 line:512_000, pages:128, docs:8192, pageRecords:24_000, issues:200, recordId:160};
class PreviewError extends Error {}
const deny=(c:string):never=>{throw new PreviewError(c);};
const obj=(x:unknown):x is Row=>!!x&&typeof x==="object"&&!Array.isArray(x);
const json=(s:string|Uint8Array):Row=>{const x=parseStrictJson(s);if(!obj(x))return deny("journal-json-object-invalid");return x;};
const atom=(s:unknown):s is string=>typeof s==="string"&&s.length>0&&s.length<=limit.recordId&&
 /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s);
const text=(s:unknown):s is string=>typeof s==="string"&&s.length<=2048&&!/[\p{Cc}\p{Cf}]/u.test(s);
const knownPageVersion=new Set(["3.2.131","4.1.35","4.1.128"]);
const keys=new Set(["Designator","Value","Name","Unique ID","Device","Symbol","Footprint","FootprintName","DeviceName",
 "Add into BOM","Convert to PCB","Manufacturer","Manufacturer Part","Manufacturer Part Number","Supplier",
 "Supplier Part","Supplier Part Number","LCSC Part","Voltage","Rated Voltage","Tolerance","Power","Rated Power",
 "Dielectric","Temperature Coefficient"]);
const displayOnly=new Set(["CANVAS","WIRE","JUNCTION","NET_LABEL","NET_FLAG","TEXT","LINE","RECT","POLY","POLYLINE","BUS","ELE_PLACEHOLDER"]);
const sort=(a:string,b:string)=>a<b?-1:a>b?1:0;
const utf8=new TextDecoder("utf-8",{fatal:true});
const gbk = new TextDecoder("gbk",{fatal:true});
function nameOf(raw:Buffer,utf:boolean){
 try{return utf8.decode(raw);}
 catch{if(utf) return deny("archive-unsupported-name");}
 try{return gbk.decode(raw);}
 catch{return deny("archive-unsupported-name");}
}
type Entry={name:string; off:number; size:number; length:number; method:number; crc:number; local:number};
/** ZIP32, single-disk, no extraction. Only selected records are decompressed. */
function entries(bytes:Buffer):Map<string,Entry>{
 const read16=(p:number)=>bytes.readUInt16LE(p);
 const read32=(p:number)=>bytes.readUInt32LE(p);
 let end=-1;
 for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)
  if(read32(p)===0x06054b50&&p+22+read16(p+20)===bytes.length){end=p;break;}
 if(end<0)return deny("archive-directory-missing");
 const count=read16(end+10), start=read32(end+16), length=read32(end+12);
 if(read16(end+4)!==0||read16(end+6)!==0||read16(end+8)!==count||count===0||count>limit.entries||
  start+length!==end||start>=end)return deny("archive-directory-out-of-scope");
 const picked=new Map<string,Entry>(), names=new Set<string>(), ranges:{local:number;end:number}[]=[];
 let p=start;
 for(let i=0;i<count;i++){
  if(p+46>end||read32(p)!==0x02014b50)return deny("archive-entry-invalid");
  const flags=read16(p+8), method=read16(p+10), crc=read32(p+16), size=read32(p+20), len=read32(p+24),
  n=read16(p+28), x=read16(p+30), c=read16(p+32), local=read32(p+42);
  if(n<1||n>1024||p+46+n+x+c>end||read16(p+34)!==0||(flags&~0x080e)!==0||(method!==0&&method!==8)||
     size===0xffffffff||len===0xffffffff||local+30>start||read32(local)!==0x04034b50||
     read16(local+6)!==flags||read16(local+8)!==method||read16(local+26)!==n)return deny("archive-entry-out-of-scope");
  const raw=bytes.subarray(p+46,p+46+n);
  const name=nameOf(raw,Boolean(flags&0x800));
  const path=name.endsWith("/")?name.slice(0,-1):name;
  if(!path||path.length>512||/[\\:\p{Cc}\p{Cf}]/u.test(path)||
     path.split("/").some(s=>!s||s==="."||s==="..")||names.has(path.toLowerCase()))
    return deny("archive-entry-name-invalid");
  names.add(path.toLowerCase());
  const off=local+30+n+read16(local+28);
  if(off+size>start||!raw.equals(bytes.subarray(local+30,local+30+n)))return deny("archive-entry-bounds-invalid");
  if((flags&8)===0&&(read32(local+14)!==crc||read32(local+18)!==size||read32(local+22)!==len))
   return deny("archive-entry-length-mismatch");
  if(method===0&&size!==len)return deny("archive-entry-length-mismatch");
  // The descriptor is validated for entries used by the index/record stream.
  // Unread assets are neither decompressed nor interpreted.
  if(flags&8){
   let x=off+size;
   if(x+4<=start&&read32(x)===0x08074b50)x+=4;
   if(x+12>start||read32(x)!==crc||read32(x+4)!==size||read32(x+8)!==len)return deny("archive-entry-descriptor-invalid");
   ranges.push({local,end:x+12});
  }else ranges.push({local,end:off+size});
  if(/(^|\/)project2\.json$/i.test(path)||/\.epru$/i.test(path)){
   if(name.endsWith("/"))return deny("archive-entry-invalid");
   const type=/\.epru$/i.test(path)?"journal":"metadata";
   if(picked.has(type))return deny("archive-duplicate-journal-or-metadata");
   picked.set(type,{name:path,off,size,length:len,method,crc,local});
  }
  p+=46+n+x+c;
 }
 ranges.sort((a,b)=>a.local-b.local);
 if(p!==end||ranges.some((x,i)=>i>0&&x.local<ranges[i-1].end))return deny("archive-entry-overlap");
 const a=picked.get("metadata"), b=picked.get("journal");
 if(!a||!b||a.name.substring(0,a.name.lastIndexOf("/")+1)!==b.name.substring(0,b.name.lastIndexOf("/")+1))
  return deny("archive-missing-project2-or-journal");
 return picked;
}
function readEntry(bytes:Buffer,e:Entry,max:number){
 if(e.length<=0||e.length>max||e.size<=0)return deny("archive-entry-size-out-of-scope");
 const z=bytes.subarray(e.off,e.off+e.size);
 let body:Buffer;
 try{
  if(e.method===0)body=z;
  else{
   const response=inflateRawSync(z,{maxOutputLength:e.length,info:true});
   if(response.engine.bytesWritten!==z.length)return deny("archive-entry-length-mismatch");
   body=response.buffer;
  }
 }catch{return deny("archive-entry-decode-failed");}
 if(body.length!==e.length||crc32(body)!==e.crc)return deny("archive-entry-checksum-mismatch");
 return body;
}

type Doc={id:string;type:string;version:string;meta:Row|null;deleted:boolean;body:boolean;
 data:{type:string;id:unknown;payload:Row}[]; problems:Set<string>};
function projectJournal(raw:Buffer,out:Epro2Preview,isCbb:boolean){
 const source=decodeUtf8(raw), docs=new Map<string,Doc>();
 let cur:Doc|undefined,count=0;
 const issue=(code:string,page?:string,ref?:string)=>{
  if(out.issues.length<limit.issues)out.issues.push({code,...(page?{page}:{}),...(ref?{ref}: {})});
 };
 for(let from=0;from<source.length;){
  const sep=source.indexOf("\n",from), end=sep<0?source.length:sep;
  if(++count>limit.lines||end-from>limit.line)return deny("journal-bounds-exceeded");
  const line=source.slice(from,end).trim();from=end+1;
  if(!line)continue;
  const i=line.indexOf("||");
  // Some non-schematic library/image records in actual vendor archives are
  // not ordinary line JSON. We do not interpret or use them for evidence.
  if(i<2){if(!cur||cur.type==="SCH_PAGE"||cur.type==="SCH")issue("unsupported-journal-record",cur?.id);continue;}
  let hdr:Row;
  try{hdr=json(line.slice(0,i));}
  catch{if(!cur||cur.type==="SCH_PAGE"||cur.type==="SCH")issue("unsupported-journal-record",cur?.id);continue;}
  const type=hdr.type;
  if(typeof type!=="string"){issue("unsupported-journal-record",cur?.id);continue;}
  if(type!=="DOCHEAD"&&cur&&type!=="META"&&type!=="DELETE_DOC"&&cur.type!=="SCH_PAGE"){
   cur.body=true;
   continue;
  }
  if(type!=="DOCHEAD"&&type!=="META"&&type!=="DELETE_DOC"&&type!=="COMPONENT"&&type!=="ATTR"){
   if(!cur){issue("journal-record-without-document");continue;}
   cur.body=true;
   if(!displayOnly.has(type))cur.problems.add("unsupported-page-record");
   continue;
  }
  const data=line.slice(i+2,line.endsWith("|")?-1:undefined);
  let payload:Row;
  try{payload=json(data);}catch{
   if(type==="DOCHEAD")return deny("invalid-journal-document-boundary");
   if(cur&&(cur.type==="SCH_PAGE"||cur.type==="SCH"))cur.problems.add("unsupported-journal-record");
   else if(!cur)issue("journal-record-without-document");
   continue;
  }
  if(type==="DOCHEAD"){
   if(!atom(payload.uuid)||!atom(payload.docType)||!text(payload.editVersion))return deny("invalid-journal-document-boundary");
   const old=docs.get(payload.uuid);
   if(old){
    // CBB 4.1.46 A3967 has repeated BLOB containers. Those assets never
    // own a schematic page and are not part of this observation. Decline
    // cross-type UUID reuse and never apply this shortcut to SCH/SCH_PAGE.
    if(isCbb&&old.type==="BLOB"&&payload.docType==="BLOB"){
     cur={id:payload.uuid,type:payload.docType,version:payload.editVersion,meta:null,deleted:false,body:false,data:[],problems:new Set()};
     continue;
    }
    // Vendor viewer merges adjacent header-only registration prefixes in CBB.
    // Non-adjacent or meaningful duplicate bodies are not safely replayed.
    if(!isCbb||old!==cur||old.body||old.type!==payload.docType||old.deleted)
      return deny("unsupported-journal-document-history");
    old.version=payload.editVersion;
   }else{
    if(docs.size>=limit.docs)return deny("journal-document-limit");
    cur={id:payload.uuid,type:payload.docType,version:payload.editVersion,meta:null,deleted:false,body:false,data:[],problems:new Set()};
    docs.set(cur.id,cur);
   }
   continue;
  }
  if(!cur){issue("journal-record-without-document");continue;}
  if(type==="META"){
   if(cur.meta){cur.problems.add("unsupported-journal-metadata-history");continue;}
   cur.meta=payload;
  } else if(type==="DELETE_DOC"){
   if(payload.isDelete===true)cur.deleted=true;
   else cur.problems.add("unsupported-journal-delete-record");
  } else{
   cur.body=true;
   if(cur.type==="SCH_PAGE"){
    if(cur.data.length>=limit.pageRecords)return deny("journal-page-record-limit");
    cur.data.push({type,id:hdr.id,payload});
   }
  }
 }
 const pageDocs=[...docs.values()].filter(d=>d.type==="SCH_PAGE"&&!d.deleted);
 if(pageDocs.length>limit.pages)return deny("journal-page-limit");
 if(!pageDocs.length)issue("journal-no-live-schematic-pages");
 for(const d of pageDocs){
  const parent=atom(d.meta?.schematic)?docs.get(d.meta.schematic):undefined;
  const title=text(d.meta?.title)?d.meta.title:d.id;
  const schematicTitle=parent?.type==="SCH"&&!parent.deleted&&text(parent.meta?.title)?parent.meta.title:"";
  if(!d.meta||!schematicTitle||parent?.problems.size)d.problems.add("journal-page-owner-unverified");
  if(!knownPageVersion.has(d.version))d.problems.add("journal-editor-version-unverified");
  const components=new Map<string,Row>(), attrs=new Map<string,Map<string,string>>(), recordIds=new Set<string>();
  const uncertainValue=new Set<string>(), seenValueRecord=new Set<string>();
  for(const item of d.data){
   if(!atom(item.id)||recordIds.has(item.id)){d.problems.add("unsupported-journal-object-history");continue;}
   recordIds.add(item.id);
   if(item.type==="COMPONENT"){components.set(item.id,item.payload);continue;}
   const {key,parentId,value}=item.payload;
   if(typeof key!=="string"||!keys.has(key))continue;
   if(key==="Value"&&atom(parentId)){
    if(seenValueRecord.has(parentId))uncertainValue.add(parentId);
    seenValueRecord.add(parentId);
    // Observed in vendor RA6E2: null is a non-literal instance slot,
    // not a measured empty Value. Compare the embedded default separately.
    if(value===null)continue;
    if(!text(value))uncertainValue.add(parentId);
   }
   if(!atom(parentId)||!text(value)){d.problems.add("unverifiable-instance-attribute");continue;}
   const bag=attrs.get(parentId)??new Map<string,string>();attrs.set(parentId,bag);
   if(bag.has(key))d.problems.add("duplicate-instance-attribute");
   else bag.set(key,value);
  }
  const parts:Part[]=[];
  for(const [id,c] of components){
   const props=new Map<string,string>();
   if(obj(c.attrs))for(const k of keys)if(Object.hasOwn(c.attrs,k)){
    if(text(c.attrs[k]))props.set(k,c.attrs[k] as string);else d.problems.add("unverifiable-instance-attribute");
   }
   for(const [k,v] of attrs.get(id)??[]){
    if(props.has(k)&&props.get(k)!==v){d.problems.add("conflicting-instance-attribute");props.delete(k);}
    else props.set(k,v);
   }
   const ref=props.get("Designator");
   if(!atom(ref))continue; // drawings and non-parts are not invented into Designators
   if([...props.values()].some(x=>x.includes("={")))d.problems.add("derived-value-needs-eda");
   const valueSlot=obj(c.attrs)&&Object.hasOwn(c.attrs,"Value")?c.attrs.Value:null;
   const deviceRef=props.get("Device"), embedded=atom(deviceRef)?docs.get(deviceRef):undefined;
   const defaults=obj(embedded?.meta?.attributes)?embedded.meta.attributes:undefined;
   const fallback=defaults?.Value;
   // Limit to an exact in-archive device binding and one literal Value only.
   // An explicit instance Value (even blank) and ambiguous records always win.
   const deviceDefaultValue=!props.has("Value")&&!uncertainValue.has(id)&&valueSlot===null&&
     !d.problems.has("conflicting-instance-attribute")&&embedded?.type==="DEVICE"&&!embedded.deleted&&!embedded.problems.size&&
     knownPageVersion.has(embedded.version)&&text(fallback)&&fallback.trim().length>0&&!fallback.includes("={")&&!fallback.trimStart().startsWith("=")
       ?{deviceUuid:embedded.id,value:fallback}:undefined;
   parts.push({primitiveId:id,partSlot:atom(c.partId)?c.partId:null,ref,
    properties:Object.fromEntries([...props].sort(([a],[b])=>sort(a,b))),
    ...(deviceDefaultValue?{deviceDefaultValue}:{})});
  }
  if(new Set(parts.map(p=>p.ref)).size!==parts.length)d.problems.add("multipart-or-duplicate-ref-needs-eda");
  for(const reason of d.problems)issue(reason,d.id);
  out.pages.push({id:d.id,title,schematicTitle,readStatus:d.problems.size?"incomplete":"observed",
   parts:parts.sort((a,b)=>sort(a.ref,b.ref)||sort(a.primitiveId,b.primitiveId))});
 }
 out.pages.sort((a,b)=>sort(a.id,b.id));
 if(!out.issues.length){
  // Fingerprint only of the explicitly projected observations, never of the
  // complete EDA project: unrelated blobs, wires and inherited state omitted.
  out.designContentSha256=createHash("sha256").update(JSON.stringify(out.pages)).digest("hex");
 }
}

export async function previewEpro2(path:string):Promise<Epro2Preview>{
 const out:Epro2Preview={schemaVersion:1,status:"needs-eda-verify",source:"epro2-preview",designContentSha256:null,pages:[],issues:[]};
 try{
  if(!/\.epro2$/i.test(path))return deny("unsupported-epro2-input");
  const st=await lstat(path,{bigint:true});
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1n||st.size>BigInt(limit.archive)||st.size<22n)
   return deny("archive-input-out-of-scope");
  const size=Number(st.size), f=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  const same=(t:typeof st)=>t.dev===st.dev&&t.ino===st.ino&&t.size===st.size&&t.mtimeNs===st.mtimeNs&&t.ctimeNs===st.ctimeNs;
  const bytes=Buffer.alloc(size+1);
  try{
   if(!same(await f.stat({bigint:true})))return deny("archive-source-changed");
   let n=0;while(n<bytes.length){const part=await f.read(bytes,n,bytes.length-n,n);if(!part.bytesRead)break;n+=part.bytesRead;}
   if(n!==size||!same(await f.stat({bigint:true}))||!same(await lstat(path,{bigint:true})))return deny("archive-source-changed");
  }finally{await f.close();}
  const raw=bytes.subarray(0,size), selected=entries(raw);
  const manifest=json(readEntry(raw,selected.get("metadata")!,limit.metadata));
  if(!text(manifest.title)||!text(manifest.editorVersion))return deny("archive-project2-fields-unverified");
  projectJournal(readEntry(raw,selected.get("journal")!,limit.stream),out,manifest.cbb_project===true);
 }catch(error){
  out.issues.push({code:error instanceof PreviewError?error.message:"archive-or-journal-unreadable"});
  out.pages=[];out.designContentSha256=null;
 }
 return out;
}
