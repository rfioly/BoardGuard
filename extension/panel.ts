import { captureActive, makePolicy, reviewActive, type Snapshot, type Result, type Policy } from "../src/v4-host.ts";
import { captureStable, currentPage, locate } from "./host.ts";

declare const eda:any;
const el = (id:string) => document.getElementById(id)!;
const input = (id:string) => el(id) as HTMLInputElement;
const button = (id:string) => el(id) as HTMLButtonElement;
const part = el("part") as HTMLSelectElement;
const labels = {pass:"范围内通过",block:"拦截",review:"需复核",info:"提示"};
let project:string, key:string, base:Snapshot, policy:Policy;
let parts:Snapshot["pages"][number]["parts"];
let busy = false;

function message(text:string, error=false) {
  el("notice").textContent = text;
  el("notice").className = error ? "error" : "";
}

function update() {
  for (const control of document.querySelectorAll<HTMLInputElement|HTMLButtonElement|HTMLSelectElement>("button,input,select"))
    control.disabled = busy;
  const pending = !!part.value || !!input("value").value || input("overwrite").checked;
  input("confirm").disabled = busy || pending;
  button("run").disabled = busy || pending || !policy?.confirmed;
  button("capture").disabled = busy || !project || (!!base && !input("overwrite").checked);
  button("save").disabled = busy || pending || !policy?.confirmed;
  button("add").disabled = busy || !part.value;
}

async function work(status:string, action:()=>Promise<void>) {
  if (busy) return;
  busy = true;
  update();
  message(status);
  try { await action(); }
  catch (error) { message(error instanceof Error ? error.message : String(error),true); }
  finally { busy = false; update(); }
}

function clearReport() {
  for (const id of ["findings","summary","coverage"]) el(id).replaceChildren();
}

function edit() {
  clearReport();
  policy.confirmed = false;
  input("confirm").checked = false;
  message("请核对约定后勾选确认。");
  renderRules();
}

function renderRules() {
  el("rules").replaceChildren();
  for (const [i,rule] of policy.required.entries()) {
    const p = parts.find(p=>p.uid === rule.uid && p.slot === rule.slot)!;
    const row = document.createElement("div");
    row.className = "row";
    const remove = document.createElement("button");
    remove.textContent = "移除";
    remove.onclick = ()=>{ policy.required.splice(i,1); edit(); };
    row.append(p.ref+" "+rule.slot+" · "+rule.from+" → "+rule.to, remove);
    el("rules").append(row);
  }
  part.replaceChildren(new Option("选择器件…",""));
  parts.forEach((p,i)=>{
    if (p.attributes?.valuePresent !== false && !policy.required.some(r=>r.uid === p.uid && r.slot === p.slot))
      part.add(new Option(p.ref+" "+p.slot+" · "+(p.value || "空值")+" · "+p.uid,String(i)));
  });
  input("value").value = "";
  update();
}

function setup(snapshot:Snapshot, contract:Policy) {
  const probe = reviewActive(snapshot,snapshot,{...makePolicy(snapshot),confirmed:true});
  if (probe.status !== "pass" || contract.baseDigest !== probe.baseDigest)
    throw new Error("基准无法验证。"+probe.findings.slice(0,3).map(f=>f.message).join(" "));
  if (snapshot.project !== project || typeof contract.confirmed !== "boolean" ||
      reviewActive(snapshot,snapshot,{...contract,confirmed:true}).findings.some(f=>f.type === "policy"))
    throw new Error("工程或约定不匹配，请重新采集。");
  clearReport();
  base = snapshot;
  policy = contract;
  parts = base.pages.flatMap(page=>page.parts).sort((a,b)=>a.ref.localeCompare(b.ref, "zh", {numeric:true}));
  el("base").textContent = base.pages.length+" 页 · "+probe.coverage.devices+" 个器件 · "+parts.length+" 个符号 · "+probe.coverage.pins+" 个引脚 · "+contract.baseDigest.slice(0,12);
  el("policy").hidden = el("overwriteRow").hidden = false;
  input("overwrite").checked = false;
  input("confirm").checked = policy.confirmed;
  button("capture").textContent = "重新采集";
  renderRules();
}

function report(result:Result, candidate:Snapshot) {
  el("summary").className = result.status;
  el("summary").textContent = labels[result.status]+" · "+result.findings.length+" 条记录";
  const c = result.coverage;
  el("coverage").textContent = c.pages+" 页 / "+c.devices+" 个器件 / "+c.parts+" 个符号 / "+c.pins+" 个引脚";
  const severity = {block:0,review:1,info:2};
  for (const f of [...result.findings].sort((a,b)=>severity[a.severity]-severity[b.severity])) {
    const item = document.createElement("article");
    item.className = f.severity;
    const title = document.createElement("strong");
    const page = candidate.pages.find(p=>p.id===f.page)?.title;
    title.textContent = [labels[f.severity],page,f.ref,f.slot].filter(Boolean).join(" · ");
    const text = document.createElement("p");
    text.textContent = f.message;
    item.append(title,text);
    if (f.page && f.primitive && f.uid && f.ref && f.slot !== undefined) {
      const jump = document.createElement("button");
      jump.textContent = "定位到画布 ↗";
      jump.onclick = ()=>work("核对图元身份…", async()=>{
        await locate(eda,project,f);
        message("已定位到 "+f.ref+" "+f.slot+"。结果为上次验收时的快照。");
      });
      item.append(jump);
    }
    const details = document.createElement("details");
    const name = document.createElement("summary");
    name.textContent = "查看证据";
    const data = document.createElement("code");
    data.textContent = JSON.stringify(f);
    details.append(name,data);
    item.append(details);
    el("findings").append(item);
  }
}

input("overwrite").onchange = part.onchange = input("value").oninput = ()=>{
  clearReport();
  message(input("overwrite").checked ? "重新采集会替换当前面板中的基准。" :
    part.value || input("value").value ? "请添加当前改值，或清空选择和目标值。" : "请核对约定。");
  update();
};
button("capture").onclick = ()=>work("双次读取全部图页…",async()=>{
  clearReport();
  const snapshot = await captureStable(eda,project,captureActive);
  setup(snapshot,makePolicy(snapshot));
  message("基准已采集。请设置验收约定，未保存时请保持面板打开。");
});
button("add").onclick = ()=>{
  const p = parts[Number(part.value)], to = input("value").value.trim();
  if (!to || to === p.value) return message("请输入与原值不同的目标值。",true);
  policy.required.push({uid:p.uid,slot:p.slot,from:p.value,to});
  edit();
};
input("confirm").onchange = ()=>{
  policy.confirmed = input("confirm").checked;
  clearReport();
  message(policy.confirmed ? "准备就绪。修改设计后，点击一键验收。" : "请核对约定。");
  update();
};
button("save").onclick = ()=>work("保存中…",async()=>{
  const raw = JSON.stringify({base,policy});
  if (!await eda.sys_Storage.setExtensionUserConfig(key,raw) || await eda.sys_Storage.getExtensionUserConfig(key) !== raw)
    throw new Error("保存或回读失败。请保持面板打开，仍可在本次会话验收。");
  message("已保存到本工程对应的扩展配置。");
});
button("run").onclick = ()=>work("正在双次读取并对照基准…",async()=>{
  clearReport();
  const candidate = await captureStable(eda,project,captureActive);
  report(reviewActive(base,candidate,policy),candidate);
  message("验收完成 · "+new Date().toLocaleTimeString()+"。继续编辑后请重新验收。");
});

void work("正在连接工程…",async()=>{
  project = (await currentPage(eda)).parentProjectUuid;
  el("project").textContent = "工程 · "+project.slice(0,12);
  el("project").title = project;
  key = "boardguard-v4-"+project;
  const saved = await eda.sys_Storage.getExtensionUserConfig(key);
  if (!saved) return message("请先采集修改前的基准。");
  const record = JSON.parse(saved);
  setup(record.base,record.policy);
  message("已读取保存的基准与约定，请核对后验收。");
});
