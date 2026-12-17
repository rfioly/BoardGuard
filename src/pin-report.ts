const markup: Record<string,string>={"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"};
const html=(x:unknown)=>String(x??"").replace(/[\p{Cc}\p{Cf}]/gu,"�").replace(/[&<>"']/g,c=>markup[c]);
type Pin = {ref:string,pin:string};
type PinEvidence = Pin & {before:{net:string|null,peers:Pin[]},after:{net:string|null,peers:Pin[]},added:Pin[],removed:Pin[]};
type Result = {
 status:"pass"|"block"|"review", source?:"eda"|"fixture"|"mixed"|"unknown",
 coverage:{requested:number,checked:number}, findings:{message:string,ref?:string,pin?:string}[], evidence:PinEvidence[]
};
const endpoint=(p:{ref?:string,pin?:string})=>
 /^[\p{L}\p{N}_-]+$/u.test(p.ref??"") && /^[\p{L}\p{N}_-]+$/u.test(p.pin??"")
 ? html(p.ref)+"."+html(p.pin) : html(JSON.stringify([p.ref,p.pin]));
const list=(a:Pin[])=>a.map(endpoint).join("、")||"无";
const label={pass:"通过",block:"拦截",review:"待复核"};
const provenance={eda:"EDA 引脚快照（独立采集后回放）",fixture:"合成测试快照，不是真机证据",mixed:"输入来源混合",unknown:"来源不可验证"};
function net(e:PinEvidence["before"]){return e.net===null?"未连":html(e.net);}
export function renderPinReport(r:Result, digests:{baseSha256:string|null,candidateSha256:string|null}):string {
 const verdict=label[r.status];
 const notes=r.findings.map(f=>"<li>"+(f.ref&&f.pin?"<strong>"+endpoint(f)+"</strong>：":"")+html(f.message)+"</li>").join("");
 const evidence=r.evidence.map(e=>"<tr><th scope=\"row\">"+endpoint(e)+"</th><td>"+list(e.before.peers)+"</td><td>"+list(e.after.peers)+"</td><td>"+list(e.removed)+"</td><td>"+list(e.added)+"</td><td>"+net(e.before)+" → "+net(e.after)+"</td></tr>").join("");
 return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BoardGuard 引脚审查</title><style>
body{font:1rem/1.65 system-ui,sans-serif;background:#f2f5f8;color:#172a3b;margin:0;padding:26px}
main{max-width:900px;margin:auto;background:white;border:1px solid #c3cbd3;padding:24px}
h1{margin:0} strong{font-weight:700} .badge{font-size:1.45rem;color:#113c62}.scope{border-left:4px solid #487ca8;padding-left:12px}
table{border-collapse:collapse;width:100%;text-align:left}th,td{border:1px solid #c3cbd3;padding:8px}thead{background:#f2f5f8}
code{overflow-wrap:anywhere} .table{overflow:auto}
</style><body><main><h1>BoardGuard 引脚审查</h1>
<p class="badge">${verdict}</p><p>${provenance[r.source??"unknown"]} · 已核对 ${r.coverage.checked} / ${r.coverage.requested} 个锚点</p>
<p class="scope">仅核对单页中明确指定引脚的网上同伴，不覆盖全板、跨页或电气规则。网络名只用于同一快照内分组，不是跨版本识别依据。</p>
<h2>判定说明</h2><ul>${notes||"<li>未发现所选端点有连接变化。</li>"}</ul>
<h2>端点证据</h2>
${evidence?`<div class="table"><table><thead><tr><th>锚点</th><th>旧版同伴</th><th>新版同伴</th><th>移除的连接</th><th>新增的连接</th><th>网络名（仅参考）</th></tr></thead><tbody>${evidence}</tbody></table></div>`:"<p>无可比较的端点。</p>"}
<details><summary>输入工程摘要</summary><p>基线 <code>${html(digests.baseSha256)||"未知"}</code></p><p>候选 <code>${html(digests.candidateSha256)||"未知"}</code></p></details>
</main></body></html>`;
}
