// Snapshot data is inserted only in text nodes. Keep all markup and styles local.
import type { review } from "./review.ts";

type Result = ReturnType<typeof review>;
type Finding = Result["findings"][number];

const verdict = {
  block: ["拦截", "本次改版不符合授权要求，请核对拦截项后重新验收。"],
  review: ["待复核", "尚不能确认改版符合授权，请先核对证据。"],
  pass: ["通过", "本次改版在已检查范围内符合授权要求。"],
};
const sources = {
  fixture: "模拟样例 · 非 EDA 实测",
  eda: "EDA 快照 · 来源由输入声明，未在线核验",
  mixed: "混合来源 · 含模拟样例，非完整 EDA 实测",
};
const bomScopes = {
  "not-checked":"未检查 BOM：两份旧版快照不含这些字段。请重新采集以核对 BOM。",
  partial:"BOM 证据不全，不能确认全部配对器件的五项属性。",
  checked:"已核对配对器件的五项 BOM 属性：是否加入 BOM、制造商及编号、供应商及编号。",
};
const levels = { block: "拦截", review: "待复核", info: "记录" };

function escape(text: string): string {
  // Expose hidden direction overrides and controls rather than disguising an ID in the UI.
  return text.replace(/[\u0000-\u001F\u007F\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g,
    c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function details(f: Finding, index: number, labels:Record<string,string>): string {
  const fields = [
    ["图页", f.page&&Object.hasOwn(labels,f.page)?labels[f.page]+" ("+f.page+")":f.page], ["位号", f.ref], ["字段", f.field],
    ["改前", f.before], ["改后", f.after], ["预期", f.expected],
  ] as const;
  const values = fields.map(([key, value]) => value === undefined ? "" :
    "<div><dt>" + key + "</dt><dd><bdi>" + (value === "" ? "<em>空字符串</em>" : escape(value)) +
    "</bdi></dd></div>").join("");
  return `<article class="${f.severity}">
    <header><strong class="tag">${levels[f.severity]}</strong>
    <code><bdi>${escape(f.type)}</bdi></code><span class="index">#${index + 1}</span></header>
    <h3><bdi>${escape(f.message)}</bdi></h3>
    ${values ? "<dl>" + values + "</dl>" : ""}
  </article>`;
}

function pages(ids: string[]) {
  return ids.map(id => "<code><bdi>" + escape(id) + "</bdi></code>").join("、") || "无";
}

type Clause = {page:string; ref:string; field:"value"};
type Authorization = {sha256:string; baseSha256:string; confirmed:boolean;
  required:(Clause & {from:string; to:string})[]; allow:Clause[]; replacements?:{page:string;ref:string;from:unknown;to:unknown}[]};

function authorizationDetails(a:Authorization):string {
  const code = (s:string) => "<code><bdi>" + escape(s) + "</bdi></code>";
  const list = (rows:string[]) => rows.length ? "<ul><li>" + rows.join("</li><li>") + "</li></ul>" : "<p>无</p>";
  const where = (r:Clause) => code(r.page) + " / " + code(r.ref) + " / " + code(r.field);
  return `<details><summary>本次使用的授权 · SHA-256 ${code(a.sha256.slice(0,12))}</summary>
    <p>授权文件 SHA-256：${code(a.sha256)}</p>
    <p>授权绑定的基线：${code(a.baseSha256)}</p>
    <p>文件内确认标记：${a.confirmed ? "是" : "否"}。摘要用于核对文件，不代表签名或操作人身份。</p>
    <p><strong>必达目标</strong></p>${list(a.required.map(r=>where(r)+"："+code(r.from)+" → "+code(r.to)))}
    <p><strong>额外允许改值（不指定目标）</strong></p>${list(a.allow.map(where))}
    ${a.replacements?.length?"<p><strong>精确联动换料</strong></p>"+list(a.replacements.map(r=>code(r.page)+" / "+code(r.ref)+"："+code(JSON.stringify(r.from))+" → "+code(JSON.stringify(r.to)))):""}
    <p>允许改值不等于验证电气适用性；无法解析的标称值须复核。</p></details>`;
}

export function renderReport(result: Result, options: {live?: boolean; digests?: [string,string]; authorization?:Authorization; devices?:{coverage:string;pageLabels:Record<string,string>;baseCanonicalSha256:string;candidateCanonicalSha256:string}} = {}): string {
  const { status, evidence, findings, coverage } = result;
  const { expectedPages, comparedPages, bom = "not-checked" } = coverage;
  const seen = new Set(comparedPages);
  const missing = expectedPages.filter(page => !seen.has(page));
  const order = ["block", "review", "info"] as const;
  // Never render a misleading success if the upstream contract changes.
  if (result.schemaVersion !== 1 || coverage.pins !== "not-checked" ||
      !Object.hasOwn(bomScopes, bom) || !Object.hasOwn(verdict, status) || !Object.hasOwn(sources, evidence) ||
      findings.some(f => !Object.hasOwn(levels, f.severity)) ||
      (status === "pass" && (bom === "partial" || !expectedPages.length || missing.length ||
        findings.some(f => f.severity !== "info")))) {
    throw new Error("审查结果与报告格式不一致");
  }
  const [label, summary] = verdict[status];
  const entries = findings.map((finding, index) => ({ finding, index }));
  const groups = order.map(level => ({
    level, rows: entries.filter(row => row.finding.severity === level),
  }));
  const counts = groups.map(({ level, rows }) =>
    `<span class="${level}">${levels[level]} <strong>${rows.length}</strong></span>`).join("");
  const records = groups.map(({ rows }) =>
    rows.map(({ finding, index }) => details(finding, index, options.devices?.pageLabels??{})).join("")).join("");

  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${label} · 原理图改版验收 | BoardGuard</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:#172832;background:#f3f6f7;font:16px/1.6 system-ui,"Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
main{max-width:990px;margin:auto;padding:32px 5% 64px}
header,.counts{display:flex;align-items:center;gap:8px 16px;flex-wrap:wrap}
h1,h2,h3,p,dl,dd{margin:0}
h1{font-size:1.05rem;font-weight:600}
.brand{font-size:1.25rem;font-weight:800;letter-spacing:-.04em;color:#075956}
.index,footer,dt,code,.eyebrow{color:#4c606a;font-size:.875rem}
.index{margin-left:auto}
.pass,.info{--ink:#075b54;--tint:#e0f4ee}
.block{--ink:#a3221a;--tint:#fce9e7}
.review{--ink:#814600;--tint:#fff0d4}
section,article{background:white;border:1px solid #d6dfe3;border-radius:12px;margin-top:14px;padding:20px 24px}
section{border-top:5px solid var(--ink);margin-top:20px}
h2{font-size:1.2rem;margin-top:28px}
section h2{font-size:2rem;color:var(--ink);margin:0}
.source{font-size:.95rem;font-weight:600}
.counts{gap:8px 22px;margin:16px 0;padding-bottom:16px;border-bottom:1px solid #d6dfe3}
.counts span,.tag{color:var(--ink);font-variant-numeric:tabular-nums}
.counts strong{font-size:1.15rem}
.scope{margin-top:8px;font-size:.92rem;color:#354e59}
.tag{font-size:.85rem;background:var(--tint);padding:2px 10px;border-radius:5px}
h3{margin-top:12px;font-size:1.05rem}
dl{margin-top:12px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
dd,code{font-family:ui-monospace,Consolas,monospace}
bdi{white-space:pre-wrap}
footer{margin-top:20px}
@media(max-width:560px){main{padding:18px 12px}article,section{padding:16px}dl{grid-template-columns:repeat(2,minmax(0,1fr))}.source{width:100%}}
@media print{body{background:white}main{max-width:none;padding:0}article{break-inside:avoid}h2{break-after:avoid}}
</style></head><body><main>
<header><span class="brand">BoardGuard</span><h1>原理图改版验收</h1><span class="index">离线报告 / v1</span></header>
<section class="${status}" aria-labelledby="verdict">
  <header><h2 id="verdict">${label}</h2><span class="source">${options.live && evidence === "eda" ? "EDA · 本次从独立工程副本采集" : sources[evidence]}</span></header>
  <p>${summary}</p>
  <div class="counts">${counts}<span>已比对 ${comparedPages.length} / ${expectedPages.length} 页</span></div>
  <p>已比对图页：${pages(comparedPages)}</p>
  ${!expectedPages.length ? "<p><strong>未提供预期图页清单。</strong></p>" : ""}
  ${missing.length ? "<p><strong>未比对图页：</strong>" + pages(missing) + "（不视为器件删除）</p>" : ""}
  ${options.digests?.every(x=>/^[a-f0-9]{64}$/.test(x)) ? "<details><summary>本报告对应的两个工程摘要</summary><p>基线 <code>" + options.digests[0] + "</code></p><p>候选 <code>" + options.digests[1] + "</code></p><p>只代表采集时这一对版本，不随文件后来改动更新。</p></details>" : ""}
  ${options.authorization ? authorizationDetails(options.authorization) : ""}
  <p class="scope"><strong>${bomScopes[bom]}</strong>不等同于导出的生产物料清单。</p>
  ${options.devices?`<p class="scope">器件身份观测：${options.devices.coverage==="checked"?"已检查":"部分可核实"}。不等同于生产文件或完整网表检查。</p>
    <details><summary>语义观测摘要（仅对照，不是授权锚）</summary><p>基线 <code>${escape(options.devices.baseCanonicalSha256)}</code></p><p>候选 <code>${escape(options.devices.candidateCanonicalSha256)}</code></p></details>`:""}
  <p class="scope">范围：器件增删、类型与参数值。<strong>未检查引脚和网络连接。</strong>本报告不能替代电气规则检查。</p>
</section>
<h2>验收明细</h2>
<p class="eyebrow">按严重程度排序，编号对应 result.json 中的原始顺序，从 1 起计。</p>
${records || "<p>无明细记录。</p>"}
<footer>BoardGuard · ${options.live && evidence === "eda" ? "从隔离副本读取，未修改原工程。" : "只读快照回放，未修改原工程。"}</footer>
</main></body></html>`;
}
