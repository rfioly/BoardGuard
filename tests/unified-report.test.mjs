import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,existsSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";

const a="a".repeat(64), b="b".repeat(64), policy="c".repeat(64);
const pair={baseSha256:a,candidateSha256:b};
const review={schemaVersion:1,status:"pass",evidence:"eda",inputs:{mode:"review",policySha256:policy,...pair},
 coverage:{expectedPages:["page"],comparedPages:["page"],bom:"checked"}, devices:{coverage:"checked",pageLabels:{page:"电源页 & 控制"}},
 findings:[{type:"target-met",severity:"info",page:"page",ref:"R3",field:"value",message:"已核对参数"}]};
const pins={schemaVersion:1,status:"block",source:"eda",inputs:{mode:"check-pins",...pair},
 coverage:{requested:1,checked:1},evidence:[{ref:"R1",pin:"1"}],
 findings:[{code:"pin-connectivity-changed",severity:"block",message:"对端变化",ref:"R1",pin:"1"}]};
const drc={schemaVersion:1,status:"block",source:"eda.sch_Drc.check",scope:"schematic",strict:true,...pair,
 counts:{added:1,existing:0,resolved:0},added:[{fingerprint:policy,type:"warn",rule:"CHECKFLOATPIN",refs:["R2"],locations:[{sheet:"page",designator:"R2"}]}],existing:[],resolved:[]};
function verify(t,r=review,p=pins,d=drc) {
 const path=mkdtempSync(join(tmpdir(),"unified-boardguard-"));t.after(()=>rmSync(path,{recursive:true,force:true}));
 const out=join(path,"index.html"), args=["scripts/unified-report.mjs","--out",out];
 for(const [key,v] of [["review",r],["pins",p],["drc",d]]) {
  if(v===null)continue;
  const filename=join(path,key+".json"); writeFileSync(filename,JSON.stringify(v));args.push("--"+key,filename);
 }
 const cli=()=>spawnSync(process.execPath,args,{encoding:"utf8",timeout:10000});
 const result=cli(), html=existsSync(out)?readFileSync(out,"utf8"):null;
 return {result,html,cli,output:()=>readFileSync(out,"utf8")};
}
const section=(html,n)=>html.match(new RegExp("<h2>"+n+"\\.[^]*?</section>"))?.[0]??"";
test("unified report gives all four scoped lanes, escapes labels, writes once",t=>{
 const {result,html,cli,output}=verify(t);
 assert.equal(result.status,0,result.stderr);
 for(const n of [1,2,3,4])assert.match(section(html,n),/已核对/);
 assert.match(section(html,3),/拦截/);
 assert.match(section(html,4),/新增 1，存量 0，消失 0/);
 assert.match(section(html,4),/电源页 &amp; 控制 \(page\) \/ R2/);
 assert.match(html,/不签发授权/);
 assert.match(html,/default-src 'none'/);
 assert.equal(cli().status,3);
 assert.equal(output(),html);
});
test("reversed pin and mismatching DRC evidence never contributes its details or signals",t=>{
 const {result,html}=verify(t,review,{...pins,inputs:{mode:"check-pins",baseSha256:b,candidateSha256:a}}, {...drc,candidateSha256:policy});
 assert.equal(result.status,0,result.stderr);
 for(const n of [3,4])assert.match(section(html,n),/证据不足/);
 assert.doesNotMatch(html,/对端变化|CHECKFLOATPIN/);
});
test("optional absent report isn't checked; contradiction and source mixing are insufficient",t=>{
 const res=verify(t,{...review,evidence:"fixture",coverage:{...review.coverage,bom:"not-checked"},devices:undefined},null,drc);
 assert.equal(res.result.status,0,res.result.stderr);
 assert.match(section(res.html,2),/未运行/);
 assert.match(section(res.html,3),/未运行/);
 assert.match(section(res.html,4),/证据不足/);
 const bad=verify(t,review,pins,{...drc,counts:{added:0,existing:0,resolved:0}});
 assert.match(section(bad.html,4),/证据不足/);
});
test("missing review pair is not silently assumed; incomplete source is never checked",t=>{
 const fail=verify(t,{...review,inputs:{...review.inputs,baseSha256:""}});
 assert.equal(fail.result.status,3);
 assert.equal(fail.html,null);
 const r={...review,status:"review",coverage:{...review.coverage,comparedPages:[]}};
 const incomplete=verify(t,r,{...pins,status:"review",coverage:{requested:1,checked:0},evidence:[]},null);
 assert.match(section(incomplete.html,1),/证据不足/);
 assert.match(section(incomplete.html,3),/证据不足/);
});
