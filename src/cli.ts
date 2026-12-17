import { createHash } from "node:crypto";
import { decodeUtf8, parseStrictJson } from "./strict-json.ts";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { review } from "./review.ts";
import { renderReport } from "./report.ts";
import { diffSnapshots } from "./diff.ts";

import { isBom } from "./bom.ts";

const help = [
  "node src/cli.ts drc --project X.eprj3 --lceda ABS_EXE --out NEW_DIR",
  "node src/cli.ts model-input --base base.json --request request.txt --out NEW_DIR",
  "node src/cli.ts draft --base base.json --request request.txt --model-output output.json --out NEW_DIR",
  "node src/cli.ts confirm-draft --base base.json --draft draft.json --reviewed-sha256 DIGEST --confirm yes --out NEW_DIR",
  "node src/cli.ts capture-pins --project project.eprj3 --lceda /absolute/path/lceda-pro --out new-pin-snapshot-dir",
  "node src/cli.ts check-pins --base base-pins.json --candidate candidate-pins.json --policy pin-policy.json --out new-pin-report-dir",
  "node src/cli.ts capture --project project.eprj3 --lceda /absolute/path/lceda-pro --out new-snapshot-dir",
  "node src/cli.ts review --base base.eprj3 --candidate candidate.eprj3 --policy policy.json --lceda /absolute/path/lceda-pro --out new-report-dir",
  "node src/cli.ts replay --base base.json --candidate candidate.json --policy policy.json --out new-report-dir",
].join("\n");

const flags = {
  drc: ["--project","--lceda","--out"],
  "model-input": ["--base","--request","--out"],
  draft: ["--base","--request","--model-output","--out"],
  "confirm-draft": ["--base","--draft","--reviewed-sha256","--confirm","--out"],
  "capture-pins": ["--project","--lceda","--out"],
  "check-pins": ["--base","--candidate","--policy","--out"],
  capture: ["--project","--lceda","--out"],
  review: ["--base","--candidate","--policy","--lceda","--out"],
  replay: ["--base","--candidate","--policy","--out"],
} as const;

type Obj = Record<string, unknown>;
const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const id = (x: unknown): x is string => typeof x === "string" && x.trim() === x && x.length > 0 && x.length < 256 && !/[\p{Cc}\p{Cf}]/u.test(x);
const hash = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const assert = (ok: unknown, why: string) => { if (!ok) throw new Error(why); };
function obj(x: unknown, keys: string[], label: string): Obj {
  if (!isObject(x)) throw new Error(label + " 应为 JSON 对象");
  assert(Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k)), label + " 缺少字段或包含未知字段");
  return x;
}
function arr(x: unknown, label: string): unknown[] {
  if (!Array.isArray(x)) throw new Error(label + " 应为数组");
  return x;
}
function snapshot(x: unknown, label: string): void {
  const s = obj(x, ["schemaVersion","source","sha256","expectedPages","pages"], label);
  assert((s.schemaVersion === 1 || s.schemaVersion === 2) && (s.source === "fixture" || s.source === "eda") && hash(s.sha256), label + "：版本、来源或摘要不合法");
  assert(arr(s.expectedPages,label+".expectedPages").every(id), label + "：图页清单不合法");
  for (const x of arr(s.pages,label+".pages")) {
    const p = obj(x,["id","components"],"图页");
    assert(id(p.id),"图页 ID 不合法");
    for (const y of arr(p.components,"components")) {
      const c = obj(y,s.schemaVersion === 2 ? ["ref","kind","value","bom"] : ["ref","kind","value"],"器件");
      if (s.schemaVersion === 2) assert(isBom(c.bom),"器件 BOM 字段缺失、类型错误或包含未知字段");
      assert(id(c.ref) && id(c.kind) && typeof c.value === "string" && c.value.length <= 2048, "器件位号、类型或参数不合法");
    }
  }
}
function policy(x: unknown): void {
  const p = obj(x,["schemaVersion","baseSha256","confirmed","required","allow"],"授权");
  assert(p.schemaVersion === 1 && hash(p.baseSha256) && typeof p.confirmed === "boolean","授权版本、基线摘要或确认标记不合法");
  for (const name of ["required","allow"]) {
    for (const x of arr(p[name],"授权 "+name)) {
      const keys = ["page","ref","field",...(name === "required" ? ["from","to"] : [])];
      const i = obj(x, keys, "授权条目");
      assert(id(i.page) && id(i.ref) && i.field === "value","授权图页、器件或字段不合法");
      if (name === "required") assert(id(i.from) && id(i.to),"授权前后值不能为空");
    }
  }
}
async function main(argv: string[]) {
  if (argv.length === 0 || argv[0] === "--help") { console.log(help); return; }
  const [mode, ...args] = argv;
  if (!Object.hasOwn(flags,mode)) throw new Error(help);
  const expected: readonly string[] = flags[mode as keyof typeof flags];
  const opts = new Map<string,string>();
  for (let i=0;i<args.length;i+=2) {
    const k=args[i],v=args[i+1];
    assert(expected.includes(k) && !!v && !opts.has(k),"参数无效或重复");
    opts.set(k,v);
  }
  assert(opts.size === expected.length,help);
  const at = (p:string) => opts.get(p)!;
  const readInput = async (p:string) => { const bytes=await readFile(at(p)); assert(bytes.length<=16_000_000,"输入文件超过 16 MB"); return bytes; };
  const get = async (p:string) => parseStrictJson(await readInput(p));
  let base: any, candidate: any, auth: any;
  let policySha256: string | undefined;
  const getPolicyWithDigest = async () => {
    const bytes = await readInput("--policy");
    const parsed = parseStrictJson(bytes);
    policy(parsed);
    policySha256 = createHash("sha256").update(bytes).digest("hex");
    return parsed;
  };
  const out = at("--out");
  const writeJson = (name:string, value:unknown)=>writeFile(join(out,name),JSON.stringify(value,null,2)+"\n",{flag:"wx"});
  if (mode === "model-input" || mode === "draft" || mode === "confirm-draft") {
    const assist=await import("./assist.ts");
    base=await get("--base");
    snapshot(base,"基线");
    if (mode === "confirm-draft") {
      const candidateDraft=await get("--draft");
      assert(at("--confirm")==="yes","仅在人工查看草稿后使用 --confirm yes");
      const confirmed=assist.confirmDraft(base,candidateDraft,at("--reviewed-sha256"),true);
      policy(confirmed.policy);
      await mkdir(out,{recursive:false});
      await writeJson("policy.json",confirmed.policy);
      await writeJson("confirmation.json",confirmed.record);
      console.log(join(out,"policy.json"));
      return;
    }
    const buff = await readFile(at("--request"));
    assert(buff.length <= 16384,"改版请求文件过大");
    const request = decodeUtf8(buff).trim();
    const payload = mode === "model-input" ? assist.prepareModelInput(base,request) :
      assist.prepareDraft(base,request,await get("--model-output"));
    const file = mode==="model-input" ? "model-input.json" : "draft.json";
    await mkdir(out,{recursive:false});
    await writeJson(file,payload);
    if (mode==="draft") {
      const draft = payload as Awaited<ReturnType<typeof assist.prepareDraft>>;
      process.exitCode = draft.status === "clarify" ? 2 : 0;
      console.log(draft.status+" "+join(out,file));
    } else console.log(join(out,file));
    return;
  }
  if (mode === "check-pins") {
    const {compareProtectedPins} = await import("./pins.ts");
    const {renderPinReport} = await import("./pin-report.ts");
    [base,candidate,auth] = await Promise.all([get("--base"),get("--candidate"),get("--policy")]);
    const result = compareProtectedPins(base,candidate,auth);
    const inputs = {mode,baseSha256:hash(base?.sha256)?base.sha256:null,candidateSha256:hash(candidate?.sha256)?candidate.sha256:null};
    const html = renderPinReport(result, inputs);
    await mkdir(out,{recursive:false});
    await writeFile(join(out,"report.html"),html,{flag:"wx"});
    await writeFile(join(out,"pin-result.json"),JSON.stringify({...result,inputs},null,2)+"\n",{flag:"wx"});
    console.log(result.status+" "+join(out,"report.html"));
    process.exitCode={pass:0,block:1,review:2}[result.status];
    return;
  }
  if (mode === "replay") {
    [base,candidate,auth] = await Promise.all([get("--base"),get("--candidate"),getPolicyWithDigest()]);
  } else {
    if (mode === "review") auth = await getPolicyWithDigest();
    const exe = at("--lceda");
    assert(isAbsolute(exe) && /^lceda-pro(?:\.exe)?$/i.test(basename(exe)),"请指定官方 lceda-pro 可执行文件的绝对路径");
    const files = mode === "capture" || mode === "capture-pins" || mode === "drc" ? [at("--project")] : [at("--base"),at("--candidate")];
    const outputParent = await realpath(dirname(resolve(out)));
    for (const file of files) {
      const root = dirname(await realpath(file));
      const trail = relative(root,outputParent);
      assert(isAbsolute(trail) || trail === ".." || trail.startsWith(".."+sep),"输出文件夹不得置于原始工程目录内");
    }
    const adapter = await import("./eda.ts");
    if (mode === "drc") {
      const drc=await adapter.collectEdaDrc(files[0],exe);
      await mkdir(out,{recursive:false});
      await writeJson("drc.json",drc);
      console.log(drc.status+" "+join(out,"drc.json"));
      process.exitCode=drc.status==="error"?3:drc.status==="unavailable"?2:0;
      return;
    }
    if (mode === "capture-pins") {
      const pinData=await adapter.collectEdaPins(files[0],exe);
      assert(pinData?.source === "eda" && pinData.complete === true && hash(pinData.sha256),"未获得完整单页 EDA 引脚证据");
      await mkdir(out,{recursive:false});
      await writeFile(join(out,"pins.json"),JSON.stringify(pinData,null,2)+"\n",{flag:"wx"});
      console.log(join(out,"pins.json"));
      return;
    }
    const {collectEda} = adapter;
    base = await collectEda(files[0],exe);
    snapshot(base,"基线");
    assert(base.source === "eda","真实采集未返回 EDA 证据");
    if (mode === "capture") {
      await mkdir(out,{recursive:false});
      await writeFile(join(out,"snapshot.json"),JSON.stringify(base,null,2)+"\n",{flag:"wx"});
      console.log(join(out,"snapshot.json"));
      return;
    }
    candidate = await collectEda(files[1],exe);
    assert(candidate.source === "eda","真实采集未返回 EDA 证据");
  }
  snapshot(base,"基线"); snapshot(candidate,"候选");
  if (!policySha256) throw new Error("未获得本次验收授权文件摘要");
  const result = review(base,candidate,auth);
  const inputs = { mode, baseSha256:base.sha256, candidateSha256:candidate.sha256, policySha256 };
  const authorization = { confirmed:auth.confirmed, baseSha256:auth.baseSha256, required:auth.required, allow:auth.allow };
  const html = renderReport(result, { live: mode === "review", digests:[inputs.baseSha256,inputs.candidateSha256],
    authorization:{...authorization,sha256:policySha256} });
  await mkdir(out,{recursive:false});
  await writeFile(join(out,"report.html"),html,{flag:"wx"});
  await writeJson("result.json",{...result,inputs,authorization});
  await writeJson("diff.json",diffSnapshots(base,candidate));
  console.log(result.status+" "+join(out,"report.html"));
  process.exitCode = {pass:0,block:1,review:2}[result.status];
}
main(process.argv.slice(2)).catch(e=>{console.error("BoardGuard 错误: "+(e instanceof Error ? e.message : String(e)));process.exitCode=3;});
