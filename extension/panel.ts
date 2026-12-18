import { captureActive, makePolicy, reviewActive, MAX_V4_FIELD_LENGTH, type Snapshot, type Result, type Policy } from "../src/v4-host.ts";
import { captureStable, currentPage, locate } from "./host.ts";
import { CLI_REVIEW_FALLBACK, panelStorageRead, panelStorageRecord, showCaptureProgress } from "./scale.ts";

import { parseStrictJson } from "../src/strict-json.ts";

declare const eda:any;
const el = (id:string) => document.getElementById(id)!;
const input = (id:string) => el(id) as HTMLInputElement;
const button = (id:string) => el(id) as HTMLButtonElement;
const part = el("part") as HTMLSelectElement;
const labels = {pass:"范围内通过",block:"拦截",review:"需复核",info:"提示"};
let project = "";
let base:Snapshot|undefined, policy:Policy|undefined;
let parts:Snapshot["pages"][number]["parts"] = [];
let busy = false, stale = true, storageWritable = false;
let context = new Map<Snapshot["pages"][number]["parts"][number],string>();
input("value").maxLength = MAX_V4_FIELD_LENGTH;
const configKey = (id:string) => "boardguard-v4-"+id;
const baseHint = el("base").textContent;
const captureLabel = button("capture").textContent;

function renderProject() {
  el("project").textContent = project ? "工程 · "+project.slice(0,12)+(stale ? "（需刷新）" : "") : "未连接工程";
  el("project").title = project;
}

async function checkProject() {
  try {
    if (!project || (await currentPage(eda)).parentProjectUuid !== project)
      throw new Error("工程已切换。请先刷新当前工程；旧工程的未保存内容不会带入。");
  } catch (error) {
    stale = true;
    clearReport();
    renderProject();
    throw error;
  }
}


function message(text:string, error=false) {
  el("notice").textContent = text;
  el("notice").className = error ? "error" : "";
}

function update() {
  for (const control of document.querySelectorAll<HTMLInputElement|HTMLButtonElement|HTMLSelectElement>("button,input,select"))
    control.disabled = busy || stale;
  button("refresh").disabled = busy;
  const pending = !!part.value || !!input("value").value || input("overwrite").checked;
  input("confirm").disabled = busy || stale || pending || !policy;
  button("run").disabled = busy || stale || pending || !policy?.confirmed;
  button("capture").disabled = busy || stale || !project || (!!base && !input("overwrite").checked);
  button("save").disabled = busy || stale || pending || !storageWritable || !policy?.confirmed;
  button("add").disabled = busy || stale || !part.value || !policy;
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
  el("summary").className = "";
}

function edit() {
  if (!policy) return;
  clearReport();
  policy.confirmed = false;
  input("confirm").checked = false;
  message("请核对约定后勾选确认。");
  renderRules();
}

function renderRules() {
  el("rules").replaceChildren();
  const contract = policy;
  if (!contract) return;
  for (const [i,rule] of contract.required.entries()) {
    const p = parts.find(p=>p.uid === rule.uid && p.slot === rule.slot);
    const row = document.createElement("div");
    row.className = "row";
    const remove = document.createElement("button");
    remove.textContent = "移除";
    remove.onclick = ()=>work("正在核对工程…",async()=>{
      await checkProject();
      if (policy !== contract || contract.required[i] !== rule) throw new Error("约束已刷新，请重新操作。");
      contract.required.splice(i,1);
      edit();
    });
    row.append((p?.ref ?? ("未找到器件 "+rule.uid))+" "+rule.slot+
      " · "+rule.from+" → "+rule.to+(p ? " · "+context.get(p)+" · UID "+p.uid : ""), remove);
    el("rules").append(row);
  }
  part.replaceChildren(new Option("选择器件…",""));
  parts.forEach((p,i)=>{
    if (p.attributes?.valuePresent !== false && !contract.required.some(r=>r.uid === p.uid && r.slot === p.slot))
      part.add(new Option(p.ref+" "+p.slot+" · "+(p.value || "空值")+" · "+context.get(p)+" · UID "+p.uid,String(i)));
  });
  input("value").value = "";
  update();
}

function resetProject(id:string) {
  project = id;
  base = policy = undefined;
  parts = [];
  context.clear();
  storageWritable = false;
  el("storage").textContent = "";
  clearReport();
  el("base").textContent = baseHint;
  button("capture").textContent = captureLabel;
  el("policy").hidden = el("overwriteRow").hidden = true;
  input("overwrite").checked = input("confirm").checked = false;
  el("rules").replaceChildren();
  part.replaceChildren();
  input("value").value = "";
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
  context = new Map();
  for (const page of base.pages) for (const symbol of page.parts)
    context.set(symbol, page.title+" [原理图 "+page.schematic+" / 页 "+page.id+"]");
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
        await checkProject();
        await locate(eda,project,f);
        await checkProject();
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
  await checkProject();
  const snapshot = await captureStable(eda,project,captureActive,p=>message(showCaptureProgress(p)));
  await checkProject();
  setup(snapshot,makePolicy(snapshot));
  message("基准已采集。请设置验收约定，未保存时请保持面板打开。");
});
button("add").onclick = ()=>work("正在核对工程…",async()=>{
  await checkProject();
  const p = parts[Number(part.value)], to = input("value").value.trim();
  if (!p || !policy) throw new Error("请先选中可核验的基准器件。");
  if (to.length > MAX_V4_FIELD_LENGTH) throw new Error("目标值最多 "+MAX_V4_FIELD_LENGTH+" 个字符单位。");
  if (!to || to === p.value) return message("请输入与原值不同的目标值。",true);
  policy.required.push({uid:p.uid,slot:p.slot,from:p.value,to});
  edit();
});
input("confirm").onchange = ()=>work("正在核对工程…",async()=>{
  const checked = input("confirm").checked;
  input("confirm").checked = policy?.confirmed ?? false;
  await checkProject();
  if (!policy) throw new Error("请先采集基准。");
  policy.confirmed = input("confirm").checked = checked;
  clearReport();
  message(policy.confirmed ? "准备就绪。修改设计后，点击一键验收。" : "请核对约定。");
  update();
});
button("save").onclick = ()=>work("保存中…",async()=>{
  await checkProject();
  if (!base || !policy?.confirmed) throw new Error("请先确认当前工程的约束。");
  if (!storageWritable) throw new Error("本次会话不能覆盖已存配置。");
  if (reviewActive(base,base,policy).findings.some(f=>f.type === "policy"))
    throw new Error("约定无法通过校验，未写入。");
  const key = configKey(project), raw = panelStorageRecord(JSON.stringify({base,policy}));
  if (!await eda.sys_Storage.setExtensionUserConfig(key,raw) || await eda.sys_Storage.getExtensionUserConfig(key) !== raw)
    throw new Error("保存或回读失败。请保持面板打开，仍可在本次会话验收。"+CLI_REVIEW_FALLBACK);
  await checkProject();
  message("已保存到本工程对应的扩展配置。");
});
button("run").onclick = ()=>work("正在双次读取并对照基准…",async()=>{
  clearReport();
  await checkProject();
  if (!base || !policy?.confirmed) throw new Error("请先确认当前工程的约束。");
  const candidate = await captureStable(eda,project,captureActive,p=>message(showCaptureProgress(p)));
  await checkProject();
  report(reviewActive(base,candidate,policy),candidate);
  message("验收完成 · "+new Date().toLocaleTimeString()+"。继续编辑后请重新验收。");
});

async function refresh() {
  const id = (await currentPage(eda)).parentProjectUuid;
  if (project === id && base) {
    stale = false;
    renderProject();
    clearReport();
    message("已核对当前工程，保留本面板的基准和约束。");
    return;
  }
  let saved:unknown, failed = false;
  try { saved = await eda.sys_Storage.getExtensionUserConfig(configKey(id)); }
  catch { failed = true; }
  // Recheck even on storage failure; never bind the wrong project.
  if ((await currentPage(eda)).parentProjectUuid !== id)
    throw new Error("刷新期间工程已切换，请重新刷新。");
  resetProject(id);
  stale = false;
  renderProject();
  if (failed) {
    el("storage").textContent = "配置读取失败。本次可重新采集并手工确认，仅在内存验收，不覆盖已存配置。";
    return message("没有加载已存的基准和约定。",true);
  }
  if (saved === undefined || saved === null || saved === "") {
    storageWritable = true;
    return message("请先采集修改前的基准。");
  }
  try {
    const read = panelStorageRead(saved);
    const record = parseStrictJson(read.text);
    if (!record || typeof record !== "object" || Array.isArray(record) ||
        Object.keys(record).length !== 2 || !Object.hasOwn(record,"base") || !Object.hasOwn(record,"policy"))
      throw new Error("扩展配置结构无效。");
    const {base:oldBase,policy:oldPolicy} = record as {base:Snapshot;policy:Policy};
    setup(oldBase,oldPolicy);
    storageWritable = !read.readOnly;
    if (read.readOnly)
      el("storage").textContent = "已只读恢复超过 256 KiB 的旧配置。可在本次会话验收，不覆盖原记录。"+CLI_REVIEW_FALLBACK;
    message("已读取保存的基准和约束。请核对后再验收。");
  } catch (error) {
    resetProject(id);
    renderProject();
    el("storage").textContent = "已保留原配置。本次可重新采集并手工确认，仅在内存验收。";
    message(error instanceof Error ? error.message : "配置无法恢复。",true);
  }
}

function reconnect() {
  return work("正在核对当前工程…",async()=>{
    stale = true;
    clearReport();
    renderProject();
    await refresh();
  });
}
button("refresh").onclick = reconnect;
void reconnect();
