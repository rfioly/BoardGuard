/** Four-lane offline index. Matching hashes partition evidence; they are not signatures. */
import { open, writeFile } from "node:fs/promises";
import { parseStrictJson } from "../src/strict-json.ts";

const MAX = 16_000_000;
const object = x => x !== null && typeof x === "object" && !Array.isArray(x);
const digest = x => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const pair = x => object(x) && digest(x.baseSha256) && digest(x.candidateSha256)
  ? [x.baseSha256,x.candidateSha256] : null;
const matches = (a,b) => a && b && a.every((v,i)=>v===b[i]);
const statuses = new Set(["pass","block","review"]);
const status = x => object(x) && x.schemaVersion===1 && statuses.has(x.status);
const text = x => typeof x==="string" && x.length <= 2048;
const count = x => Number.isSafeInteger(x) && x >= 0;
const list = (x, f) => Array.isArray(x) && x.every(f);
const checked = (title, summary, rows=[], signal="") => ({title,state:"已核对",summary,rows,signal});
const partial = (title, summary, rows=[], signal="") => ({title,state:"证据不足",summary,rows,signal});
const absent = (title, summary) => ({title,state:"未运行",summary,rows:[],signal:""});
const short = x => x.length>14?x.slice(0,8)+"…"+x.slice(-4):x;
const sourceNames = {eda:"嘉立创 EDA 来源声明",fixture:"合成样例",mixed:"混合来源",unknown:"来源未知"};
const xml = s => String(s).replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,"�")
  .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const sev = {block:"拦截",review:"待复核",info:"记录"};

async function get(path) {
  const f=await open(path,"r");
  try {
    const meta=await f.stat();
    if(!meta.isFile() || meta.size>MAX) throw Error("不是可读取的有限大小 JSON 报告");
    const data=Buffer.allocUnsafe(meta.size+1);
    let len=0;
    while(len<data.length) {
      const {bytesRead}=await f.read(data,len,data.length-len,len);
      if(!bytesRead)break;
      len+=bytesRead;
    }
    if(len!==meta.size)throw Error("读取过程中报告大小改变");
    return parseStrictJson(data.subarray(0,len));
  } finally {await f.close();}
}

const validFinding = f => object(f) && text(f.type) && Object.hasOwn(sev,f.severity) && text(f.message) &&
 ["page","ref","field","before","after","expected"].every(k=>f[k]===undefined||text(f[k]));
function reviewAnchor(raw) {
  if(!status(raw)||!pair(raw.inputs)||!digest(raw.inputs.policySha256)||
     !["review","replay"].includes(raw.inputs.mode)||!["eda","fixture","mixed"].includes(raw.evidence)||
     !list(raw.findings,validFinding)||!object(raw.coverage)||!list(raw.coverage.expectedPages,text)||
     !list(raw.coverage.comparedPages,text)||
     !["not-checked","checked","partial"].includes(raw.coverage.bom??"not-checked")||
     new Set(raw.coverage.expectedPages).size!==raw.coverage.expectedPages.length||
     new Set(raw.coverage.comparedPages).size!==raw.coverage.comparedPages.length||
     !raw.coverage.comparedPages.every(p=>raw.coverage.expectedPages.includes(p))) return null;
  if(raw.status==="pass"&&(raw.evidence==="mixed"||raw.coverage.bom==="partial"||
     raw.findings.some(x=>x.severity!=="info")||!raw.coverage.expectedPages.length||
     raw.coverage.expectedPages.length!==raw.coverage.comparedPages.length))return null;
  if(raw.status==="block"&&!raw.findings.some(x=>x.severity==="block"))return null;
  return pair(raw.inputs);
}
function searchLocation(r,f) {
  const labels=r.devices?.pageLabels;
  const p=f.page && object(labels)&&Object.hasOwn(labels,f.page)&&text(labels[f.page])
    ? labels[f.page]+" ("+short(f.page)+")" : f.page;
  return [p,f.ref,f.field].filter(Boolean).join(" / ");
}
const row=(location,summary)=>({location,summary});
function findings(r,selected) {
  return selected.slice(0,25).map(f=>row(searchLocation(r,f),
    [sev[f.severity],f.message,...(f.before!==undefined||f.after!==undefined?
      ["改前 "+(f.before??"未记录")+" → 改后 "+(f.after??"未记录")]:[]),
     ...(f.expected!==undefined?["预期 "+f.expected]:[])].join(" · ")));
}
function isManufacturing(f) {
  return f.field==="material"||f.field==="bom"||f.field?.startsWith("bom.")||f.field?.startsWith("device.")||
    f.type.startsWith("device-")||f.type.startsWith("bom-")||f.type==="page-device-coverage"||
    f.type==="value-changed-without-part-change";
}
function reviewSections(r) {
  const c=r.coverage, dev=r.devices;
  const mp=r.findings.filter(isManufacturing), op=r.findings.filter(f=>!isManufacturing(f));
  const source=sourceNames[r.evidence], counts=x=>x.length===0?"无该类记录。":`有 ${x.length} 条记录${x.length>25?"（仅展示前 25 条）":""}。`;
  // The top-level parameter result is an important independent verdict;
  // never re-compute a pass from a selected subset of findings.
  const s1=c.expectedPages.length>0&&c.expectedPages.length===c.comparedPages.length&&r.evidence!=="mixed"
    && !op.some(f=>f.severity==="review") && r.status!=="review";
  const c1=(s1?checked:partial)("参数与换料",
    `原参数审查结论：${sev[r.status]??"通过"}。图页 ${c.comparedPages.length}/${c.expectedPages.length}；${source}（${r.inputs.mode}）。${counts(op)}`,
    findings(r,op),r.status==="block"?"拦截":"");
  const cov=object(dev)&&["checked","partial"].includes(dev.coverage)?dev.coverage:"not-checked";
  const bom=c.bom??"not-checked";
  const have=bom!=="not-checked"||cov!=="not-checked";
  const clear=bom==="checked"&&cov==="checked"&&r.evidence!=="mixed"&&!mp.some(f=>f.severity==="review");
  const bl=mp.some(f=>f.severity==="block")?"拦截":"";
  const message=`BOM：${bom==="checked"?"已核对":bom==="partial"?"部分":"未检查"}；器件/封装/入 PCB：${cov==="checked"?"已核对":cov==="partial"?"部分":"未检查"}。${counts(mp)}`;
  const c2=have?(clear?checked:partial)("制造属性",message,findings(r,mp),bl):absent("制造属性",message);
  return [c1,c2];
}
async function additional(path,title,anchor,decoder,review) {
  if(!path)return absent(title,"未提供该项报告；不代表无问题。");
  try {
    const x=await get(path);
    const claim=decoder(x,anchor,review);
    return claim??partial(title,"无有效的同一工程版本证据；未纳入判定。");
  } catch {
    return partial(title,"输入无法读取或不是有效的报告；未纳入判定。");
  }
}
function pinSection(x,a,r) {
  const title="引脚连通性";
  if(!status(x)||!matches(pair(x.inputs),a)||x.inputs.mode!=="check-pins"||
     !["eda","fixture"].includes(x.source)||r.evidence!==x.source||!object(x.coverage)||
     !count(x.coverage.checked)||!count(x.coverage.requested)||x.coverage.checked>x.coverage.requested||
     !list(x.findings,f=>object(f)&&text(f.code)&&text(f.message)&&["block","review"].includes(f.severity)&&
       ["ref","pin"].every(k=>f[k]===undefined||text(f[k])))||
     !list(x.evidence,f=>object(f)&&text(f.ref)&&text(f.pin)))return null;
  const fully=x.source==="eda"||x.source==="fixture";
  const complete=fully&&x.status!=="review"&&x.coverage.checked>0&&x.coverage.checked===x.coverage.requested
    && x.evidence.length===x.coverage.checked;
  const consistent=x.status==="block"?x.findings.some(f=>f.severity==="block"):x.findings.length===0;
  const rows=x.findings.slice(0,25).map(f=>row([f.ref,f.pin].filter(Boolean).join(" / "),f.message));
  return (complete&&consistent?checked:partial)(title,
    `${sourceNames[x.source]}；仅单页、授权保护范围 ${x.coverage.checked}/${x.coverage.requested}，不是整板网表结论。`,
    rows,complete&&consistent&&x.status==="block"?"拦截":"");
}
const issue = f => object(f)&&text(f.rule)&&["warn","error","fatalError"].includes(f.type)&&digest(f.fingerprint)
  && list(f.refs,text) && (f.locations===undefined||list(f.locations,l=>object(l)&&(l.sheet===undefined||text(l.sheet))&&
    (l.designator===undefined||text(l.designator))));
function drcSection(x,a,r) {
  const title="DRC 增量";
  if(!status(x)||!matches(pair(x),a)||r.evidence!=="eda"||x.source!=="eda.sch_Drc.check"||x.scope!=="schematic"||x.strict!==true)return null;
  if(x.status==="review")return partial(title,"DRC 报告同时缺少完整明细或结果不一致，不能判断是否新增。");
  if(!object(x.counts)||!["added","existing","resolved"].every(k=>list(x[k],issue)&&x.counts[k]===x[k].length)||
     (x.status==="block")!==(x.added.length>0))return null;
  const rows=x.added.slice(0,25).map(f=>row(
    (f.locations??[]).map(l=>searchLocation(r,{page:l.sheet,ref:l.designator})).filter(Boolean).join("；")||f.refs.join("、")||"无已确认位置",
    f.type+" / "+f.rule));
  return checked(title,`新增 ${x.counts.added}，存量 ${x.counts.existing}，消失 ${x.counts.resolved}。${x.added.length>25?"仅展示新增前 25 条。":""}存量并非豁免。`,
    rows,x.status==="block"?"拦截":"");
}
function render(a,sections) {
  const html=sections.map((s,i)=>`<section><h2>${i+1}. ${xml(s.title)}</h2><p><b>${xml(s.state)}</b>${s.signal?` · <strong class="block">${xml(s.signal)}</strong>`:""}</p><p>${xml(s.summary)}</p>
    ${s.rows.length?`<ul>${s.rows.map(r=>`<li>${r.location?`<bdi><code>${xml(r.location)}</code></bdi> · `:""}${xml(r.summary)}</li>`).join("")}</ul>`:""}</section>`).join("");
  return `<!doctype html>
<html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>BoardGuard · 离线验收汇总</title>
<style>body{margin:0;background:#f2f5f6;color:#172d36;font:16px/1.6 system-ui,"Microsoft YaHei",sans-serif}main{max-width:950px;margin:auto;padding:24px}section{background:#fff;border:1px solid #ccd8dd;border-radius:12px;padding:12px 18px;margin-top:12px}h1,h2,p{margin:8px 0}h2{font-size:1.2rem}code,bdi,li{overflow-wrap:anywhere}.block{color:#a22a20}footer{margin-top:20px}</style>
<main><header><h1>BoardGuard · 离线验收汇总</h1><p>这是分项索引，不签发授权、不给出整体通过结论、不代表可以投板。按顺序匹配原工程摘要，不代表报告来源或身份经过签名认证。</p><dl><dt>基线</dt><dd><code>${a[0]}</code></dd><dt>候选</dt><dd><code>${a[1]}</code></dd></dl></header>${html}
<footer>未运行或证据不足的检查不能算作通过；细节与操作应以对应原始报告为准。</footer></main></html>`;
}
async function main() {
  const args=process.argv.slice(2), opts=new Map();
  const allowed=["--review","--pins","--drc","--out"];
  if(args.length%2)throw Error("参数必须成对");
  for(let i=0;i<args.length;i+=2) {
    const [key,value]=args.slice(i,i+2);
    if(!allowed.includes(key)||opts.has(key)||!value||value.startsWith("--"))throw Error("参数无效");
    opts.set(key,value);
  }
  if(!opts.has("--review")||!opts.has("--out"))
    throw Error("用法：node scripts/unified-report.mjs --review result.json [--pins pin-result.json] [--drc drc-diff.json] --out 新报告.html");
  const r=await get(opts.get("--review")), a=reviewAnchor(r);
  if(!a)throw Error("必须提供包含完整、有序工程摘要的参数审查报告");
  const sections=reviewSections(r);
  sections.push(await additional(opts.get("--pins"),"引脚连通性",a,pinSection,r),
    await additional(opts.get("--drc"),"DRC 增量",a,drcSection,r));
  await writeFile(opts.get("--out"),render(a,sections),{flag:"wx"});
  console.log("已生成分项索引；不代表发布许可。");
}
main().catch(e=>{
  // Do not echo underlying file paths in filesystem errors.
  console.error("BoardGuard 汇总失败："+(e?.code?"无法读取输入或新建输出文件。":e.message));
  process.exitCode=3;
});
