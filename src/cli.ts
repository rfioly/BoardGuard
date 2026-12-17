import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { review } from "./review.ts";
import { renderReport } from "./report.ts";

const help = "node src/cli.ts replay --base base.json --candidate candidate.json --policy policy.json --out new-output-folder";

type Obj = Record<string, unknown>;
const isObject = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const id = (x: unknown): x is string => typeof x === "string" && x.trim() === x && x.length > 0 && x.length < 256;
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
  assert(s.schemaVersion === 1 && (s.source === "fixture" || s.source === "eda") && hash(s.sha256), label + "：版本、来源或摘要不合法");
  assert(arr(s.expectedPages,label+".expectedPages").every(id), label + "：图页清单不合法");
  for (const x of arr(s.pages,label+".pages")) {
    const p = obj(x,["id","components"],"图页");
    assert(id(p.id),"图页 ID 不合法");
    for (const y of arr(p.components,"components")) {
      const c = obj(y,["ref","kind","value"],"器件");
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
  assert(mode === "replay","当前版本只有快照回放，尚未验证真实接入");
  const opts = new Map<string,string>();
  for (let i=0;i<args.length;i+=2) {
    const k=args[i],v=args[i+1];
    assert(["--base","--candidate","--policy","--out"].includes(k) && !!v && !opts.has(k),"参数无效或重复");
    opts.set(k,v);
  }
  assert(opts.size === 4,help);
  const get = async (p:string) => { const bytes=await readFile(opts.get(p)!); assert(bytes.length<=16_000_000,"输入文件超过 16 MB"); return JSON.parse(bytes.toString("utf8")); };
  const [base,candidate,auth] = await Promise.all([get("--base"),get("--candidate"),get("--policy")]);
  snapshot(base,"基线"); snapshot(candidate,"候选"); policy(auth);
  const result = review(base,candidate,auth);
  const html = renderReport(result);
  const out = opts.get("--out")!;
  await mkdir(out,{recursive:false});
  await writeFile(join(out,"report.html"),html,{flag:"wx"});
  await writeFile(join(out,"result.json"),JSON.stringify(result,null,2)+"\n",{flag:"wx"});
  console.log(result.status+" "+join(out,"report.html"));
  process.exitCode = {pass:0,block:1,review:2}[result.status];
}
main(process.argv.slice(2)).catch(e=>{console.error("BoardGuard 错误: "+(e instanceof Error ? e.message : String(e)));process.exitCode=3;});
