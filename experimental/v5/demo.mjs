import {writeFile,mkdir} from 'node:fs/promises';import {resolve,join} from 'node:path';
import {fixture,fakePcb,policyFor} from './fixture.mjs';import {evaluate,rcProjection} from './core.mjs';import {simulateRC} from './simulate.mjs';
const out=resolve(process.argv[2]||'out/v5-lab');await mkdir(out,{recursive:false});const base=fixture(),policy=policyFor(base);
const result=[];
for(const [caseName,s] of [['baseline',base],['authorized',fixture('2kΩ')],['unapproved-capacitor',fixture('2kΩ','2uF')]]){
 const projection=rcProjection(s,policy.circuit),simulation=simulateRC(projection);
 // PCB evidence is deliberately absent: these are snapshots created for
 // testing the control path, not real PCB projects. No fabricated DRC values.
 const r=evaluate({base,candidate:s,basePcb:null,candidatePcb:null,policy,simulation,mode:'synthetic-fixture+real-ngspice'});
 const data={case:caseName,projection,simulation,result:r};result.push(data);
 await writeFile(join(out,caseName+'.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
}
await writeFile(join(out,'summary.json'),JSON.stringify(result.map(x=>({case:x.case,cutoffHz:x.simulation.cutoffHz,samples:x.simulation.samples,status:x.result.status,gates:x.result.gates})),null,2)+'\n',{flag:'wx'});
console.log(result.map(x=>[x.case,x.simulation.cutoffHz.toFixed(3),x.result.status]).join('\n'));
