// A fixed, read-only view of the six replay-frozen cases. It never approves a policy.
import assert from "node:assert/strict";
import { parseStrictJson } from "../../src/strict-json.ts";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

if (process.argv.length !== 3) throw Error("用法：node evidence/windows-v2/showcase.mjs 离线复跑目录");
const root = realpathSync(process.argv[2]);
function read(...bits) {
  const file = join(root, ...bits);
  assert.equal(relative(root,realpathSync(file)), join(...bits), "不读取经符号链接重定向的证据");
  return readFileSync(file);
}
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const short = hash => hash.slice(0, 10) + "…" + hash.slice(-6);
const proof = parseStrictJson(read("replay-proof.json"));
assert.equal(proof.mode, "stored-eda-evidence-offline-replay");
assert.equal(proof.verifiedEvidenceFiles, 19);
const expected = [
  ["T1-both-P",   "block",  1, "R2 也变了，超出 P 的授权"],
  ["T1-both-Q",   "pass",   0, "同一份候选，两项目标均已达标"],
  ["T2-unchanged-P", "block", 1, "R1 未改，没有差异也不合格"],
  ["T3-only-r-one-P","pass",  0, "换回 P，修正工程后再验"],
  ["T4-missing-page-P","review",2,"故障注入：缺少 P2，不推断器件被删"],
  ["T4-missing-page-Q","review",2,"故障注入：换成 Q 也不能补足证据"],
];
assert.equal(proof.rows.length, expected.length);
const policy = {
  P: "6d2c4c49f38e24e78d3aebf0d38562e79b4cc08b769692378ab63c9f8ad05ce9",
  Q: "496321d562fc84806dfad14396eea0aa0c9d75cd5bb4108ea77b71a6d87e7a9e",
};
const versions = {
  T1: "546fbfd518a5a8ba1b97d4009a57191e9ac2f94026ce0024ee07f1a910850c7f",
  T2: "b246336e28952a5e769a78e93b76512ae6cbc1e726a74541bbef2105e7261a80",
  T3: "726c5547a0d099687c9f4e198a740674ad30ee1c4becf88e00ed9e6e0dff945e",
  T4: "44f4054aa589218335b022012e0828fb647b3d22540fe841e05fe65606101564",
};
const labels = {pass:"通过", block:"拦截", review:"待复核"};
const P1 = "e9f1122f3aa4596f", P2 = "038bd8419c89c281";
const rows = expected.map(([name,status,exit,caption],i)=>{
  const row = proof.rows[i];
  const id = name.slice(0,2), rule = name.at(-1);
  assert.deepEqual([row.name,row.status,row.exit], [name,status,exit]);
  assert.equal(row.policySha256, policy[rule]);
  assert.equal(row.baseSha256, versions.T2);
  assert.equal(row.candidateSha256, versions[id]);
  const checked = (file, hash) => {
    const bytes = read(name,file);
    assert.equal(sha(bytes),hash, name + "/" + file + " 与本轮复跑记录不一致");
    return bytes;
  };
  const diff = parseStrictJson(checked("diff.json",row.diffSha256));
  const result = parseStrictJson(checked("result.json",row.resultSha256));
  const html = checked("report.html",row.reportSha256).toString("utf8");
  assert.ok(html.includes(labels[status]) && html.includes("BoardGuard"));
  assert.equal(result.status,status);
  assert.equal(result.evidence,"eda");
  assert.equal(result.inputs.mode,"replay");
  assert.equal(result.coverage.pins,"not-checked");
  assert.ok((result.coverage.bom ?? "not-checked") === "not-checked");
  for(const key of ["baseSha256","candidateSha256"]) {
    assert.equal(result.inputs[key],row[key]);
    assert.equal(diff[key],row[key]);
  }
  assert.deepEqual(result.coverage.comparedPages, id === "T4" ? [P1] : [P2,P1]);
  const value = (ref,type,after) => result.findings.some(f=>f.ref===ref && f.type===type && f.after===after);
  assert.ok(id==="T2" ? value("R1","target-missed","1kΩ") : value("R1","target-met","2kΩ"));
  if(id==="T1") assert.ok(value("R2",rule==="P"?"unauthorized":"target-met","4.7kΩ"));
  if(id==="T4") assert.ok(result.findings.some(f=>f.page===P2 && f.type==="page-scope"));
  const changes = diff.changes.map(({page,ref,field,before,after})=>[page,ref,field,before,after]);
  const r1=[P1,"R1","value","1kΩ","2kΩ"], r2=[P2,"R2","value","10kΩ","4.7kΩ"];
  assert.deepEqual(changes,id==="T1"? [r2,r1] : id==="T2"? [] : [r1]);
  return {...row,id,rule,caption,label:labels[status]};
});
assert.equal(rows[0].diffSha256,rows[1].diffSha256);

// All visible copy refers to these checked records, not arbitrary report strings.
const navy="#102d3b", muted="#466374", teal="#006953", red="#ac3127", amber="#8c4a05";
const ink={pass:teal,block:red,review:amber};
const rect=(x,y,w,h,c,r=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}" rx="${r}"/>`;
const t=(x,y,s,size,fill=navy,weight=500,anchor="start")=>`<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}">${s}</text>`;
const badge=(x,y,row)=>t(x,y,row.label+" · "+row.exit,29,ink[row.status],700,"end");
const cards=rows.slice(0,2).map((r,i)=>{
  const x=60+i*752;
  return [
    rect(x,273,728,270,"#fff",18),rect(x+24,299,53,50,navy,10),
    t(x+51,335,r.rule,32,"#fff",700,"middle"),
    t(x+97,334,i?"R1、R2 都必须改":"只许改 R1",32,navy,700),
    badge(x+698,334,r),
    t(x+30,385,"授权  "+short(r.policySha256),21,muted),
    rect(x+30,404,668,2,"#dee7e9"),
    t(x+30,450,"R1   1 kΩ → 2 kΩ",28),t(x+698,450,"达标",27,teal,700,"end"),
    rect(x+15,470,698,56,i?"#e5f5ee":"#fff0ed",8),
    t(x+30,508,"R2   10 kΩ → 4.7 kΩ",28),t(x+698,508,i?"达标":"越权",27,ink[r.status],700,"end"),
  ].join("");
}).join("");
const check=[
  [rows[2],"零差异","R1 仍是 1 kΩ，目标 2 kΩ。"],
  [rows[3],"修正工程","R2 恢复为 10 kΩ，仍用 P。"],
  [rows[4],"故障注入","P2 缺失，不能断定 R2 被删。"],
].map(([r,title,detail],i)=>{
  const x=60+i*501;
  return [rect(x,631,478,142,"#fff",14),
    t(x+24,685,r.id+"   "+title,29,navy,700),badge(x+454,685,r),
    t(x+24,742,detail,25,muted),
  ].join("");
}).join("");
const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" width="1600" height="900" role="img" aria-labelledby="title desc" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif">
<title id="title">同一份改版，两张验收单</title><desc id="desc">预设 P 只许改 R1，R2 越权；预设 Q 要求两处修改，两项目标都达到。沿用 P 完成修正后才算修好。旧快照不含 BOM。</desc>
${rect(0,0,1600,900,"#eef3f4")}
${rect(0,0,1600,86,navy)}
${t(60,56,"BoardGuard    /    板上有据",31,"#fff",700)}
${t(1540,54,"Windows EDA 4.1.128 采集  ·  归档快照离线回放",24,"#d3e6e8",500,"end")}
${t(60,168,"同一份改版，两张验收单",53,navy,700)}
${t(1540,165,"T1  /  两项改值   ·   两份差异文件逐字节相同",27,teal,700,"end")}
${t(60,231,"基线  "+short(rows[0].baseSha256),24,muted)}
${t(562,231,"候选  "+short(rows[0].candidateSha256),24,muted)}
${t(1065,231,"差异  "+short(rows[0].diffSha256),24,muted)}
${cards}
${t(60,602,"回到原来的授权 P，工程改对了吗？",32,navy,700)}
${check}
${t(60,841,"仅验证该快照的参数范围。未检查 BOM、引脚、DRC 或 PCB。",25,muted,500)}
${t(1540,841,"结果旁数字为 CLI 退出码",22,muted,500,"end")}
</svg>`;
const doc=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>BoardGuard · 同一份改版，两张验收单</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#102d3b;background:#eef3f4;font:17px/1.55 system-ui,"Microsoft YaHei",sans-serif}
svg{display:block;width:min(100%,177.7778vh);height:auto;margin:auto}main{max-width:1100px;margin:auto;padding:24px 20px 72px}
a{color:#006556;text-underline-offset:4px}a:focus{outline:3px solid #a75504;outline-offset:3px}
section{padding:18px;margin:10px 0;background:white;border-radius:10px;display:grid;gap:12px;grid-template-columns:160px 1fr auto}
section div{display:flex;flex-wrap:wrap;gap:8px 20px}p{color:#466374}code{overflow-wrap:anywhere}
@media(max-width:830px){section{grid-template-columns:1fr}main{padding:16px}h1{font-size:1.3em}}
@media print{svg{break-after:page}section{break-inside:avoid}}
</style></head><body>${svg}
<main><h1>逐条查看本轮报告</h1>
<p>用两份预先设定的测试授权检查同一候选。换成 Q 不等于修复，修复看 T3。T4 在 T1 副本中移除 P2 及清单项，模拟证据不全。</p>
<p>此处只回放已归档的 Windows 参数快照，未重新连接 EDA。旧快照没有 BOM 字段，任何一条“通过”都不涵盖 BOM、引脚、DRC 或 PCB。</p>
${rows.map(r=>`<section><strong style="color:${ink[r.status]}">${r.id} / ${r.rule}　${r.label} · ${r.exit}</strong><span>${r.caption}</span>
<div><a href="${r.name}/report.html">报告</a><a href="${r.name}/diff.json">差异</a><a href="${r.name}/result.json">判定</a></div></section>`).join("")}
<p><a href="replay-proof.json">查看六条复跑记录及完整 SHA-256</a></p></main></body></html>`;
writeFileSync(join(root,"showcase.html"),doc,{flag:"wx"});
console.log("索引已生成：",join(root,"showcase.html"));
