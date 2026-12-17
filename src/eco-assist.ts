/**
 * Opt-in, offline ECO review. The model identifies candidate source spans; it
 * never supplies executable policy, a baseline value, or a confirmation.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ohms, type review } from "./review.ts";

type Obj = Record<string, unknown>;
type Policy = Parameters<typeof review>[2];
type Change = Policy["required"][number];
type Span = { start: number; end: number; text: string };
type ProposalEdit = { page: string; ref: Span; to: Span; pageAnchor?: Span; from?: Span };
type Proposal = { schemaVersion: 1; mode: "eco-extract"; baseSha256: string; requestSha256: string;
  edits: ProposalEdit[]; questions: string[] };
type Evidence = { proposal: ProposalEdit; excerpt: Span };
const notices = [
  "逐条对照完整改版原文和证据片段：精确引用不代表正确理解意图，可能有漏项或误解。",
  "仅建议电阻值必改项；不允许增删、改引脚、改封装或授权换料。其他要求请另行人工处理。",
  "只有操作者明确复核全部范围并确认完整摘要后才生成授权；摘要不是签名。",
];
type Body = {
  schemaVersion: 1; mode: "eco-draft"; baseSha256: string; requestSha256: string; request: string;
  baselineObservationSha256: string; confirmed: false; status: "ready" | "clarify"; required: Change[];
  evidence: Evidence[]; questions: string[]; notices: string[];
};
export type EcoDraft = Body & { reviewSha256: string };

const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const isHash = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const visible = (x: unknown, max = 255): x is string => typeof x === "string" && x.length > 0 && x.length <= max
  && x === x.trim() && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(x);
const refToken = /[A-Za-z][A-Za-z0-9]*(?:[_.-][A-Za-z0-9]+)*/g;
const validRef = (x: string) => x.length <= 64 && /^[A-Za-z][A-Za-z0-9]*(?:[_.-][A-Za-z0-9]+)*$/.test(x);
const lexical = /[A-Za-z0-9]/;
const separator = /[_.-]/;
const segmentBreak = /[\r\n。！？；;!?]/;
const forbiddenContext = /(?:不要|不得|禁止|暂不|先不|暂缓|不建议|无需|仅供参考|不是|并非|绝不|如果|若|除非|否则|考虑|可能|例如|比如|备选|二选一|待定|是否|可选|或者|或\s*\d|保持[^，,。；;\r\n]{0,10}不变|不要动|不(?:再|得|应|可以|能|必|宜|予|允许)?(?:从|由|改|动|调整|修改|变更|更换))/u;
const actionCue = /改|调|调高|调低|调至|换|升|降|设|目标|置为|用量/u;
const documentCaveat = /以下(?:全部)?(?:不要|不必|暂不|禁止)(?:执行|修改)|(?:仅供参考|尚未确认|待讨论)[：:]?\s*(?:\r?\n|$)/u;
const explicitOhm = /(?:Ω|Ω|[oO][hH][mM][sS]?)$/;
const quantityMentions = /\d{1,32}(?:\.\d{1,32})?[ \t]*[mkKMG]?[ \t]*(?:Ω|Ω|[oO][hH][mM][sS]?)/gu;
const valueQuantity = (s: string) => visible(s,96) && explicitOhm.test(s) ? ohms(s) : undefined;

function requireFacts(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error(why);
}
function exact(o: unknown, required: string[], optional: string[] = []): asserts o is Obj {
  requireFacts(isObj(o) && required.every(k=>Object.hasOwn(o,k))
    && Object.keys(o).every(k=>required.includes(k)||optional.includes(k)), "ECO 数据字段不受支持或缺失");
}
function requestText(request: unknown): string {
  requireFacts(typeof request === "string" && request.length <= 4096 && request.trim().length > 0
    && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(request.replace(/[\n\r\t]/g, ""))
    && !/\r(?!\n)/.test(request), "请使用非空 UTF-8 改版原文，不超过 4096 个 UTF-16 码元");
  return request;
}

type Part = { ref:string; kind:string; value:string };
type Sheet = { page:string; title?:string; components:Part[] };
function baseline(input:unknown) {
  // CLI validates snapshot schemas before calling this module. Recheck the
  // complete identity table before deriving anything, including on confirm.
  requireFacts(isObj(input) && [1,2,3].includes(input.schemaVersion as number) && isHash(input.sha256)
    && (input.source === "eda" || input.source === "fixture")
    && Array.isArray(input.expectedPages) && input.expectedPages.length > 0
    && input.expectedPages.every(visibleId) && Array.isArray(input.pages), "ECO 基线格式错误");
  const ids = new Set<string>(input.expectedPages);
  const complete = ids.size === input.expectedPages.length && ids.size === input.pages.length;
  let unique = complete;
  const sheets:Sheet[] = input.pages.map((row:unknown) => {
    requireFacts(isObj(row) && visible(row.id) && Array.isArray(row.components), "ECO 基线图页格式错误");
    if (!ids.delete(row.id) || !row.components.length) unique=false;
    const title = visible(row.title) ? row.title : undefined;
    const components = row.components.map((c:unknown):Part => {
      requireFacts(isObj(c) && visible(c.ref) && visible(c.kind) && typeof c.value === "string"
        && c.value.length <= 2048, "ECO 基线器件格式错误");
      return {ref:c.ref,kind:c.kind,value:c.value};
    });
    // Page-level gaps, when the adapter exposes them, also invalidate drafting.
    if (Array.isArray(row.gaps) && row.gaps.length) unique=false;
    return {page:row.id, ...(title ? {title} : {}), components};
  });
  return {sha256:input.sha256, sheets, complete:unique&&!ids.size,
    observed:hash(JSON.stringify([input.source,input.schemaVersion,input.expectedPages,sheets]))};
}
function visibleId(x:unknown) { return visible(x); }

function readSpan(x:unknown):Span {
  exact(x,["start","end","text"]);
  requireFacts(Number.isSafeInteger(x.start) && Number.isSafeInteger(x.end) && visible(x.text)
    && (x.start as number) >= 0 && (x.end as number) > (x.start as number), "ECO 片段必须包含有效起止位置与原文");
  return {start:x.start as number,end:x.end as number,text:x.text};
}
function loadProposal(x:unknown, baseSha256:string, requestSha256:string):Proposal {
  exact(x, ["schemaVersion","mode","baseSha256","requestSha256","edits","questions"]);
  requireFacts(x.schemaVersion===1 && x.mode==="eco-extract" && x.baseSha256===baseSha256
    && x.requestSha256===requestSha256, "ECO 草案版本或绑定摘要不相符");
  requireFacts(Array.isArray(x.edits) && x.edits.length <= 8 && Array.isArray(x.questions)
    && x.questions.length <= 8 && x.questions.every(q=>visible(q)), "ECO 建议或问题格式错误");
  const edits = x.edits.map((item:unknown):ProposalEdit=>{
    exact(item,["page","ref","to"],["pageAnchor","from"]);
    requireFacts(visible(item.page), "ECO 建议须给出图页 ID");
    return {page:item.page,ref:readSpan(item.ref),to:readSpan(item.to),
      ...(Object.hasOwn(item,"pageAnchor") ? {pageAnchor:readSpan(item.pageAnchor)} : {}),
      ...(Object.hasOwn(item,"from") ? {from:readSpan(item.from)} : {})};
  });
  return {schemaVersion:1,mode:"eco-extract",baseSha256,requestSha256,edits,questions:x.questions};
}
const onSource = (request:string, s:Span) => s.end <= request.length && request.slice(s.start,s.end)===s.text;
function wholeToken(request:string,s:Span) {
  const before = request[s.start-1] ?? "", after = request[s.end] ?? "";
  return onSource(request,s) && !lexical.test(before) && !lexical.test(after)
    && !(separator.test(before) && lexical.test(request[s.start-2] ?? ""))
    && !(separator.test(after) && lexical.test(request[s.end+1] ?? ""));
}
function excerpt(request:string,s:Span):Span {
  let start = s.start, end = s.end;
  while (start > 0 && !segmentBreak.test(request[start-1])) start--;
  while (end < request.length && !segmentBreak.test(request[end])) end++;
  return {start,end,text:request.slice(start,end)};
}
function within(s:Span,context:Span) { return s.start>=context.start && s.end<=context.end; }
function disjoint(a:Span,b:Span) { return a.end<=b.start || b.end<=a.start; }

function resolveEdits(base:ReturnType<typeof baseline>, request:string, edits:ProposalEdit[])
  : {required:Change[]; evidence:Evidence[]} | {question:string} {
  if(!base.complete) return {question:"基线存在缺页、空页或身份不确定，请先核对完整采集。"};
  if(documentCaveat.test(request)) return {question:"原文明确标注未确认或不可执行，请先明确正式改版要求。"};
  if(!edits.length) return {question:"没有可复核的明确改值项，请人工确认改版范围。"};
  const required:Change[] = [], evidence:Evidence[] = [], seen = new Set<string>();
  for (const p of edits) {
    if (!validRef(p.ref.text) || !wholeToken(request,p.ref) || !wholeToken(request,p.to)
      || !disjoint(p.ref,p.to)) return {question:"位号或目标值不是准确的原文片段。"};
    const context = excerpt(request,p.ref);
    if (!within(p.to,context) || !actionCue.test(context.text) || forbiddenContext.test(context.text)
      || /[?？]/.test(request[context.end] ?? "") || /[吗么]$/u.test(context.text.trim())
      || /^(?:不|否)(?:[：:]|\s)/u.test(context.text.trim()))
      return {question:"原文片段含条件、否定或多种解释，请人工明确该改值要求。"};
    const pick = base.sheets.find(x=>x.page===p.page);
    // Do not accept a shorter Chinese title inside another known title,
    // nor ignore an explicitly mentioned conflicting known page.
    const mentioned=base.sheets.filter(x=>[x.page,x.title].some(name=> {
      if (!name) return false;
      for (let at=context.text.indexOf(name); at>=0;at=context.text.indexOf(name,at+name.length)) {
        const start=context.start+at;
        if (wholeToken(request,{text:name,start,end:start+name.length})) return true;
      }
      return false;
    }));
    if (mentioned.some(x=>x.page!==p.page))
      return {question:"原文片段同时命中其他图页，请使用唯一图页 ID。"};
    if (p.pageAnchor) {
      if (!pick || !onSource(request,p.pageAnchor) || !within(p.pageAnchor,context)
        || !disjoint(p.pageAnchor,p.ref) || !disjoint(p.pageAnchor,p.to)) {
        return {question:"缺少准确的图页定位依据。"};
      }
      const matches = base.sheets.filter(x=>x.page===p.pageAnchor!.text || x.title===p.pageAnchor!.text);
      if(matches.length!==1 || matches[0]!==pick || !wholeToken(request,p.pageAnchor))
        return {question:"图页名称或 ID 不能唯一对应，请使用唯一图页 ID。"};
    } else {
      // A known conflicting sheet ID/title in the passage cannot be ignored.
      // With no page anchor the literal ref must be globally unique and any
      // mentioned baseline page must agree; otherwise ask for a page anchor.
      if (base.sheets
        .flatMap(x=>x.components).filter(x=>x.ref===p.ref.text).length!==1)
        return {question:"原文图页无法唯一定位，或同一位号跨页重复，请提供明确图页。"};
    }
    const matches = pick?.components.filter(c=>c.ref===p.ref.text) ?? [];
    if (matches.length!==1 || matches[0].kind!=="resistor")
      return {question:"基线找不到唯一的已识别电阻；仅支持电阻值必改项。"};
    const [part] = matches;
    const start = ohms(part.value), to = valueQuantity(p.to.text);
    if (start===undefined || to===undefined || start===to)
      return {question:"基线或原文目标阻值无法精确核对，或改前后等值。"};
    if (p.from && (!wholeToken(request,p.from) || !within(p.from,context) || !disjoint(p.from,p.to)
      || !disjoint(p.ref,p.from) || valueQuantity(p.from.text)!==start)) {
      return {question:"原文中的起始阻值与基线不符，或定位不明确。"};
    }
    const quantities = [...context.text.matchAll(quantityMentions)];
    if (quantities.some(m=>{
      const at = context.start+m.index!;
      return at!==p.to.start && at!==p.from?.start;
    })) return {question:"同一片段存在未标明用途的多个阻值，请分行或人工确认。"};
    const key=JSON.stringify([p.page,p.ref.text]);
    if(seen.has(key)) return {question:"同一图页和位号出现多条建议，请合并为一条。"};
    seen.add(key);
    required.push({page:p.page,ref:p.ref.text,field:"value",from:part.value,to:p.to.text});
    evidence.push({proposal:p,excerpt:context});
  }
  return {required,evidence};
}

/** No I/O. Include only literal refs present in the submitted ECO, not the whole snapshot. */
export function prepareEcoModelInput(base:unknown, input:string) {
  const b=baseline(base), request=requestText(input);
  requireFacts(b.complete,"ECO 基线图页不完整或存在空页");
  const byRef=new Map<string,{page:string;title?:string;from:string}[]>();
  for(const {page,title,components} of b.sheets)
    for(const c of components) if(c.kind==="resistor" && validRef(c.ref) && ohms(c.value)!==undefined) {
      if(!byRef.has(c.ref)) byRef.set(c.ref,[]);
      byRef.get(c.ref)!.push({page,...(title?{title}:{}),from:c.value});
    }
  const candidates=[] as {ref:Span;matches:{page:string;title?:string;from:string}[]}[];
  let matchesCount=0;
  for(const m of request.matchAll(refToken)) {
    const matches=byRef.get(m[0]);
    const start=m.index!, ref={start,end:start+m[0].length,text:m[0]};
    if(matches && wholeToken(request,ref)) {
      matchesCount+=matches.length;
      requireFacts(matchesCount<=64,"ECO 原文涉及过多候选，请拆分后导入");
      candidates.push({ref,matches});
    }
  }
  return {schemaVersion:1 as const,mode:"eco-input" as const,baseSha256:b.sha256,requestSha256:hash(request),
    offsetUnit:"UTF-16; end exclusive",request,candidates,
    scope:"只抽取明确给出的电阻值必改项，返回原文位号、目标和可选原值/图页片段，不能生成授权；不确定时提问。只在人工确认材料可披露后向选定模型提供。"};
}

export function prepareEcoDraft(base:unknown, input:string, model:unknown):EcoDraft {
  const b=baseline(base), request=requestText(input), requestSha256=hash(request);
  const proposal=model==null ? null : loadProposal(model,b.sha256,requestSha256);
  const result = !proposal ? {question:"未提供模型提取结果，请人工核对原文。"}
    : proposal.questions.length ? {question:"模型发现待澄清问题；核对原文后重新提取或人工编写授权。"}
    : resolveEdits(b,request,proposal.edits);
  const question = "question" in result ? result.question : null;
  const body:Body={schemaVersion:1,mode:"eco-draft",baseSha256:b.sha256,requestSha256,
    baselineObservationSha256:b.observed,request,confirmed:false,status:question?"clarify":"ready",
    required:"required" in result?result.required:[],evidence:"evidence" in result?result.evidence:[],
    questions:question?[question]:[],notices:[...notices]};
  return {...body,reviewSha256:hash(JSON.stringify(body))};
}

export function confirmEcoDraft(base:unknown, draft:unknown, reviewedSha256:string, confirmed:boolean) {
  requireFacts(confirmed===true && isHash(reviewedSha256),"操作者未明确确认完整复核摘要");
  exact(draft,["schemaVersion","mode","baseSha256","requestSha256","baselineObservationSha256","request",
    "confirmed","status","required","evidence","questions","notices","reviewSha256"]);
  requireFacts(draft.status==="ready" && draft.confirmed===false && Array.isArray(draft.evidence)
    && draft.evidence.length>0 && draft.evidence.length<=8 && draft.reviewSha256===reviewedSha256,
    "只能确认当前已复核且无待解决问题的草案");
  const edits=draft.evidence.map(item=> {
    exact(item,["proposal","excerpt"]);
    return item.proposal;
  });
  const revised=prepareEcoDraft(base,requestText(draft.request),{schemaVersion:1,mode:"eco-extract",
    baseSha256:draft.baseSha256,requestSha256:draft.requestSha256,edits,questions:[]});
  requireFacts(revised.status==="ready" && revised.reviewSha256===reviewedSha256 && isDeepStrictEqual(revised,draft),
    "ECO 复核摘要、原文、基线或提取证据有变化，需重新拟定并复核");
  const policy:Policy={schemaVersion:1,baseSha256:revised.baseSha256,confirmed:true,required:revised.required,allow:[]};
  return {policy,record:{schemaVersion:1,baseSha256:policy.baseSha256,requestSha256:revised.requestSha256,
    reviewSha256:reviewedSha256,policySha256:hash(JSON.stringify(policy,null,2)+"\n"),confirmed:true,
    method:"explicit-eco-review"}};
}
