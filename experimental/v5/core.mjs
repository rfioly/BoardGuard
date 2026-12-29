// BoardGuard 5 candidate: reuse V4 identity/authorization and nominal-value
// parsing. This module only assembles evidence; no EDA writes, no solver.
import {reviewActive,assertSnapshot} from '../../src/v4-core.ts';
import {normalizeQuantity} from '../../src/quantities.ts';
import {createHash} from 'node:crypto';
export const hash=x=>createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const fields=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const named=x=>typeof x==='string'&&x.length>0&&x.length<256&&!/[\p{Cc}\p{Cf}]/u.test(x)&&x.trim()===x;
const pinOf=(p,n)=>p.pins.find(x=>x.number===n)?.net;
const roleKey=(r)=>JSON.stringify([r.uid,r.slot]);
const sorted=x=>Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b)));
// Limited ideal RC fixture: exact two-passive topology, named three distinct
// nets; no MOSFETs, sources, connectors or other loads are silently ignored.
export function rcProjection(snapshot,circuit){
  assertSnapshot(snapshot);
  if(snapshot.issues.length||!fields(circuit,['resistor','capacitor','minHz','maxHz'])||
     ![circuit.resistor,circuit.capacitor].every(r=>fields(r,['uid','slot','inputPin','outputPin'])&&named(r.uid)&&typeof r.slot==='string'&&named(r.inputPin)&&named(r.outputPin)&&r.inputPin!==r.outputPin)||
     !finite(circuit.minHz)||!finite(circuit.maxHz)||circuit.minHz<1||circuit.maxHz<=circuit.minHz||circuit.maxHz>10000)throw Error('unsupported circuit contract');
  const rows=snapshot.pages.flatMap(page=>page.parts.map(part=>({part,schematic:page.schematic})));
  if(rows.length!==2||roleKey(circuit.resistor)===roleKey(circuit.capacitor))throw Error('unsupported circuit topology');
  const r=rows.find(x=>roleKey(x.part)===roleKey(circuit.resistor)),c=rows.find(x=>roleKey(x.part)===roleKey(circuit.capacitor));
  if(!r||!c||r.schematic!==c.schematic||r.part.pins.length!==2||c.part.pins.length!==2||!/^R\d+$/.test(r.part.ref)||!/^C\d+$/.test(c.part.ref))throw Error('RC part identity or pins missing');
  const input=pinOf(r.part,circuit.resistor.inputPin),out=pinOf(r.part,circuit.resistor.outputPin),capOut=pinOf(c.part,circuit.capacitor.inputPin),ground=pinOf(c.part,circuit.capacitor.outputPin);
  if(![input,out,ground].every(named)||out!==capOut||new Set([input,out,ground]).size!==3)throw Error('RC connection incomplete');
  const rr=Number(normalizeQuantity('resistor',r.part.value)),cc=Number(normalizeQuantity('capacitor',c.part.value));
  if(!finite(rr)||!finite(cc)||rr<1||rr>1e7||cc<1e-12||cc>1e-2)throw Error('unsupported RC nominal value');
  const projected={ohms:rr,farads:cc,topology:{input,out,ground},minHz:circuit.minHz,maxHz:circuit.maxHz};
  return {...projected,sha256:hash(projected)};
}
// Any PCB source difference must be deliberately approved by exact candidate
// SHA map; a geometry delta is not an implicit permission from a schematic ECO.
function pcbState(e){
  if(!fields(e,['projectSha256','boards'])||!hex(e.projectSha256)||!Array.isArray(e.boards)||!e.boards.length)throw Error('missing PCB evidence');
  const map={};
  for(const b of e.boards){if(!fields(b,['uuid','sha256','nativeDrc','netlistSha256','componentCount','lineCount'])||!(/^([a-f0-9]{16,64})$/i.test(b.uuid))||!hex(b.sha256)||Object.hasOwn(map,b.uuid)||!hex(b.netlistSha256)||![true,false,null].includes(b.nativeDrc)||!Number.isSafeInteger(b.componentCount)||b.componentCount<1||!Number.isSafeInteger(b.lineCount)||b.lineCount<1)throw Error('invalid PCB evidence');map[b.uuid]=b.sha256;}
  return sorted(map);
}
export function evaluate({base,candidate,basePcb,candidatePcb,policy,simulation,mode='replay',mappingVerified=false}){
  const intent=reviewActive(base,candidate,policy.intent);
  const gates=[{id:'intent',status:intent.status,detail:'V4 UID / authorized values / topology'}];
  let before,after;
  try{
    before=pcbState(basePcb);after=pcbState(candidatePcb);
    if(basePcb.projectSha256!==base.rawSha256||candidatePcb.projectSha256!==candidate.rawSha256||policy.baseProjectSha256!==base.rawSha256)throw Error('PCB evidence is not tied to the sampled project');
    if(!fields(policy,['schemaVersion','confirmed','baseProjectSha256','intent','approvedPcb','circuit'])||policy.schemaVersion!==5||policy.confirmed!==true||!object(policy.approvedPcb)||Object.values(policy.approvedPcb).some(x=>!hex(x)))throw Error('unconfirmed V5 policy');
    const allowed=sorted({...before,...policy.approvedPcb});
    if(Object.keys(before).join()!==Object.keys(after).join()||Object.keys(policy.approvedPcb).some(k=>!Object.hasOwn(before,k))||JSON.stringify(after)!==JSON.stringify(allowed))gates.push({id:'pcb',status:'block',detail:'PCB change not in exact approved source map'});
    else gates.push({id:'pcb',status:'pass',detail:'PCB source matches approved change map'});
    gates.push({id:'drc',status:candidatePcb.boards.some(b=>b.nativeDrc===false)?'block':candidatePcb.boards.every(b=>b.nativeDrc===true)?'pass':'review',detail:'native PCB DRC booleans; incomplete is not pass'});
  }catch(e){gates.push({id:'pcb',status:'review',detail:String(e.message)});gates.push({id:'drc',status:'review',detail:'no verified board evidence'});}
  try{
    const model=rcProjection(candidate,policy.circuit);
    if(!fields(simulation,['modelSha256','engine','version','samples','cutoffHz'])||simulation.modelSha256!==model.sha256||simulation.engine!=='ngspice'||!named(simulation.version)||!Number.isSafeInteger(simulation.samples)||simulation.samples<100||!finite(simulation.cutoffHz)||simulation.cutoffHz<=0)throw Error('simulation missing or bound to different model');
    gates.push({id:'function',status:simulation.cutoffHz>=model.minHz&&simulation.cutoffHz<=model.maxHz?'pass':'block',detail:`ideal RC cutoff ${simulation.cutoffHz.toFixed(3)} Hz; target ${model.minHz}–${model.maxHz} Hz`});
  }catch(e){gates.push({id:'function',status:'review',detail:String(e.message)});}
  // Stored data can never prove fresh capture. Only the CLI's direct path uses
  // mode native; no replay returns a full project release PASS.
  if(mode==='native'&&mappingVerified!==true)gates.push({id:'mapping',status:'review',detail:'native PCB netlist identity mapping not independently verified'});
  if(mode!=='native')gates.push({id:'provenance',status:'review',detail:'replay / synthetic fixture; live evidence not established'});
  const status=gates.some(g=>g.status==='block')?'block':gates.some(g=>g.status==='review')?'review':'pass';
  return {version:'5.0.0-lab.1',status,mode,scope:'ideal RC functional contract only; not product safety, DFM or physical test',intent,gates,simulation:simulation??null,decision:status==='pass'?'eligible-for-human-review':'hold-candidate-original-unchanged'};
}
