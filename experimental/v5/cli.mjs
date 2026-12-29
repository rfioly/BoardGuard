import {readFile,writeFile,mkdir,lstat,realpath} from 'node:fs/promises';
import {resolve,dirname,relative,isAbsolute,join} from 'node:path';
import {parseStrictJson} from '../../src/strict-json.ts';
import {collectV5} from './native.mjs';
import {rcProjection,evaluate} from './core.mjs';
import {simulateRC} from './simulate.mjs';
const get=async f=>parseStrictJson(await readFile(f));
const [mode,...args]=process.argv.slice(2);
const usage='node experimental/v5/cli.mjs capture --project FILE.eprj3 --lceda ABS_EXE --out NEW_DIR\nnode experimental/v5/cli.mjs review --base FILE.eprj3 --candidate FILE.eprj3 --policy FILE.json --lceda ABS_EXE --python ABS_PYTHON --out NEW_DIR\nThe experimental version is read-only and never approves manufacture.';
const req={capture:['--project','--lceda','--out'],review:['--base','--candidate','--policy','--lceda','--python','--out']}[mode];
try {
 if(!mode||mode==='--help'){console.log(usage);process.exit(0);}
 if(!req||args.length!==2*req.length)throw Error(usage);
 const opts=new Map();for(let i=0;i<args.length;i+=2){if(!req.includes(args[i])||opts.has(args[i])||!args[i+1])throw Error(usage);opts.set(args[i],args[i+1]);}
 const at=k=>opts.get(k);const out=resolve(at('--out'));
 const parent=await realpath(dirname(out)); const actual=join(parent,out.split(/[\\/]/).at(-1));
 const inputs=mode==='capture'?[at('--project')]:[at('--base'),at('--candidate')];
 for(const f of inputs){const dir=dirname(await realpath(f)),rel=relative(dir,actual);if(rel===''||!isAbsolute(rel)&&!rel.startsWith('..'+(process.platform==='win32'?'\\':'/'))&&rel!=='..')throw Error('output must be outside source project');}
 try{await lstat(actual);throw Error('output exists');}catch(e){if(e.code!=='ENOENT')throw e;}
 const save=async(name,x)=>writeFile(join(actual,name),JSON.stringify(x,null,2)+'\n',{flag:'wx'});
 if(mode==='capture'){
  const captured=await collectV5(at('--project'),at('--lceda'));await mkdir(actual);await save('capture.json',captured);console.log('captured; native format mapping pending');process.exitCode=2;
 }else{
  const policy=await get(at('--policy'));
  const base=await collectV5(at('--base'),at('--lceda'));const candidate=await collectV5(at('--candidate'),at('--lceda'));
  let simulation=null;try{simulation=simulateRC(rcProjection(candidate.snapshot,policy.circuit),at('--python'));}catch{}
  const result=evaluate({base:base.snapshot,candidate:candidate.snapshot,basePcb:base.pcb,candidatePcb:candidate.pcb,policy,simulation,mode:'native',mappingVerified:candidate.mappingVerified});
  await mkdir(actual);await save('base.json',base);await save('candidate.json',candidate);await save('policy.json',policy);await save('result.json',result);
  console.log(result.status+' - see result.json');process.exitCode={pass:0,block:1,review:2}[result.status];
 }
}catch(err){console.error('V5: '+err.message);process.exitCode=2;}
