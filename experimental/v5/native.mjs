// Native preview adapter; reuses BoardGuard V4's verified two-pass headless
// session lifecycle and complete immutable project-copy hashing. No write APIs.
import {readV4Copy,identifyEdaProject} from '../../src/eda.ts';
import {captureActive} from '../../src/v4-capture.ts';
import {ratingKeys} from '../../src/device-capture.ts';
import {parseStrictJson} from '../../src/strict-json.ts';
import {createHash} from 'node:crypto';
import {readFile,readdir,lstat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
const sha=x=>createHash('sha256').update(x).digest('hex');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{16,64}$/i.test(x);
const text=x=>typeof x==='string'&&x.length>0&&x.length<128&&!/[\\/:*?"<>|\p{Cc}\p{Cf}]/u.test(x)&&x!=='.'&&x!=='..';
async function pcbManifest(file){
 const json=parseStrictJson(await readFile(file));
 const pcbs=json?.profile?.pcbs;
 if(!pcbs||typeof pcbs!=='object'||Array.isArray(pcbs))throw Error('PCB manifest unavailable');
 const disk=await readdir(join(dirname(file),'pcb'));
 const rows=[]; const seen=new Set();
 for(const [key,entry] of Object.entries(pcbs)){
  if(!uuid(key)||entry?.uuid!==key||!text(entry.title)||seen.has(entry.title))throw Error('PCB manifest identity ambiguous');
  seen.add(entry.title);const filename=entry.title+'.epcb2';
  if(!disk.includes(filename))throw Error('PCB source file missing');
  const p=join(dirname(file),'pcb',filename),st=await lstat(p);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size<50||st.size>64*1024*1024)throw Error('invalid PCB source');
  rows.push({uuid:key,sha256:sha(await readFile(p))});
 }
 if(!rows.length||rows.length>8||disk.filter(x=>x.toLowerCase().endsWith('.epcb2')).length!==rows.length)throw Error('PCB manifest missing or unsupported size');
 return rows.sort((a,b)=>a.uuid.localeCompare(b.uuid));
}
export function pcbProbe(ids){
 if(!Array.isArray(ids)||!ids.length||ids.some(x=>!uuid(x))||new Set(ids).size!==ids.length)throw Error('invalid PCB ids');
 // Fixed code; the only injected project data are validated hexadecimal IDs.
 return `const ratingKeys=${JSON.stringify(ratingKeys)};\n${parseStrictJson.toString()}\nconst s=await (${captureActive.toString()})(eda);\n`+String.raw`
const boards=[];
for(const id of ${JSON.stringify(ids)}) {
 const tab=await eda.dmt_EditorControl.openDocument(id);
 if(!tab||await eda.dmt_EditorControl.waitForDocumentReady(tab,12000)!==true)throw Error('PCB not ready');
 const focus=async()=>{const d=await eda.dmt_SelectControl.getCurrentDocumentInfo();if(d?.documentType!==3||d.uuid!==id||d.parentProjectUuid!==s.project||(d.tabId&&d.tabId!==tab))throw Error('PCB focus changed');};
 await focus();
 const components=await eda.pcb_PrimitiveComponent.getAllPrimitiveId();
 const lines=await eda.pcb_PrimitiveLine.getAllPrimitiveId();
 if(!Array.isArray(components)||!Array.isArray(lines)||new Set(components).size!==components.length||new Set(lines).size!==lines.length)throw Error('PCB inventory unavailable');
 const netlist=await eda.pcb_Net.getNetlist('JLCEDA');
 if(typeof netlist!=='string'||netlist.length<10||netlist.length>1000000)throw Error('PCB netlist unavailable or exceeds lab scope');
 const nativeDrc=await eda.pcb_Drc.check(true,false,false);
 if(typeof nativeDrc!=='boolean')throw Error('native DRC not boolean');
 await focus();
 boards.push({uuid:id,netlist,componentCount:components.length,lineCount:lines.length,nativeDrc});
}
return {...s,boardEvidence:boards};`;
}
export async function collectV5(file,exe){
 const prior=await identifyEdaProject(file);
 const manifest=await pcbManifest(prior.source);
 const captured=await readV4Copy(file,exe,pcbProbe(manifest.map(x=>x.uuid)));
 const {boardEvidence,...snapshot}=captured;
 const after=await identifyEdaProject(file);
 if(prior.sha256!==after.sha256||snapshot.rawSha256!==prior.sha256||!Array.isArray(boardEvidence)||boardEvidence.length!==manifest.length)throw Error('project or board evidence mismatch');
 // Very conservative scope: capture actual native netlist digest, retain raw
 // text for independent review; do not certify mapping across formats until
 // the native PCB-to-schematic identity format has been verified.
 const boards=manifest.map((row,i)=>{
  const b=boardEvidence[i];
  if(b?.uuid!==row.uuid||typeof b.netlist!=='string'||typeof b.nativeDrc!=='boolean')throw Error('PCB evidence mismatch');
  return {...row,nativeDrc:b.nativeDrc,netlistSha256:sha(b.netlist),componentCount:b.componentCount,lineCount:b.lineCount};
 });
 return {snapshot,pcb:{projectSha256:prior.sha256,boards},rawBoardNetlists:boardEvidence.map(x=>({uuid:x.uuid,netlist:x.netlist})),mappingVerified:false};
}
