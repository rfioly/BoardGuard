import assert from "node:assert/strict";
import test from "node:test";
import { review } from "./review.ts";

type Snapshot = Parameters<typeof review>[0];
type Policy = Parameters<typeof review>[2];
function project(parts: [string, string, string][]) {
  const base: Snapshot = {
    schemaVersion:1, source:"fixture", sha256:"1".repeat(64),
    expectedPages:parts.map(([page]) => page),
    pages:parts.map(([id, ref, value]) => ({id, components:[{ref, kind:"resistor", value}]})),
  };
  const policy: Policy = {
    schemaVersion:1, baseSha256:base.sha256, confirmed:true, required:[], allow:[],
  };
  const next = structuredClone(base);
  next.sha256 = "2".repeat(64);
  return {base, next, policy};
}

test("授权用图页、位号二元组精确定位，不拼接分隔符，也不继承对象属性", () => {
  const {base, next, policy} = project([["A/B","C","1k"], ["A","B/C","1k"], ["__proto__","constructor","1k"]]);
  policy.allow.push({page:"A/B", ref:"C", field:"value"});
  for (const page of next.pages) page.components[0].value = "2k";
  const result = review(base, next, policy);
  assert.deepEqual(result.findings.filter(f => f.severity === "block").map(f => f.page), ["A","__proto__"]);
});

test("缺页不能隐藏重复的必改规则；无效授权仍展示其他图页的实际改动", () => {
  const {base, next, policy} = project([["A","R1","1k"],["B","R2","10k"]]);
  const rule = {page:"A", ref:"R1", field:"value" as const, from:"1k", to:"2k"};
  policy.required.push(rule, {...rule, to:"3k"});
  next.pages.shift();
  next.pages[0].components[0].value = "8k";
  const result = review(base, next, policy);
  assert.equal(result.status, "review");
  assert.ok(result.findings.some(f => f.type === "duplicate-target"));
  assert.ok(result.findings.some(f => f.ref === "R2" && f.before === "10k" && f.after === "8k" && f.severity === "review"));
});

test("阻值精确到十进制末位，前导零、尾零及零欧姆不改变判定", () => {
  const {base, next, policy} = project([["A","R1","0"], ["B","R2","0.01Ω"]]);
  policy.required.push({page:"A", ref:"R1", field:"value", from:"0.00 kΩ", to:"9007199254740993Ω"});
  next.pages[0].components[0].value = "009007199254740.9930 K Ohms";
  next.pages[1].components[0].value = "10mΩ";
  assert.equal(review(base, next, policy).status, "pass");
  next.pages[0].components[0].value = "9007199254740992";
  assert.equal(review(base, next, policy).status, "block");
});

test("只对完整阻值做等价判定，未知表示不能截断后放行", () => {
  const {base, next, policy} = project([["A","R1","2000"]]);
  for (const text of ["2k 5%", "2e3", "2000 Ω/1W", "2\nkΩ", "2000\u200bΩ"]) {
    next.pages[0].components[0].value = text;
    assert.equal(review(base, next, policy).status, "review", text);
  }
  next.pages[0].components[0].value = "2K0";
  assert.equal(review(base, next, policy).status, "pass");
});

test("候选删件或漏页仍须检查基线前提，不用失效的授权判定违规", () => {
  const {base, next, policy} = project([["A","R1","1k"],["B","R2","10k"]]);
  policy.required.push({page:"A", ref:"R1", field:"value", from:"7k", to:"2k"});
  next.pages[1].components[0].value = "3k";
  next.pages[0].components = [];
  for (const candidate of [next, {...next, pages:next.pages.slice(1)}]) {
    const result = review(base, candidate, policy);
    assert.equal(result.status, "review");
    assert.ok(result.findings.some(f => f.type === "from-mismatch" && f.before === "1k"));
    assert.ok(result.findings.some(f => f.ref === "R2" && f.after === "3k"));
  }
});

test("same real full-project digest cannot prove contradictory snapshots", () => {
  const sha256 = "a".repeat(64);
  const base = {schemaVersion:1 as const,source:"eda" as const,sha256,expectedPages:["P"],pages:[{id:"P",components:[{ref:"R1",kind:"resistor",value:"1k"}]}]};
  const candidate = structuredClone(base);
  candidate.pages[0].components[0].value = "2k";
  const p = {schemaVersion:1 as const,baseSha256:sha256,confirmed:true,allow:[],required:[{page:"P",ref:"R1",field:"value" as const,from:"1k",to:"2k"}]};
  const r = review(base,candidate,p);
  assert.equal(r.status,"review");
  assert.ok(r.findings.some(x=>x.type==="inconsistent-same-digest"));
});

test("absent Value on a captured resistor needs review, not a clean pass", () => {
  const sha256="a".repeat(64);
  const a={schemaVersion:1 as const,source:"eda" as const,sha256,expectedPages:["P"],pages:[{id:"P",components:[{ref:"R1",kind:"resistor",value:""}]}]};
  const r=review(a,structuredClone(a),{schemaVersion:1,baseSha256:sha256,confirmed:true,allow:[],required:[]});
  assert.equal(r.status,"review");
  assert.ok(r.findings.some(x=>x.type==="missing-value"));
});
