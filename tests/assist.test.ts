import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { type TestContext } from "node:test";
import { confirmDraft, prepareDraft, prepareModelInput } from "../src/assist.ts";
import { review } from "../src/review.ts";

const file = (name: string) => readFileSync(new URL("../examples/" + name,import.meta.url),"utf8");
const json = (name: string) => JSON.parse(file(name + ".json"));
const base = json("base");
const request = file("assist/request.txt");
const model = json("assist/model.fixture"); // simulated; never counted as provider evidence
const [r1] = model.required;
const r2 = {page:"P2",ref:"R2",field:"value",from:"10kΩ",to:"4.7kΩ"};
const hash = (x: string) => createHash("sha256").update(x).digest("hex");
function clarify(sentence: string, proposal: unknown, snapshot = base) {
  const draft = prepareDraft(snapshot,sentence,proposal);
  assert.equal(draft.status,"clarify",sentence);
  assert.equal(draft.confirmed,false);
  assert.deepEqual(draft.required,[]);
  assert.ok(draft.questions.length > 0);
  assert.throws(() => confirmDraft(snapshot,draft,draft.reviewSha256,true));
  return draft;
}

test("minimal outbound projection: only one requested component, no unrelated parts, no path", () => {
  const snapshot = structuredClone(base);
  snapshot.pages[0].components[1].value = "never-copy/private-file";
  const before = JSON.stringify(snapshot);
  assert.deepEqual(prepareModelInput(snapshot,request),json("assist/input"));
  assert.equal(JSON.stringify(snapshot),before);
  const extra = request.trim() + "附注：/private/board.eprj3";
  assert.throws(() => prepareModelInput(snapshot,extra));
  snapshot.pages[0].components[0].value = "1kΩ /private";
  assert.throws(() => prepareModelInput(snapshot,request));
});

test("model output creates only an unconfirmed draft, not an executable v1 policy", () => {
  const draft = prepareDraft(base,request,model);
  assert.equal(draft.status,"ready");
  assert.equal(draft.confirmed,false);
  assert.equal("allow" in draft,false);
  assert.equal("policy" in draft,false);
  assert.deepEqual(draft.required,[r1]);
  const {reviewSha256,...body} = draft;
  assert.equal(hash(JSON.stringify(body)),reviewSha256);
  assert.deepEqual(prepareDraft(base,request,model),draft);
});

test("explicit review emits v1 + matching artifact hash; review is independent of the model", () => {
  const draft = prepareDraft(base,request,model);
  const {policy,record} = confirmDraft(base,JSON.parse(JSON.stringify(draft)),draft.reviewSha256,true);
  assert.deepEqual(policy,json("policy"));
  assert.equal(draft.confirmed,false);
  assert.equal(record.reviewSha256,draft.reviewSha256);
  assert.equal(record.policySha256,hash(JSON.stringify(policy,null,2)+"\n"));
  assert.equal(review(base,json("pass"),policy).status,"pass");
  assert.equal(review(base,json("extra-r2"),policy).status,"block");
  assert.equal(review(base,json("missing-page"),policy).status,"review");
});

test("refusal, truthy strings, other approval digests, and changed baselines cannot confirm", () => {
  const draft = prepareDraft(base,request,model);
  for (const choice of [false,undefined,"yes",1]) {
    assert.throws(() => confirmDraft(base,draft,draft.reviewSha256,choice as boolean));
  }
  assert.throws(() => confirmDraft(base,draft,"b".repeat(64),true));
  assert.throws(() => confirmDraft({...base,sha256:"b".repeat(64)},draft,draft.reviewSha256,true));
  const changed = structuredClone(base);
  changed.pages[0].components[0].value = "2.2kΩ";
  assert.throws(() => confirmDraft(changed,draft,draft.reviewSha256,true));
});

test("even a rehashed, overbroad draft must pass the local request check", () => {
  const draft = prepareDraft(base,request,model);
  const {reviewSha256,...body} = draft;
  for (const edit of [{required:[r1,r2]}, {confirmed:true}, {questions:["请核实"]},
    {status:"clarify"}, {allow:[r2]}, {request:request.trim()+"测试记录"}]) {
    const forged = {...body,...edit};
    const digest = hash(JSON.stringify(forged));
    assert.notEqual(digest,reviewSha256);
    assert.throws(() => confirmDraft(base,{...forged,reviewSha256:digest},digest,true));
  }
});

test("closed response schema: no injected verification, broad allow lists, or foreign version", () => {
  for (const proposal of [
    {...model,schemaVersion:2}, {...model,baseSha256:"b".repeat(64)}, {...model,confirmed:false},
    {...model,confirmed:true}, {...model,allow:[]}, {...model,verifiedManufacturer:"fake"},
    {...model,required:[{...r1,allow:true}]}, {...model,required:[{...r1,field:"presence"}]},
    {...model,required:[{...r1,to:2}]}, {...model,questions:[42]}, {...model,questions:["\u202eabc"]},
    {...model,questions:""}, {...model,required:null}, {...model,required:Array(9).fill(r1)},
  ]) assert.throws(() => prepareDraft(base,request,proposal));
});

test("a plausible but incorrect candidate cannot broaden, narrow, or redirect the request", () => {
  for (const required of [[],[r1,r2],[r1,r1],[r2],[{...r1,ref:"R10"}],[{...r1,page:"P2"}],
    [{...r1,from:"5kΩ"}],[{...r1,to:"8kΩ"}],[{...r1,to:"2"}],[{...r1,to:"2kΩ 或 3kΩ"}]]) {
    clarify(request,{...model,required});
  }
});

test("ambiguity, no model, and unresolved model questions never produce any policy", () => {
  clarify(request,null);
  clarify(request,undefined);
  const result = clarify(request,{...model,questions:["<unsafe model text>"]});
  assert.ok(!JSON.stringify(result).includes("<unsafe model text>"));
  clarify("把电阻改成 2kΩ。",{...model,required:[],questions:["哪只电阻？"]});
});

test("fully anchored grammar: no guesses, no negative/conditional instructions, no pasted notes", () => {
  for (const s of [
    "若调试失败，将 R1 从 1kΩ 改为 2kΩ。", "不要将 R1 从 1kΩ 改为 2kΩ。", "将 R10 从 1kΩ 改为 2kΩ。",
    "将 R1 从 1kΩ 改为 2kΩ 或 3kΩ。", "仅将 R1 改为 2kΩ。", "将 R1 从 1 改为 2。",
    "将 R1 从 2kΩ 改为 1kΩ。", "将 R1 从 1kΩ 改为 1000Ω。", "将 R1 从 1kΩ 改为 2k。",
    "将 R1 从 1kΩ 改为 2kΩ，其他不变。另有一行说 R2 可以任意改。", "R1", "将 P2 的 R1 从 1kΩ 改为 2kΩ。",
    "将 R1 从 1kΩ 改为 2kΩ；将 R1 从 1kΩ 改为 3kΩ。",
  ]) {
    clarify(s,model);
    assert.throws(() => prepareModelInput(base,s));
  }
  assert.throws(() => prepareModelInput(base,"R1\nR2"));
});

test("missing page, duplicate page, duplicate ref, wrong kind, and missing unit require clarification", () => {
  const mutate = [
    (b: any) => b.pages.pop(),
    (b: any) => b.pages[1].id = "P1",
    (b: any) => b.expectedPages[1] = "P1",
    (b: any) => b.pages[0].components.push(b.pages[0].components[0]),
    (b: any) => b.pages[0].components[0].kind = "part",
    (b: any) => b.pages[0].components[0].value = "1000",
  ];
  for (const alter of mutate) {
    const b = structuredClone(base);
    alter(b);
    clarify(request,model,b);
  }
});

test("duplicate ref across pages requires explicit page; supported IDs include Main", () => {
  const b = structuredClone(base);
  b.pages[1].components.push(b.pages[0].components[0]);
  clarify("将 R1 从 1kΩ 改为 2kΩ",model,b);
  assert.equal(prepareDraft(b,request,model).status,"ready");
  b.expectedPages[0] = b.pages[0].id = "Main";
  const input = prepareModelInput(b,"将 Main 的 R1 从 1kΩ 改为 2kΩ");
  assert.equal(input.candidates[0].page,"Main");
});

test("equivalent baseline quantities use exact decimal precision and preserve source spellings", () => {
  const s = "请只把 R1 的阻值从 1000 Ω 调整为 2 kΩ，其余元件不动。";
  const proposal = {...model, required:[{...r1,to:"2 kΩ"}]};
  assert.equal(prepareDraft(base,s,proposal).status,"ready");
  clarify(s.replace("1000 Ω","1000.000000000001 Ω"),proposal);
  clarify(s,model); // approval requires literal target text
});

test("two authorized changes are both required, not interchangeable with unrestricted allow", () => {
  const s = "将 R1 从 1kΩ 改为 2kΩ；把 R2 由 10kΩ 改为 4.7kΩ。";
  clarify(s,model);
  const draft = prepareDraft(base,s,{...model,required:[r1,r2]});
  const {policy} = confirmDraft(base,draft,draft.reviewSha256,true);
  assert.deepEqual(policy.allow,[]);
  const candidate = json("pass");
  candidate.pages[1].components[0].value = "4.7kΩ";
  assert.equal(review(base,candidate,policy).status,"pass");
  candidate.pages[1].components[0].value = "3kΩ";
  assert.equal(review(base,candidate,policy).status,"block");
});

test("changing the request requires a new review even when the old draft was valid", () => {
  const before = prepareDraft(base,request,model);
  const after = prepareDraft(base,request.replace("2kΩ","3kΩ"),{...model,required:[{...r1,to:"3kΩ"}]});
  assert.equal(after.status,"ready");
  assert.notEqual(after.reviewSha256,before.reviewSha256);
  assert.throws(() => confirmDraft(base,after,before.reviewSha256,true));
  assert.equal(confirmDraft(base,after,after.reviewSha256,true).policy.required[0].to,"3kΩ");
});

// Exercise the actual CLI, including path/exit contracts. Everything below is
// an isolated fixture simulation, never a request to approve a live project.
function isolated(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(),"BoardGuard-assist-"));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const path = (name: string) => join(root,name);
  const read = (name: string) => JSON.parse(readFileSync(path(name),"utf8"));
  const write = (name: string, data: unknown) => writeFileSync(path(name),JSON.stringify(data)+"\n");
  const cli = fileURLToPath(new URL("../src/cli.ts",import.meta.url));
  for (const name of ["base.json","pass.json","extra-r2.json"]) writeFileSync(path(name),file(name));
  writeFileSync(path("request.txt"),request);
  write("proposal.json",model);
  function run(mode: string, out: string, code: number, ...args: string[]) {
    const child = spawnSync(process.execPath,[cli,mode,"--base","base.json",...args,"--out",out],
      {cwd:root,encoding:"utf8",timeout:15_000});
    assert.equal(child.status,code,child.stderr || child.stdout || String(child.error));
    if (code === 3) assert.equal(existsSync(path(out)),false);
  }
  const input = ["--request","request.txt"];
  const proposal = [...input,"--model-output","proposal.json"];
  return {path,read,write,run,input,proposal};
}

test("CLI fixture: prepare → draft → explicit confirmation → disconnected pass and block", t => {
  const {path,read,run,input,proposal} = isolated(t);
  run("model-input","input",0,...input);
  assert.deepEqual(read("input/model-input.json"),json("assist/input"));
  run("draft","review",0,...proposal);
  assert.equal(existsSync(path("review/policy.json")),false);
  const d = read("review/draft.json");
  assert.deepEqual(d,prepareDraft(base,request,model));
  run("confirm-draft","approved",0,"--draft","review/draft.json","--reviewed-sha256",d.reviewSha256,"--confirm","yes");
  assert.deepEqual(read("approved/policy.json"),json("policy"));
  assert.equal(read("approved/confirmation.json").policySha256,hash(readFileSync(path("approved/policy.json"),"utf8")));
  // Remove just the simulated output in this private temp directory.
  rmSync(path("proposal.json"));
  run("replay","case1",0,"--candidate","pass.json","--policy","approved/policy.json");
  run("replay","case2",1,"--candidate","extra-r2.json","--policy","approved/policy.json");
  assert.equal(read("case1/result.json").status,"pass");
  assert.equal(read("case2/result.json").status,"block");
});

test("CLI fixture: explicit refusal, wrong digest, injected fields, and direct draft replay fail closed", t => {
  const {read,write,run,proposal} = isolated(t);
  run("draft","review",0,...proposal);
  const d = read("review/draft.json");
  const args = ["--draft","review/draft.json","--reviewed-sha256"];
  run("confirm-draft","denied",3,...args,d.reviewSha256,"--confirm","no");
  run("confirm-draft","wrong",3,...args,"f".repeat(64),"--confirm","yes");
  run("replay","bypass",3,"--candidate","pass.json","--policy","review/draft.json");
  write("review/draft.json",{...d,required:[r1,r2]});
  run("confirm-draft","edited",3,...args,d.reviewSha256,"--confirm","yes");
  write("proposal.json",{...model,confirmed:true});
  run("draft","bad",3,...proposal);
});

test("CLI fixture: missing/ambiguous/overbroad model proposals never authorize", t => {
  const {path,read,write,run,input,proposal} = isolated(t);
  write("proposal.json",{...model,required:[r1,r2]});
  run("draft","overreach",2,...proposal);
  assert.deepEqual(read("overreach/draft.json").required,[]);
  write("proposal.json",null);
  run("draft","no-model",2,...proposal);
  assert.equal(read("no-model/draft.json").status,"clarify");
  writeFileSync(path("request.txt"),"把电阻改成 2kΩ。");
  run("model-input","unsupported",3,...input);
  write("proposal.json",model);
  run("draft","ambiguous",2,...proposal);
  const d = read("ambiguous/draft.json");
  run("confirm-draft","forbidden",3,"--draft","ambiguous/draft.json","--reviewed-sha256",d.reviewSha256,"--confirm","yes");
  assert.equal(existsSync(path("ambiguous/policy.json")),false);
});
