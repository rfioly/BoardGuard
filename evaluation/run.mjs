// Black box: no src imports. Node >=24, no packages, EDA, credentials or network.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { encode, inputs, sha } from './fixtures.mjs';
import { cases } from './truth.mjs';

const root = resolve(import.meta.dirname,'..');
const put = (path,text) => writeFileSync(path,text,{flag:'wx'});
const get = path => readFileSync(path,'utf8');
const digest = path => sha(readFileSync(path));
const json = path => JSON.parse(get(path));
const codes = {pass:0,block:1,review:2,error:3};
const point = ({ref,pin}) => ref+'.'+pin;
const points = peers => peers.map(point).sort();
const neighbors = info => ({net:info.net,peers:points(info.peers)});
const order = entries => [...entries].sort((a,b) => a.type.localeCompare(b.type) || (a.ref??'').localeCompare(b.ref??''));
const strip = ({message,...item}) => item;

function validate(result,t,mode,dir,exit) {
  const pins = mode === 'check-pins';
  assert.equal(exit,codes[result.status]);
  assert.equal(result.status,pins?t.pin:t.value);
  assert.equal(result.schemaVersion,1);
  assert.equal(pins?result.source:result.evidence,'fixture');
  assert.equal(result.inputs.mode,mode);
  assert.equal(result.inputs.baseSha256,digest(join(dir,'source-a.json')));
  assert.equal(result.inputs.candidateSha256,digest(join(dir,'source-b.json')));
  if (!pins) {
    assert.deepEqual(order(result.findings.map(strip)),order(t.findings));
    assert.deepEqual(result.coverage,{expectedPages:[t.page],comparedPages:t.value==='review'?[]:[t.page],pins:'not-checked',bom:'not-checked'});
  } else if (t.pin === 'review') {
    assert.deepEqual(result.coverage,{requested:1,checked:0});
    assert.deepEqual(result.findings.map(strip),[{code:t.pins.code,severity:'review'}]);
    assert.deepEqual(result.evidence,[]);
  } else {
    assert.deepEqual(result.coverage,{requested:1,checked:1});
    assert.equal(result.evidence.length,1);
    const [p] = result.evidence;
    assert.deepEqual({
      anchor:point(p),before:neighbors(p.before),after:neighbors(p.after),
      removed:points(p.removed),added:points(p.added),
    },t.pins);
    assert.deepEqual(result.findings.map(strip),t.pin==='block'?
      [{code:'pin-connectivity-changed',severity:'block',ref:p.ref,pin:p.pin}]:[]);
  }
}

// A raw delta is independent of policy. In particular, a missed target can
// have no delta at all. The required end value is not itself a measured value.
function verifyDiff(diff,t,inputs) {
  const changes = [], gaps = [];
  for (const f of t.findings) {
    const {page,ref,field,before,after,type} = f;
    if (type==='missing-page') gaps.push({page,reason:'missing-or-ambiguous-page'});
    else if (type==='uncertain-identity') gaps.push(
      {page,reason:'uncertain-part-identities'},{page,ref,reason:'part-identity'});
    else if (type==='removed') changes.push({page,ref,field,change:'removed',before:'resistor'});
    else if (before !== after) changes.push({
      page,ref,field,before,after,change:type==='equivalent'?'equivalent':'modified',
    });
  }
  changes.sort((a,b) => a.ref<b.ref?-1:a.ref>b.ref?1:0);
  assert.deepEqual(diff,{
    schemaVersion:1,mode:'semantic-diff',source:'fixture',
    baseSha256:inputs.baseSha256,candidateSha256:inputs.candidateSha256,
    coverage:{expectedPages:[t.page],checkedPages:gaps.length?[]:[t.page],pins:'not-checked',bom:'not-checked'},
    changes,gaps,
  });
}

function run(folder,mode,t) {
  const pins = mode === 'check-pins';
  const dest = pins?'pins':'values';
  const suffix = pins?'-pins.json':'.json';
  const args = [join(root,'src','cli.ts'),mode,'--base','base'+suffix,'--candidate','candidate'+suffix,
    '--policy','policy'+suffix,'--out',dest];
  const start = performance.now();
  const proc = spawnSync(process.execPath,args,{cwd:folder,encoding:'utf8',timeout:30_000});
  const ms = +(performance.now()-start).toFixed(2);
  const r = {exit:proc.status,ms,status:'error',objects:[],issues:[]};
  const report = join(folder,dest,'report.html');
  const delta = join(folder,dest,'diff.json');
  const file = join(folder,dest,pins?'pin-result.json':'result.json');
  try {
    if (proc.error) throw proc.error;
    if (proc.stderr) put(join(folder,dest+'-stderr.txt'),proc.stderr);
    if (t.status === 'error') {
      assert.equal(proc.status,3);
      assert.match(proc.stderr,/BoardGuard/);
      assert(!existsSync(file) && !existsSync(report) && !existsSync(delta));
    } else {
      const result = json(file);
      r.status = result.status;
      r.objects = result.findings.map(f => pins ? [f.code,f.ref,f.pin].filter(Boolean).join(':')
                                               : [f.type,f.page,f.ref].filter(Boolean).join(':'));
      r.resultSha256 = digest(file);
      assert(get(report).length>0);
      validate(result,t,mode,folder,proc.status);
      if (!pins) {
        r.diffSha256 = digest(delta);
        verifyDiff(json(delta),t,result.inputs);
      }
    }
  } catch (err) {
    r.issues.push(String(err.message).replaceAll(folder,'<case>').slice(0,1800));
  }
  return r;
}

const csv = (columns,records) => '\uFEFF'+[columns,...records].map(row =>
  row.map(v => '"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n';

const sourceHash = () => sha(encode(readdirSync(join(root,'src')).sort()
  .filter(k => k.endsWith('.ts') && !k.endsWith('.test.ts'))
  .map(k => [k,digest(join(root,'src',k))])));

function prepare(out) {
  const index = cases.map(c => {
    const dir = join(out,c.id);
    mkdirSync(dir);
    const files = inputs(c.design,c.mutation,c.rule);
    const hashes = {};
    for (const [name,text] of Object.entries(files)) {
      put(join(dir,name),text);
      hashes[name] = sha(text);
    }
    return {...c,hashes};
  });
  const entry = id => index.find(c => c.id===id).hashes;
  const twin = ({'policy.json':policy,...other}) => other;
  assert.deepEqual(twin(entry('T1-P')),twin(entry('T1-Q')));
  assert.deepEqual(twin(entry('T3')),twin(entry('Q-unchanged-R2')));
  assert.deepEqual(json(join(out,'T1-Q','policy.json')).required,[
    {page:'Main',ref:'R1',field:'value',from:'1kΩ',to:'2kΩ'},
    {page:'Main',ref:'R2',field:'value',from:'10kΩ',to:'4.7kΩ'},
  ]);
  assert.equal(entry('T2')['base.json'],entry('T2')['candidate.json']);
  assert.equal(entry('T1-P')['policy.json'],entry('T3')['policy.json']);
  assert.equal(entry('Q-wrong-R2')['policy.json'],entry('T1-Q')['policy.json']);
  assert.equal(new Set(index.map(c => c.hashes['source-a.json'])).size,6);
  for (const key of ['H1','H2','H3','H4']) {
    const set = index.filter(c => c.design===key);
    assert.equal(new Set(set.map(c => c.hashes['source-b.json'])).size,6);
    assert.deepEqual(set.map(c => c.expected.status).sort(),['block','block','block','pass','pass','review']);
  }
  const text = encode(index);
  put(join(out,'truth.json'),text);
  const fingerprint = sha(text);
  put(join(out,'truth.sha256'),fingerprint+'  truth.json\n');
  const human = index.filter(c => c.split==='held').flatMap(c => ['native','native-diff']
    .map(method => [c.id,method,'NOT_RUN','','','','','','']));
  put(join(out,'manual-template.csv'),csv(['id','method','run','decision','objects','seconds','miss','false_block','notes'],human));
  return fingerprint;
}

function assess(out,c) {
  const folder = join(out,c.id);
  const v = run(folder,'replay',c.expected);
  const p = c.expected.pin === 'skip' ? {exit:null,ms:null,status:'skip',objects:[],issues:[]} :
    run(folder,'check-pins',c.expected);
  const status = ['error','block','review','pass'].find(k => [v.status,p.status].includes(k));
  for (const [name,text] of Object.entries(inputs(c.design,c.mutation,c.rule))) {
    if (!existsSync(join(folder,name)) || get(join(folder,name))!==text) v.issues.push('Modified input: '+name);
  }
  const pDiff = join(out,'T1-P','values','diff.json');
  if (c.id === 'T1-Q' && (!existsSync(pDiff) || v.diffSha256 !== digest(pDiff))) {
    v.issues.push('P and Q unexpectedly produced different raw deltas');
  }
  const issues = [...v.issues,...p.issues];
  if (status !== c.expected.status) issues.push('combined verdict mismatch');
  // Do not classify a crash on a compliant case as a miss or a valid block.
  return {id:c.id,split:c.split,mutation:c.mutation,expected:c.expected.status,actual:status,
    match:issues.length===0,miss:c.expected.status==='block' && status==='pass',
    gapPass:c.expected.status==='review' && status==='pass',
    falseBlock:c.expected.status==='pass' && status==='block',values:v,pins:p};
}

function main() {
  if (process.argv.length > 3) throw Error('Usage: node evaluation/run.mjs [new-output-dir]');
  const out = process.argv[2]?resolve(process.argv[2]):mkdtempSync(join(tmpdir(),'boardguard-v2-'));
  if (process.argv[2]) mkdirSync(out);
  console.log('Output:',out);
  const hash = prepare(out);
  const lock = get(join(import.meta.dirname,'truth.sha256')).trim().split(/\s+/)[0];
  assert.equal(hash,lock,'Input or expected truth changed; review before updating lock');
  const src = sourceHash();
  const startedUtc = new Date().toISOString();
  const rows = cases.map(c => assess(out,c));
  const held = rows.filter(r => r.split==='held');
  const count = (expected,actual) => held.filter(r => r.expected===expected && r.actual===actual).length;
  const sum = key => +held.reduce((total,r) => total+r[key].ms,0).toFixed(2);
  const scores = {
    held:held.length,compliantPassed:count('pass','pass'),noncompliantBlocked:count('block','block'),
    gapReviewed:count('review','review'),misses:count('block','pass'),gapPassed:count('review','pass'),
    falseBlocks:count('pass','block'),heldExact:held.filter(r => r.match).length,
    heldReviews:held.filter(r => r.actual==='review').length,heldErrors:held.filter(r => r.actual==='error').length,
    devExact:rows.filter(r => r.match && r.split==='dev').length,
    heldValueWallMs:sum('values'),heldPinWallMs:sum('pins'),
  };
  const metadata = {
    dataset:'synthetic-fixture-v1',truthSha256:hash,srcSha256:src,
    startedUtc,node:process.version,platform:process.platform,arch:process.arch,
    measurements:'sequential CLI wall ms including startup and reports; no EDA or human timing',
    unchangedSource:src===sourceHash(),humanReview:'NOT_RUN',
  };
  put(join(out,'results.json'),encode({metadata,scores,rows}));
  put(join(out,'results.csv'),csv(
    ['id','split','mutation','truth','actual','match','miss','gap_pass','false_block','value_result','pin_result',
     'value_exit','pin_exit','value_ms','pin_ms','value_objects','pin_objects'],
    rows.map(r => [r.id,r.split,r.mutation,r.expected,r.actual,r.match,r.miss,r.gapPass,r.falseBlock,
      r.values.status,r.pins.status,r.values.exit,r.pins.exit,r.values.ms,r.pins.ms,
      r.values.objects.join(';'),r.pins.objects.join(';')]),
  ));
  console.log('Synthetic only, not a human blind evaluation:',scores);
  for (const r of rows.filter(r => !r.match)) console.error(r.id,r.values.issues,r.pins.issues);
  if (!metadata.unchangedSource) console.error('Source changed during evaluation. Rerun before accepting results.');
  if (rows.some(r => !r.match) || !metadata.unchangedSource) process.exitCode = 1;
}

main();
