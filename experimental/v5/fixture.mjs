import { makePolicy } from '../../src/v4-core.ts';
import {hash} from './core.mjs';
const uidR='rc-resistor',uidC='rc-capacitor',board='1234567890abcdef';
export function fixture(r='1kΩ',c='1uF'){
 const make=(uid,ref,value,nets)=>({uid,slot:'',ref,primitive:'part-'+ref,device:'fixture-only-'+ref,value,bom:{addIntoBom:true,manufacturer:'',manufacturerId:'',supplier:'',supplierId:''},attributes:{valuePresent:true,addIntoPcb:true,footprint:'fixture-only'},pins:nets.map((net,i)=>({number:String(i+1),net}))});
 const snapshot={schemaVersion:4,project:'synthetic-rc-fixture',issues:[],pages:[{id:'rc-sheet',title:'RC fixture',schematic:'rc-schematic',parts:[make(uidR,'R1',r,['VIN','OUT']),make(uidC,'C1',c,['OUT','GND'])]}]};
 return {...snapshot,rawSha256:hash(snapshot)};
}
export const schematicContract=()=>({resistor:{uid:uidR,slot:'',inputPin:'1',outputPin:'2'},capacitor:{uid:uidC,slot:'',inputPin:'1',outputPin:'2'},minHz:70,maxHz:90});
export const policyFor=base=>({schemaVersion:5,confirmed:true,baseProjectSha256:base.rawSha256,intent:{...makePolicy(base),confirmed:true,required:[{uid:uidR,slot:'',from:'1kΩ',to:'2kΩ'}]},approvedPcb:{},circuit:schematicContract()});
// Only used to exercise gate logic; NOT an EDA native DRC or PCB file receipt.
export const fakePcb=(s,drc=null,sha256=hash('synthetic PCB bytes'))=>({projectSha256:s.rawSha256,boards:[{uuid:board,sha256,nativeDrc:drc,netlistSha256:hash('synthetic netlist'),componentCount:2,lineCount:3}]});
