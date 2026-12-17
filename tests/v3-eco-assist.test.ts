import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { confirmEcoDraft, prepareEcoDraft, prepareEcoModelInput } from "../src/eco-assist.ts";
import { prepareDraft } from "../src/assist.ts";
import { review } from "../src/review.ts";

const json=(n:string)=>JSON.parse(readFileSync(new URL("../examples/"+n+".json",import.meta.url),"utf8"));
const base=json("base");
const sha=(x:string)=>createHash("sha256").update(x,"utf8").digest("hex");
const span=(s:string,text:string,at=0)=>{
  const start=s.indexOf(text,at); assert.ok(start>=0,text);
  return {start,end:start+text.length,text};
};
const source="🛠️ 改版背景：需要降低噪声。\r\n量产前，请把 P1 上的 R1 阻值调至 2 kΩ（已和硬件同事讨论）。\r\n其他器件保持不变。\r\n";
const model=(s:string,edits:unknown[],questions:string[]=[])=>({
  schemaVersion:1,mode:"eco-extract",baseSha256:base.sha256,requestSha256:sha(s),edits,questions,
});
const edit=(s:string,page="P1",ref="R1",to="2 kΩ",anchor?:string,from?:string)=>({
  page,ref:span(s,ref),to:span(s,to),
  ...(anchor?{pageAnchor:span(s,anchor)}:{}),...(from?{from:span(s,from)}:{}),
});

test("free-form ECO offsets are exact through CRLF and supplementary characters",()=>{
 const snap=structuredClone(base);
 snap.pages[0].components[1].value="unrelated fixture data";
 const input=prepareEcoModelInput(snap,source);
 assert.equal(input.request,source);
 assert.equal(input.requestSha256,sha(source));
 assert.deepEqual(input.candidates,[{ref:span(source,"R1"),matches:[{page:"P1",from:"1kΩ"}]}]);
 assert.ok(!JSON.stringify(input).includes("unrelated fixture"));
 const proposal=model(source,[edit(source,"P1","R1","2 kΩ","P1")]);
 assert.throws(()=>prepareDraft(base,source,proposal)); // legacy remains single-line
 const draft=prepareEcoDraft(base,source,proposal);
 assert.equal(draft.status,"ready");
 assert.equal(draft.confirmed,false);
 assert.deepEqual(draft.required,[{page:"P1",ref:"R1",field:"value",from:"1kΩ",to:"2 kΩ"}]);
 assert.equal(draft.evidence[0].excerpt.text,"量产前，请把 P1 上的 R1 阻值调至 2 kΩ（已和硬件同事讨论）");
 assert.match(draft.notices[0],/不代表正确理解/);
 assert.equal("allow" in draft,false);
 const confirmed=confirmEcoDraft(base,draft,draft.reviewSha256,true);
 assert.deepEqual(confirmed.policy.allow,[]);
 assert.equal(confirmed.record.method,"explicit-eco-review");
 assert.equal(confirmed.record.requestSha256,sha(source));
 assert.equal(review(base,json("pass"),confirmed.policy).status,"pass");
 assert.equal(review(base,json("extra-r2"),confirmed.policy).status,"block");
});

test("two values on separate lines are grounded independently, with optional exact original value",()=>{
 const s="ECO-0107：电源校准\n将 R1 由 1000Ω 调到 2 kΩ。\n接下来轮到主回路，R2 的新值设为 12kΩ.";
 const p=model(s,[edit(s,"P1","R1","2 kΩ",undefined,"1000Ω"),edit(s,"P2","R2","12kΩ")]);
 const draft=prepareEcoDraft(base,s,p);
 assert.equal(draft.status,"ready");
 assert.deepEqual(draft.required.map(v=>[v.ref,v.from,v.to]),[["R1","1kΩ","2 kΩ"],["R2","10kΩ","12kΩ"]]);
 assert.equal(prepareEcoDraft(base,s,model(s,[edit(s)])).status,"clarify"); // original source amount was not accounted for
});

test("cross-page duplicate ref needs an exact unique title or page ID",()=>{
 const snap=structuredClone(base);
 snap.schemaVersion=3;
 snap.pages[0].title="电源";
 snap.pages[1].title="接口";
 snap.pages[1].components.push(structuredClone(snap.pages[0].components[0]));
 let s="今天复核时，请调高 R1：目标为 2 kΩ。";
 assert.equal(prepareEcoDraft(snap,s,model(s,[edit(s)])).status,"clarify");
 s="请在电源页把 R1 调至 2 kΩ。";
 assert.equal(prepareEcoDraft(snap,s,model(s,[edit(s,"P1","R1","2 kΩ","电源")])).status,"ready");
 snap.pages[1].title="电源";
 assert.equal(prepareEcoDraft(snap,s,model(s,[edit(s,"P1","R1","2 kΩ","电源")])).status,"clarify");
 snap.pages[1].title="电源一";
 s="请在电源一页把 R1 调至 2 kΩ。";
 assert.equal(prepareEcoDraft(snap,s,model(s,[edit(s,"P1","R1","2 kΩ","电源")])).status,"clarify");
 s="改动只落在 P1 上：R1 调到 2 kΩ。";
 assert.equal(prepareEcoDraft(snap,s,model(s,[edit(s,"P1","R1","2 kΩ","P1")])).status,"ready");
});

test("conditions, numerical alternatives, cross-sentence spans and ambiguous targets clarify",()=>{
 for(const s of [
   "如果噪声变差，就把 R1 调到 2 kΩ。",
   "不要把 R1 调到 2 kΩ。",
   "R1 不从 1kΩ 改为 2 kΩ。",
   "R1 需要调到 2 kΩ？",
   "以下不要执行：\n把 R1 调到 2 kΩ。",
   "把 R1 改到 2 kΩ 或 3 kΩ。",
   "把 R1 调到 2 kΩ，并记录原阻值 4kΩ。",
   "R1 待调整。额外预留 2 kΩ。",
   "将 R10 调到 2 kΩ。",
   "将 P2 的 R1 调到 2 kΩ。",
   "R1 现有记录 2 kΩ。",
 ]) {
  const draft=prepareEcoDraft(base,s,model(s,[edit(s)]));
  assert.equal(draft.status,"clarify",s);
  assert.deepEqual(draft.required,[]);
  assert.deepEqual(draft.evidence,[]);
  assert.throws(()=>confirmEcoDraft(base,draft,draft.reviewSha256,true));
 }
 assert.equal(prepareEcoDraft(base,source,model(source,[edit(source)],["需要核实图纸"])).status,"clarify");
});

test("foreign scope, detached request, inaccurate evidence and confirmation drift are not accepted",()=>{
 const p=model(source,[edit(source)]);
 assert.equal(prepareEcoDraft(base,source,p).status,"ready");
 assert.throws(()=>prepareEcoDraft(base,source.replaceAll("\r",""),p));
 const proposal=structuredClone(p) as ReturnType<typeof model> & {allow?:unknown};
 proposal.allow=[];
 assert.throws(()=>prepareEcoDraft(base,source,proposal));
 const made=edit(source);
 made.ref.end++;
 assert.equal(prepareEcoDraft(base,source,model(source,[made])).status,"clarify");
 const d=prepareEcoDraft(base,source,p);
 assert.throws(()=>confirmEcoDraft(base,d,d.reviewSha256,false));
 assert.throws(()=>confirmEcoDraft(base,d,"b".repeat(64),true));
 assert.throws(()=>confirmEcoDraft(base,{...d,request:source.trim()},d.reviewSha256,true));
 assert.throws(()=>confirmEcoDraft(base,{...d,evidence:[{...d.evidence[0],excerpt:{...d.evidence[0].excerpt,text:"不同片段"}}]},d.reviewSha256,true));
 const changed=structuredClone(base);
 changed.pages[1].components[0].value="20kΩ";
 assert.throws(()=>confirmEcoDraft(changed,d,d.reviewSha256,true));
 changed.pages.pop();
 assert.equal(prepareEcoDraft(changed,source,p).status,"clarify");
});
