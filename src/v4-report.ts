import type { Result } from "./v4-core.ts";

const escapeText=(v:string)=>v.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
export function v4Report(result:Result,live:boolean) {
  const c=result.coverage;
  const label={pass:"范围内通过",review:"待人工复核",block:"拦截",info:"提示"};
  const rows=result.findings.map(f=>"<tr><td class="+f.severity+">"+label[f.severity]+"</td><td>"+
    escapeText(f.message)+"</td><td>"+escapeText([f.uid,f.slot,f.page,f.primitive].filter(Boolean).join(" / "))+"</td></tr>");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>BoardGuard · 原理图验收</title><style>
body{max-width:970px;margin:5% auto;padding:20px;font:16px/1.65 system-ui;color:#1e3544;overflow-wrap:anywhere}
.pass,.info{color:#007562}.review{color:#975200}.block{color:#b62b36}
td,th{padding:12px;text-align:left;border-bottom:1px solid #d6e4e9}table{width:100%;border-collapse:collapse}
code{display:block;font-size:13px;margin:.6em 0}p{color:#526679}
</style><p>BoardGuard V4 · ${live?"EDA 隔离副本双采":"离线快照回放"}</p>
<h1 class="${result.status}">${label[result.status]}</h1>
<p>候选观测　${c.pages} 页　${c.devices} 个物理器件　${c.parts} 个符号　${c.pins} 个引脚</p>
<table><thead><tr><th>结论</th><th>证据</th><th>UID / 槽位 / 页 / 图元</th></tr></thead>
<tbody>${rows.join("")||'<tr><td colspan="3">未发现范围内差异</td></tr>'}</tbody></table>
<p>核对原理图器件、已采集属性与引脚端点。未核验 PCB、制造、DRC 或电气设计正确性。离线回放仅反映所给快照。</p>
<code>基线　${result.baseDigest}</code><code>候选　${result.candidateDigest}</code><code>约定　${result.policyDigest}</code></html>`;
}