import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { parseStrictJson } from "../src/strict-json.ts";
import { collectEda } from "../src/eda.ts";

const cli = fileURLToPath(new URL("../src/cli.ts",import.meta.url));
const fixture = (f:string) => fileURLToPath(new URL("../examples/"+f, import.meta.url));
const read = (f:string) => readFileSync(fixture(f),"utf8");
function work(t:TestContext) {
  const dir = mkdtempSync(join(tmpdir(),"bg-strict-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const input = join(dir,"input.json"), out = join(dir,"out");
  function reject(data:string|Buffer, args:string[], why = /重复字段/) {
    writeFileSync(input,data);
    const r = spawnSync(process.execPath,[cli,...args,"--out",out],
      {encoding:"utf8",cwd:dir,timeout:15_000});
    assert.equal(r.status,3,r.stderr||String(r.error));
    assert.match(r.stderr,why);
    assert.equal(existsSync(out),false);
  }
  return {dir,input,reject};
}

test("strict JSON: preserve escaped text, BOM, sibling keys, numbers and nested structures",()=>{
  const s = JSON.stringify({s:'}]", "confirmed": true\\', '"': [{p:1}, {p:[false, null, {p:"✈"}]}], "a\\":-1e-20});
  assert.deepEqual(parseStrictJson(Buffer.from("\uFEFF"+s+"\r\n")),JSON.parse(s));
  assert.deepEqual(parseStrictJson('{"__proto__":null,"toString":1}'),JSON.parse('{"__proto__":null,"toString":1}'));
});

test("strict JSON: decoded names, not source spellings; syntax errors remain errors",()=>{
  for(const s of ['{"A":1,"\\u0041" \t\r\n:1}', '[{"\\uD83D\\uDE00":0,"😀":1}]',
                  '{"a\\"b":1,"a\\u0022b":1}', '{"__proto__":1,"__proto__":1}']) {
    assert.throws(()=>parseStrictJson(s),/重复字段/);
  }
  for(const s of ['{"x":}', '{"a":1,}', '"\\q"', "[] true", '"unterminated', '["secret" 1]']) {
    assert.throws(()=>parseStrictJson(s),/^Error: JSON 格式无效$/);
  }
  assert.throws(()=>parseStrictJson("[".repeat(257)+"]".repeat(257)),/嵌套/);
});

test("replay CLI: repeated authorization names in either order, escaped or nested ⇒ 3, no report",t=>{
  const {input,reject} = work(t);
  const args = ["replay","--base",fixture("base.json"),"--candidate",fixture("pass.json"),"--policy",input];
  const p = read("policy.json");
  for (const pair of ['"confirmed":false,"confirmed":true','"confirmed":true,"confirmed":false',
                      '"confirmed":true,"confirmed":true','"confir\\u006ded":true,"confirmed":true']) {
    reject(p.replace(/"confirmed"\s*:\s*true/,pair),args);
  }
  reject(p.replace('"to":','"to":"2kΩ","to":'),args);
  reject(p.replace('"allow":','"allow":[],"allow":'),args);
  reject(Buffer.concat([Buffer.from('{"'),Buffer.from([255]),Buffer.from('":true}')]),args,/UTF-8/);
});

test("review and check-pins CLI: refuse ambiguous policies before EDA launch or report creation",t=>{
  const {input,reject} = work(t);
  const bad = (name:string)=>read(name).replace('"confirmed":','"confirmed":true,"confirmed":');
  reject(bad("policy.json"),["review","--base","unused","--candidate","unused","--policy",input,"--lceda","unused"]);
  reject(bad("pins/policy.json"),["check-pins","--base",fixture("pins/base.json"),
    "--candidate",fixture("pins/rename.json"),"--policy",input]);
});

test("CLI: reject ambiguous snapshot, external model output and reviewed draft",t=>{
  const {input,reject} = work(t);
  const base = ["--base",fixture("base.json")];
  reject(read("pass.json").replace('"value":','"value":"2kΩ","value":'),
    ["replay", ...base, "--candidate",input,"--policy",fixture("policy.json")]);
  reject(read("assist/model.fixture.json").replace('"ref":','"ref":"R1","ref":'),
    ["draft",...base,"--request",fixture("assist/request.txt"),"--model-output",input]);
  reject('{"confirmed":false,"confirmed":false}',
    ["confirm-draft",...base,"--draft",input,"--reviewed-sha256","a".repeat(64),"--confirm","yes"]);
});

test("simulated EDA: reject repeated manifest keys before doctor, repeated bridge keys before open",async t=>{
  const {dir} = work(t);
  const entry = join(dir,"test.eprj3");
  const manifest = '{"profile":{"sheets":{"p":{"uuid":"p","schematic_uuid":"s"}},"schematics":{"s":{"uuid":"s"}}}}';
  const calls:string[]=[];
  async function run(args:string[]) {
    calls.push(args[0]);
    return '{"ok":true,"ok":true,"value":{"connected":true,"versionMatch":true,"resultChannel":true,"bridgeVersion":"4"}}';
  }
  writeFileSync(entry,manifest.replace('"sheets":','"sheets":{},"sheets":'));
  await assert.rejects(collectEda(entry,"simulated",run));
  assert.deepEqual(calls,[]);
  writeFileSync(entry,manifest);
  await assert.rejects(collectEda(entry,"simulated",run),/无效 JSON/);
  assert.deepEqual(calls,["doctor"]);
});
