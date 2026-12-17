import { createHash } from "node:crypto";
import { decodeUtf8, parseStrictJson } from "./strict-json.ts";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { review } from "./review.ts";
import { renderReport } from "./report.ts";
import { diffSnapshots } from "./diff.ts";

import { isBom } from "./bom.ts";
import { validateMaterialPolicy } from "./material-policy.ts";
import { applyDeviceReview, inspectDevicePair, isDevice, isPageMeta } from "./device-review.ts";

const help = [
  "node src/cli.ts v4-capture --project X.eprj3 --lceda ABS_EXE --out NEW_DIR",
  "node src/cli.ts v4-review --base X.eprj3 --candidate Y.eprj3 --policy policy.json --lceda ABS_EXE --out NEW_DIR",
  "node src/cli.ts v4-replay --base X.json --candidate Y.json --policy policy.json --out NEW_DIR",
  "node src/cli.ts review-batch --base base.eprj3 --manifest batch.json --lceda ABS_EXE --out NEW_DIR [--capture-profile device]",
  "node src/cli.ts inspect-design --project INPUT --out NEW_DIR",
  "node src/cli.ts golden-check --project INPUT --snapshot OFFICIAL_SNAPSHOT --out NEW_DIR",
  "node src/cli.ts golden-native --project INPUT --official-project PROJECT.eprj3 --lceda ABS_EXE --out NEW_DIR",
  "node src/cli.ts design-policy-template --project PROJECT.eprj3 --lceda ABS_EXE --out NEW_DIR",
  "node src/cli.ts design-review --base BASE.eprj3 --candidate NEXT.eprj3 --policy DESIGN_POLICY --lceda ABS_EXE --out NEW_DIR",
  "node src/cli.ts design-policy-check --project PROJECT.eprj3 --policy DESIGN_POLICY --lceda ABS_EXE --out NEW_DIR",
  "node src/cli.ts preview --base base.eprj3 --candidate candidate.eprj3 --out NEW_DIR",
  "node src/cli.ts identity-hints --base base.json --candidate candidate.json --out NEW_DIR",
  "node src/cli.ts policy-template --base base.json --out NEW_DIR",
  "node src/cli.ts drc-diff --base baseline-drc.json --candidate candidate-drc.json --out NEW_DIR",
  "node src/cli.ts eco-input --base base.json --request request.txt --out NEW_DIR",
  "node src/cli.ts eco-draft --base base.json --request request.txt --model-output output.json --out NEW_DIR",
  "node src/cli.ts eco-confirm --base base.json --draft draft.json --reviewed-sha256 DIGEST --confirm yes --out NEW_DIR",
  "node src/cli.ts drc --project X.eprj3 --lceda ABS_EXE --out NEW_DIR",
  "node src/cli.ts model-input --base base.json --request request.txt --out NEW_DIR",
  "node src/cli.ts draft --base base.json --request request.txt --model-output output.json --out NEW_DIR",
  "node src/cli.ts confirm-draft --base base.json --draft draft.json --reviewed-sha256 DIGEST --confirm yes --out NEW_DIR",
  "node src/cli.ts capture-pins --project project.eprj3 --lceda /absolute/path/lceda-pro --out new-pin-snapshot-dir",
  "node src/cli.ts check-pins --base base-pins.json --candidate candidate-pins.json --policy pin-policy.json --out new-pin-report-dir",
  "node src/cli.ts capture --project project.eprj3 --lceda /absolute/path/lceda-pro --out new-snapshot-dir [--capture-profile device]",
  "node src/cli.ts review --base base.eprj3 --candidate candidate.eprj3 --policy policy.json --lceda /absolute/path/lceda-pro --out new-report-dir [--capture-profile device]",
  "node src/cli.ts replay --base base.json --candidate candidate.json --policy policy.json --out new-report-dir",
].join("\n");

const flags = {
  "v4-capture":["--project","--lceda","--out"],
  "v4-review":["--base","--candidate","--policy","--lceda","--out"],
  "v4-replay":["--base","--candidate","--policy","--out"],
  "inspect-design":["--project","--out"],
  "golden-check":["--project","--snapshot","--out"],
  "golden-native":["--project","--official-project","--lceda","--out"],
  "design-policy-template":["--project","--lceda","--out"],
  "design-policy-check":["--project","--policy","--lceda","--out"],
  "design-review":["--base","--candidate","--policy","--lceda","--out"],
  "review-batch": ["--base","--manifest","--lceda","--out"],
  preview: ["--base","--candidate","--out"],
  "identity-hints": ["--base","--candidate","--out"],
  "policy-template": ["--base","--out"],
  drc: ["--project","--lceda","--out"],
  "model-input": ["--base","--request","--out"],
  draft: ["--base","--request","--model-output","--out"],
  "confirm-draft": ["--base","--draft","--reviewed-sha256","--confirm","--out"],
  "capture-pins": ["--project","--lceda","--out"],
  "check-pins": ["--base","--candidate","--policy","--out"],
  capture: ["--project","--lceda","--out"],
  review: ["--base","--candidate","--policy","--lceda","--out"],
  replay: ["--base","--candidate","--policy","--out"],
  "drc-diff": ["--base","--candidate","--out"],
  "eco-input": ["--base","--request","--out"],
  "eco-draft": ["--base","--request","--model-output","--out"],
  "eco-confirm": ["--base","--draft","--reviewed-sha256","--confirm","--out"],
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
  assert((s.schemaVersion === 1 || s.schemaVersion === 2 || s.schemaVersion === 3) && (s.source === "fixture" || s.source === "eda") && hash(s.sha256), label + "：版本、来源或摘要不合法");
  assert(arr(s.expectedPages,label+".expectedPages").every(id), label + "：图页清单不合法");
  for (const x of arr(s.pages,label+".pages")) {
    const p = obj(x,s.schemaVersion===3?["id","components","title","schematicName","issues"]:["id","components"],"图页");
    assert(id(p.id) && (s.schemaVersion!==3||isPageMeta(p)),"图页 ID 或器件采集元数据不合法");
    for (const y of arr(p.components,"components")) {
      const c = obj(y,s.schemaVersion===3?["ref","kind","value","bom","device"]:s.schemaVersion===2?["ref","kind","value","bom"]:["ref","kind","value"],"器件");
      if (s.schemaVersion!==1) assert(isBom(c.bom),"器件 BOM 字段缺失、类型错误或包含未知字段");
      if (s.schemaVersion===3) assert(isDevice(c.device),"器件身份观测字段不合法");
      assert(id(c.ref) && id(c.kind) && typeof c.value === "string" && c.value.length <= 2048, "器件位号、类型或参数不合法");
    }
  }
}
const policy = validateMaterialPolicy;
function renderAcceptance(base:any,candidate:any,auth:any,policySha256:string,mode:"review"|"replay"){
  snapshot(base,"基线"); snapshot(candidate,"候选");
  const core = review(base,candidate,auth);
  const authorizedLocations = new Set(core.findings.filter(f=>f.type==="replacement-target-met"&&f.severity==="info").map(f=>JSON.stringify([f.page,f.ref])));
  const dev = inspectDevicePair(base,candidate,{...auth,replacements:auth.replacements?.filter((x:any)=>authorizedLocations.has(JSON.stringify([x.page,x.ref])))});
  const result = applyDeviceReview(core,dev,base,candidate,auth);
  const devices = dev.mode==="not-checked"?undefined:{coverage:dev.mode,pageLabels:dev.pageLabels,
    baseCanonicalSha256:dev.baseCanonicalSha256,candidateCanonicalSha256:dev.candidateCanonicalSha256};
  const inputs = { mode, baseSha256:base.sha256, candidateSha256:candidate.sha256, policySha256 };
  const authorization = { confirmed:auth.confirmed, baseSha256:auth.baseSha256, required:auth.required, allow:auth.allow, ...(auth.schemaVersion===2?{replacements:auth.replacements}:{}) };
  const html = renderReport(result, { live: mode === "review", digests:[inputs.baseSha256,inputs.candidateSha256],
    authorization:{...authorization,sha256:policySha256}, devices });
  return {status:result.status,html,result:{...result,inputs,authorization,...(devices?{devices}:{})},diff:diffSnapshots(base,candidate)};
}
async function main(argv: string[]) {
  if (argv.length === 0 || argv[0] === "--help") { console.log(help); return; }
  const [mode, ...args] = argv;
  if (!Object.hasOwn(flags,mode)) throw new Error(help);
  const expected: readonly string[] = flags[mode as keyof typeof flags];
  const opts = new Map<string,string>();
  for (let i=0;i<args.length;i+=2) {
    const k=args[i],v=args[i+1];
    assert((expected.includes(k)||((mode==="capture"||mode==="review"||mode==="review-batch")&&k==="--capture-profile"&&v==="device")) && !!v && !opts.has(k),"参数无效或重复");
    opts.set(k,v);
  }
  assert(expected.every(k=>opts.has(k)),help);
  const deviceAware=opts.get("--capture-profile")==="device";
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
  async function checkOutput(files:string[]) {
    const outputParent=await realpath(dirname(resolve(out)));
    for (const file of files) {
      const root=dirname(await realpath(file));
      const trail=relative(root,outputParent);
      assert(isAbsolute(trail)||trail===".."||trail.startsWith(".."+sep),"输出文件夹不得置于原始工程目录内");
    }
  }
  if (mode.startsWith("v4-")) {
    const {makePolicy,reviewActive,inspectBase}=await import("./v4-core.ts");
    const {collectV4}=await import("./v4-native.ts");
    const live=mode!=="v4-replay";
    if (live) await checkOutput(mode==="v4-capture"?[at("--project")]:[at("--base"),at("--candidate")]);
    if (mode==="v4-capture") {
      base=await collectV4(at("--project"),at("--lceda"));
      const template=makePolicy(base);
      const check=inspectBase(base);
      await mkdir(out);
      await writeJson("snapshot.json",base);
      await writeJson("policy.json",template);
      await writeJson("coverage.json",check);
      console.log((check.issues.length?"review":"captured")+" "+join(out,"snapshot.json"));
      process.exitCode=2; // A template never approves a design.
      return;
    }
    auth=await get("--policy");
    if (live) {
      const {identifyEdaProject}=await import("./eda.ts");
      const before=await Promise.all([at("--base"),at("--candidate")].map(identifyEdaProject));
      base=await collectV4(at("--base"),at("--lceda"));
      candidate=await collectV4(at("--candidate"),at("--lceda"));
      const after=await Promise.all([at("--base"),at("--candidate")].map(identifyEdaProject));
      assert(before.every((f,i)=>f.sha256===after[i].sha256 && f.sha256===[base,candidate][i].rawSha256),
        "采集期间工程已变化，请重新验收");
    } else [base,candidate]=await Promise.all([get("--base"),get("--candidate")]);
    const result=reviewActive(base,candidate,auth);
    const {v4Report}=await import("./v4-report.ts");
    await mkdir(out);
    await writeJson("base.json",base);
    await writeJson("candidate.json",candidate);
    await writeJson("policy.json",auth);
    await writeJson("result.json",{...result,mode});
    await writeFile(join(out,"report.html"),v4Report(result,live),{flag:"wx"});
    console.log(result.status+" "+join(out,"report.html"));
    process.exitCode={pass:0,block:1,review:2}[result.status];
    return;
  }
  if(mode==="review-batch"){
    const exe=at("--lceda");
    assert(isAbsolute(exe)&&/^lceda-pro(?:\.exe)?$/i.test(basename(exe)),"请指定官方 lceda-pro 可执行文件的绝对路径");
    const {reviewBatch}=await import("./review-batch.ts");
    const summary=await reviewBatch({base:at("--base"),manifest:at("--manifest"),exe,out,deviceAware},
      (a,b,rule,sha)=>renderAcceptance(a,b,rule,sha,"review"));
    console.log(summary.status+" "+join(out,"batch.json"));
    process.exitCode={pass:0,block:1,review:2}[summary.status];
    return;
  }
  if(mode==="inspect-design"){
    const {previewDesignInput}=await import("./step1-preview.ts");
    const result=await previewDesignInput(at("--project"));
    await mkdir(out,{recursive:false});
    await writeJson("preview.json",result);
    console.log("needs-eda-verify "+join(out,"preview.json"));
    process.exitCode=2;
    return;
  }
  if(mode==="golden-check"||mode==="golden-native"){
    const {previewDesignInput}=await import("./step1-preview.ts");
    const {compareL1ToL2}=await import("./l1-golden.ts");
    const start=performance.now();
    const preview=await previewDesignInput(at("--project"));
    const previewMs=performance.now()-start;
    let reference:unknown, collectionMs:number|null=null;
    if(mode==="golden-native"){
      const exe=at("--lceda");
      assert(isAbsolute(exe)&&/^lceda-pro(?:\.exe)?$/i.test(basename(exe)),"请指定官方 lceda-pro 可执行文件的绝对路径");
      const folder=dirname(await realpath(at("--official-project")));
      const trail=relative(folder,await realpath(dirname(resolve(out))));
      assert(isAbsolute(trail)||trail===".."||trail.startsWith(".."+sep),"输出不得位于原工程目录内");
      const {collectEda}=await import("./eda.ts");
      const before=performance.now();
      reference=await collectEda(at("--official-project"),exe,undefined,{deviceAware:true});
      collectionMs=performance.now()-before;
    }else reference=await get("--snapshot");
    const report=compareL1ToL2(preview,reference);
    await mkdir(out,{recursive:false});
    await writeJson("golden.json",{...report,referenceMode:mode==="golden-native"?"live-official-capture":"supplied-snapshot",
      timingsMs:{preview:previewMs,officialCapture:collectionMs,limit:"操作和覆盖不同，不代表等价签核倍数"}});
    console.log(report.status+" "+join(out,"golden.json"));
    process.exitCode=2; // diagnostic even when covered fields agree
    return;
  }
  if(mode==="design-review"){
    const exe=at("--lceda");
    assert(isAbsolute(exe)&&/^lceda-pro(?:\.exe)?$/i.test(basename(exe)),"请指定官方 lceda-pro 可执行文件的绝对路径");
    const parent=await realpath(dirname(resolve(out)));
    for(const path of [at("--base"),at("--candidate")]){
      const root=dirname(await realpath(path));
      const trail=relative(root,parent);
      assert(isAbsolute(trail)||trail===".."||trail.startsWith(".."+sep),"输出不得位于原工程目录内");
    }
    const {reviewBoundDesign}=await import("./design-review.ts");
    const bytes=await readInput("--policy");
    const receipt=await reviewBoundDesign(parseStrictJson(bytes),{base:at("--base"),candidate:at("--candidate"),executable:exe});
    await mkdir(out,{recursive:false});
    await writeJson("design-review.json",{...receipt,policySha256:createHash("sha256").update(bytes).digest("hex")});
    console.log(receipt.scopeVerdict+" "+join(out,"design-review.json"));
    process.exitCode=receipt.scopeVerdict==="block"?1:2;
    return;
  }
  if(mode==="design-policy-template"||mode==="design-policy-check"){
    const exe=at("--lceda");
    assert(isAbsolute(exe)&&/^lceda-pro(?:\.exe)?$/i.test(basename(exe)),"请指定官方 lceda-pro 可执行文件的绝对路径");
    const root=dirname(await realpath(at("--project")));
    const trail=relative(root,await realpath(dirname(resolve(out))));
    assert(isAbsolute(trail)||trail===".."||trail.startsWith(".."+sep),"输出不得位于原工程目录内");
    const {createDesignPolicy,bindDesignPolicy,validateDesignPolicy}=await import("./design-anchor.ts");
    const input={project:at("--project"),executable:exe};
    if(mode==="design-policy-template"){
      const result=await createDesignPolicy(input);
      await mkdir(out,{recursive:false});
      await writeJson("design-policy-template.json",result);
    }else{
      const bytes=await readInput("--policy");
      const auth=parseStrictJson(bytes);
      validateDesignPolicy(auth);
      const result=await bindDesignPolicy(auth,input);
      await mkdir(out,{recursive:false});
      // The internal adapter may produce a temporary raw-bound policy during
      // testing; do not export it as a signed or generally usable decision.
      const {runtimePolicy,snapshot,...receipt}=result;
      await writeJson("design-binding.json",{...receipt,policySha256:createHash("sha256").update(bytes).digest("hex"),
        authority:"observed-schematic-baseline-only",projectVerdict:"not-issued"});
    }
    console.log("scope-only "+out);
    process.exitCode=2;
    return;
  }
  if(mode==="preview"){
    const {compareDesignInputs}=await import("./step1-preview.ts");
    const result=await compareDesignInputs(at("--base"),at("--candidate"));
    await mkdir(out,{recursive:false});
    await writeJson("preview.json",result);
    console.log("needs-eda-verify "+join(out,"preview.json"));
    process.exitCode=2; // this command cannot issue approval, even on no observed difference.
    return;
  }
  if(mode==="identity-hints"){
    const {buildIdentityHints}=await import("./identity-hints.ts");
    const result=buildIdentityHints(await get("--base"),await get("--candidate"));
    await mkdir(out,{recursive:false});
    await writeJson("identity-hints.json",result);
    console.log(result.status+" "+join(out,"identity-hints.json"));
    process.exitCode=2; // correspondence hints are not an acceptance gate.
    return;
  }
  if(mode==="policy-template"){
    const input=await get("--base") as any;
    snapshot(input,"基线");
    const result={schemaVersion:1,baseSha256:input.sha256,confirmed:false,required:[],allow:[]};
    policy(result);
    await mkdir(out,{recursive:false});
    await writeJson("policy.json",result);
    await writeJson("page-map.json",{approved:false,pages:input.pages.map((p:any)=>({id:p.id,title:p.title??null,
      schematicName:p.schematicName??null,refs:p.components.map((c:any)=>c.ref)}))});
    console.log("unconfirmed "+join(out,"policy.json"));
    process.exitCode=2;
    return;
  }
  if (mode==="drc-diff") {
    const {compareDrc}=await import("./drc.ts");
    const result=compareDrc(await get("--base"),await get("--candidate"));
    await mkdir(out,{recursive:false});
    await writeJson("drc-diff.json",result);
    console.log(result.status+" "+join(out,"drc-diff.json"));
    process.exitCode={pass:0,block:1,review:2}[result.status];
    return;
  }
  if (mode==="eco-input"||mode==="eco-draft"||mode==="eco-confirm") {
    const eco=await import("./eco-assist.ts");
    base=await get("--base"); snapshot(base,"基线");
    if(mode==="eco-confirm"){
      assert(at("--confirm")==="yes","人工审核草稿后才能确认");
      const confirmed=eco.confirmEcoDraft(base,await get("--draft"),at("--reviewed-sha256"),true);
      policy(confirmed.policy);
      await mkdir(out,{recursive:false});
      await writeJson("policy.json",confirmed.policy);
      await writeJson("confirmation.json",confirmed.record);
      console.log(join(out,"policy.json"));
      return;
    }
    const bytes=await readFile(at("--request"));
    assert(bytes.length<=16384,"改版请求文件过大");
    const request=decodeUtf8(bytes);
    const payload=mode==="eco-input"?eco.prepareEcoModelInput(base,request):eco.prepareEcoDraft(base,request,await get("--model-output"));
    const file=mode==="eco-input"?"model-input.json":"draft.json";
    await mkdir(out,{recursive:false});
    await writeJson(file,payload);
    if(mode==="eco-draft"){
      process.exitCode=(payload as Awaited<ReturnType<typeof eco.prepareEcoDraft>>).status==="clarify"?2:0;
    }
    console.log(join(out,file));
    return;
  }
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
    await checkOutput(files);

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
    base = await collectEda(files[0],exe,undefined,{deviceAware});
    snapshot(base,"基线");
    assert(base.source === "eda","真实采集未返回 EDA 证据");
    if (mode === "capture") {
      await mkdir(out,{recursive:false});
      await writeFile(join(out,"snapshot.json"),JSON.stringify(base,null,2)+"\n",{flag:"wx"});
      console.log(join(out,"snapshot.json"));
      return;
    }
    candidate = await collectEda(files[1],exe,undefined,{deviceAware});
    assert(candidate.source === "eda","真实采集未返回 EDA 证据");
  }
  snapshot(base,"基线"); snapshot(candidate,"候选");
  if (!policySha256) throw new Error("未获得本次验收授权文件摘要");
  const prepared=renderAcceptance(base,candidate,auth,policySha256,mode==="review"?"review":"replay");
  await mkdir(out,{recursive:false});
  await writeFile(join(out,"report.html"),prepared.html,{flag:"wx"});
  await writeJson("result.json",prepared.result);
  await writeJson("diff.json",prepared.diff);
  console.log(prepared.status+" "+join(out,"report.html"));
  process.exitCode = {pass:0,block:1,review:2}[prepared.status];
}
main(process.argv.slice(2)).catch(e=>{console.error("BoardGuard 错误: "+(e instanceof Error ? e.message : String(e)));process.exitCode=3;});
