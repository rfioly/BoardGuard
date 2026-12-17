import test from "node:test";
import assert from "node:assert/strict";
import {existsSync,mkdtempSync,writeFileSync,mkdirSync,rmSync,readFileSync,realpathSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {reviewBatch} from "../src/review-batch.ts";
import {review} from "../src/review.ts";
import {diffSnapshots} from "../src/diff.ts";

function scenario(t:Parameters<Parameters<typeof test>[1]>[0]){
 const folder=realpathSync(mkdtempSync(join(tmpdir(),"boardguard-batch-tests-")));
 t.after(()=>rmSync(folder,{recursive:true,force:true}));
 const paths=["base","pass","block","review"].map(name=>{
  const root=join(folder,name);mkdirSync(root);return join(root,"layout.eprj3");
 });
 const digests=["a","b","c","d"].map(x=>x.repeat(64));
 const policy=join(folder,"policy.json"), manifest=join(folder,"input.json"), out=join(folder,"report");
 const ids=["pass","block","review"];
 writeFileSync(policy,JSON.stringify({schemaVersion:1,baseSha256:digests[0],confirmed:true,
  required:[{page:"P",ref:"R1",field:"value",from:"1k",to:"2k"}],allow:[]}));
 const spec={schemaVersion:1,candidates:ids.map((id,i)=>({id,project:paths[i+1],policy:"policy.json"}))};
 writeFileSync(manifest,JSON.stringify(spec));
 const args={base:paths[0],manifest,out,exe:"lceda-pro",deviceAware:false};
 const snapshot=(i:number)=>{
  const components=[{ref:"R1",kind:"resistor",value:i?"2k":"1k"},{ref:"R2",kind:"resistor",value:i===2?"7k":"5k"}];
  const bom={addIntoBom:true,manufacturer:"",manufacturerId:"",supplier:"",supplierId:""};
  return {schemaVersion:2 as const,source:"eda" as const,sha256:digests[i],expectedPages:i===3?["P","Q"]:["P"],
   pages:[{id:"P",components:components.map(x=>({...x,bom}))}]};
 };
 const calls:string[]=[];
 const deps={
  identify:async (p:string)=>({source:p,root:dirname(p),sha256:digests[paths.indexOf(p)]}),
  capture:async (p:string)=>{calls.push(p);return snapshot(paths.indexOf(p));},
 };
 const renderer:Parameters<typeof reviewBatch>[1]=(a,b,p,policySha256)=>{
  const r=review(a,b,p);
  return {status:r.status,html:"<p>"+r.status+"</p>",result:{...r,policySha256},diff:diffSnapshots(a,b)};
 };
 return {folder,paths,digests,policy,manifest,out,ids,spec,args,calls,deps,snapshot,renderer};
}

test("batch captures baseline once, preserves all three verdicts and per-case raw hashes",async t=>{
 const x=scenario(t);
 const proof=await reviewBatch(x.args,x.renderer,x.deps);
 assert.deepEqual(x.calls,x.paths);
 assert.equal(proof.nativeCaptures,4);
 assert.equal(proof.baselineCaptures,1);
 assert.equal(proof.status,"block");
 assert.deepEqual(proof.rows.map(r=>r.status),["pass","block","review"]);
 const hash=createHash("sha256").update(readFileSync(x.policy)).digest("hex");
 const final=JSON.parse(readFileSync(join(x.out,"batch.json"),"utf8"));
 assert.deepEqual(final,proof);
 for(const [i,row] of proof.rows.entries()){
  assert.equal(row.policySha256,hash);
  const r=JSON.parse(readFileSync(join(x.out,row.id,"result.json"),"utf8"));
  assert.deepEqual(r,x.renderer(x.snapshot(0),x.snapshot(i+1),JSON.parse(readFileSync(x.policy,"utf8")),hash).result);
 }
});

for(const idx of [0,1])test("changed "+(idx?"former candidate":"baseline")+" invalidates all staged outputs",async t=>{
 const x=scenario(t);
 const old=x.deps.capture;
 x.deps.capture=async p=>{
  const next=await old(p);
  if(p===x.paths[3])x.digests[idx]="f".repeat(64);
  return next;
 };
 await assert.rejects(reviewBatch(x.args,x.renderer,x.deps),/发生变化/);
 assert.equal(existsSync(x.out),false);
});

test("failed capture aborts, malformed policies or aliased project stop before any capture",async t=>{
 const x=scenario(t);
 x.deps.capture=async ()=>{throw Error("capture error");};
 await assert.rejects(reviewBatch(x.args,x.renderer,x.deps),/capture error/);
 assert.equal(existsSync(x.out),false);
 x.spec.candidates[1].project=x.args.base;
 writeFileSync(x.manifest,JSON.stringify(x.spec));
 await assert.rejects(reviewBatch(x.args,x.renderer,x.deps),/互不嵌套/);
 writeFileSync(x.policy,"{}");
 await assert.rejects(reviewBatch(x.args,x.renderer,x.deps),/授权/);
});

test("policy changes after capture prevent reporting; batch CLI exists without touching source",async t=>{
 const x=scenario(t);
 const old=x.deps.capture;
 x.deps.capture=async p=>{
  if(p===x.paths[3])writeFileSync(x.policy,readFileSync(x.policy,"utf8")+"\n");
  return old(p);
 };
 await assert.rejects(reviewBatch(x.args,x.renderer,x.deps),/授权文件变化/);
 assert.equal(existsSync(x.out),false);
 const a=spawnSync(process.execPath,["src/cli.ts","review-batch","--base",x.args.base,
  "--manifest",x.manifest,"--lceda",join(x.folder,"lceda-pro.exe"),"--out",x.out],{encoding:"utf8"});
 assert.equal(a.status,3,a.stderr);
 assert.match(a.stderr,/工程/);
 assert.equal(existsSync(x.out),false);
});
