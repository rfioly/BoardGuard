import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {crc32,deflateRawSync} from "node:zlib";
import {previewEpro2} from "../src/epro2.ts";

const row=(type:string,data:unknown,id?:string)=>JSON.stringify(id?{type,id}:{type})+"||"+JSON.stringify(data)+"|";
const head=(id:string,docType:string,editVersion="4.1.128")=>row("DOCHEAD",{uuid:id,docType,editVersion});
const stream=(last="")=>[
 head("sch-a","SCH"),row("META",{title:"Power"}, "META"),head("page-a","SCH_PAGE"),
 row("META",{title:"P1",schematic:"sch-a",zIndex:1},"META"),
 row("COMPONENT",{partId:"RES.1",attrs:{}},"part-a"),
 row("ATTR",{parentId:"part-a",key:"Designator",value:"R1"},"attr-one"),
 row("ATTR",{parentId:"part-a",key:"Value",value:"2kΩ"},"attr-two"),
 head("old-page","SCH_PAGE"),row("META",{title:"Old",schematic:"sch-a"},"META"),
 row("DELETE_DOC",{isDelete:true},"gone"),last,
].join("\n");

function zip(files:Record<string,string>, compressed:boolean){
 const locals:Buffer[]=[], central:Buffer[]=[];let off=0;
 for(const [path,data] of Object.entries(files)){
  const name=Buffer.from(path), raw=Buffer.from(data), payload=compressed?deflateRawSync(raw):raw;
  const check=crc32(raw), flags=compressed?0x808:0x800, method=compressed?8:0;
  const local=Buffer.alloc(30), c=Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(flags,6);local.writeUInt16LE(method,8);
  local.writeUInt16LE(name.length,26);
  c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);
  c.writeUInt16LE(flags,8);c.writeUInt16LE(method,10);c.writeUInt32LE(check,16);c.writeUInt32LE(payload.length,20);
  c.writeUInt32LE(raw.length,24);c.writeUInt16LE(name.length,28);c.writeUInt32LE(off,42);
  const trailer=Buffer.alloc(compressed?16:0);
  if(compressed){
   trailer.writeUInt32LE(0x08074b50,0);trailer.writeUInt32LE(check,4);
   trailer.writeUInt32LE(payload.length,8);trailer.writeUInt32LE(raw.length,12);
  }else{
   local.writeUInt32LE(check,14);local.writeUInt32LE(payload.length,18);local.writeUInt32LE(raw.length,22);
  }
  locals.push(local,name,payload,trailer);central.push(c,name);
  off+=local.length+name.length+payload.length+trailer.length;
 }
 const footer=Buffer.alloc(22), cd=Buffer.concat(central), count=Object.keys(files).length;
 footer.writeUInt32LE(0x06054b50,0);footer.writeUInt16LE(count,8);footer.writeUInt16LE(count,10);
 footer.writeUInt32LE(cd.length,12);footer.writeUInt32LE(off,16);
 return Buffer.concat([...locals,cd,footer]);
}
const meta=JSON.stringify({title:"BoardGuard owned test fixture",editorVersion:"4.1.128"});
async function withProject(payload:Buffer,run:(path:string)=>Promise<void>){
 const dir=await mkdtemp(join(tmpdir(),"boardguard-epro2-test-"));
 try{const file=join(dir,"sample.epro2");await writeFile(file,payload);await run(file);}
 finally{await rm(dir,{recursive:true,force:true});}
}
for(const compressed of [false,true])test("read controlled EPRO2 archive and only explicit live schematic observations; compressed="+compressed,async()=>{
 await withProject(zip({"project2.json":meta,"board.epru":stream(),"IMAGE/example.webp":"not loaded"},compressed), async p=>{
  const out=await previewEpro2(p);
  assert.equal(out.status,"needs-eda-verify");
  assert.equal(out.source,"epro2-preview");
  assert.deepEqual(out.issues,[]);
  assert.match(out.designContentSha256!,/^[a-f0-9]{64}$/);
  assert.deepEqual(out.pages, [{id:"page-a",title:"P1",schematicTitle:"Power",readStatus:"observed",
   parts:[{primitiveId:"part-a",partSlot:"RES.1",ref:"R1",properties:{Designator:"R1",Value:"2kΩ"}}]}]);
 });
});
test("report unknown editor revision and ambiguous real-world scope without inferring data",async()=>{
 const journal=stream().replace(head("page-a","SCH_PAGE"),head("page-a","SCH_PAGE","7.0.0"));
 await withProject(zip({"project2.json":meta,"board.epru":journal},true),async p=>{
  const out=await previewEpro2(p);
  assert.equal(out.pages[0]?.readStatus,"incomplete");
  assert.equal(out.status,"needs-eda-verify");
  assert.equal(out.designContentSha256,null);
  assert.ok(out.issues.some(r=>r.code==="journal-editor-version-unverified"));
 });
});
test("incomplete archive returns no evidence",async()=>{
 const all=zip({"project2.json":meta,"board.epru":stream()},true);
 await withProject(all.subarray(0,-8),async p=>{
  const out=await previewEpro2(p);
  assert.deepEqual(out.pages,[]);
  assert.equal(out.designContentSha256,null);
  assert.ok(out.issues.some(r=>r.code==="archive-directory-missing"));
 });
});
test("CBB repeated irrelevant BLOB does not become an artificial schematic conflict",async()=>{
 const twoBlobs=[head("BLOB","BLOB"),row("DATA",{irrelevant:true},"image-a"),stream(),head("BLOB","BLOB"),row("DATA",{irrelevant:true},"image-b")].join("\n");
 const cbb=JSON.stringify({title:"Owned reusable fixture",editorVersion:"4.1.128",cbb_project:true});
 await withProject(zip({"project2.json":cbb,"board.epru":twoBlobs},true),async p=>{
  const out=await previewEpro2(p);
  assert.equal(out.pages.length,1);
  assert.equal(out.pages[0].parts[0].ref,"R1");
  assert.deepEqual(out.issues,[]);
  assert.equal(out.status,"needs-eda-verify");
 });
});

test("embedded device defaults stay separate and never override explicit instance values",async()=>{
 const prep=[
  head("dev-a","DEVICE"),row("META",{attributes:{Value:"15kΩ"}},"META"),
  head("sch-a","SCH"),row("META",{title:"Power"},"META"),head("page-a","SCH_PAGE"),
  row("META",{title:"P1",schematic:"sch-a"},"META"),
 ];
 for(const [i,value] of [[1,null],[2,""],[3,"4kΩ"],[4,{}]] as const){
  const id="p"+i;
  prep.push(row("COMPONENT",{partId:"RES.1",attrs:{}},id),
  row("ATTR",{parentId:id,key:"Designator",value:"R"+i},"name-"+i),
  row("ATTR",{parentId:id,key:"Device",value:"dev-a"},"device-"+i),
  row("ATTR",{parentId:id,key:"Value",value},"value-"+i));
 }
 await withProject(zip({"project2.json":meta,"board.epru":prep.join("\n")},true), async p=>{
  const result=await previewEpro2(p), parts=result.pages[0].parts;
  assert.deepEqual(parts[0].deviceDefaultValue,{deviceUuid:"dev-a",value:"15kΩ"});
  assert.equal(parts[0].properties.Value,undefined);
  assert.equal(parts[1].properties.Value,"");
  assert.equal(parts[2].properties.Value,"4kΩ");
  assert.ok(parts.slice(1).every(x=>!x.deviceDefaultValue));
  assert.equal(result.status,"needs-eda-verify");
 });
});
