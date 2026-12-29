// Run this small adapter FROM official EasyEDA Viewer scripts/ with its own
// vite-node and pinned package lock. Reuse upstream parse/model functions.
// Rendering/record counts are not DRC or electrically valid-netlist proofs.
import {createHash} from 'node:crypto';import {readFileSync,statSync} from 'node:fs';import path from 'node:path';
import {loadFromMap} from '../src/core/parse/container.ts';import {openDoc} from '../src/core/model.ts';
const input=process.argv[2];if(!input||!input.toLowerCase().endsWith('.epro2')||!statSync(input).isFile()||statSync(input).size>64*1024*1024)throw Error('provide one dedicated .epro2 file <=64 MiB');
const raw=readFileSync(input),sha=b=>createHash('sha256').update(b).digest('hex');
const model=loadFromMap(new Map([[path.basename(input),new Uint8Array(raw)]]));
const boards=[];let schematics=0;
for(const node of model.openables.values()){
 if(node.docType==='SCH_PAGE')schematics++;
 if(node.docType!=='PCB')continue;
 const d=openDoc(model,node);
 if(d.self.uuid!==node.uuid||d.self.docType!=='PCB'||!Array.isArray(d.self.recs))throw Error('ambiguous board segment');
 const counts=Object.create(null);for(const r of d.self.recs){counts[r.type]=(counts[r.type]||0)+1;}
 boards.push({uuid:node.uuid,title:node.title,records:d.self.recs.length,recordCounts:counts,sourceContainerSha256:sha(model.files.get(node.fileKey))});
}
if(!boards.length)throw Error('no board documents');
console.log(JSON.stringify({source:'official EasyEDA Viewer parser, not native EDA DRC',fileName:path.basename(input),sha256:sha(raw),schematicPages:schematics,boards},null,2));
