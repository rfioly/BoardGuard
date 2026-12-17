import { createHash } from "node:crypto";

const method = {source:"eda.sch_Drc.check", scope:"schematic", strict:true} as const;
type DrcLocation = {sheet?:string; designator?:string};
type DrcIssue = {
  type:"warn" | "error" | "fatalError";
  rule:string;
  refs:string[];
  fingerprint:string;
  locations?:DrcLocation[];
};
export type DrcResult = typeof method & (
  | {status:"run"; strictPassed:boolean; issueCount:number; issues:DrcIssue[]}
  | {status:"unavailable" | "error"; issueCount:null; reason:string}
);

// Never surface raw EDA exceptions, which can contain local paths or project data.
function incomplete(status:"unavailable" | "error", reason:string):DrcResult {
  return {...method, status, issueCount:null, reason};
}
export function drcFailure():DrcResult {
  return incomplete("error","未取得可重复的原理图 DRC 证据，请检查工程、会话、超时及副本清理。");
}

type Obj = Record<string,unknown>;
const record = (v:unknown):v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const only = (o:Obj, fields:string[]) => Object.keys(o).every(k => fields.includes(k));
const text = (v:unknown):v is string => typeof v === "string" && v.length <= 2048 && !/[\p{Cc}\p{Cf}]/u.test(v);
const ruleKey = (v:unknown):v is string => typeof v === "string" && /^[a-zA-Z0-9_.-]{1,128}$/.test(v);
const isRef = (v:unknown):v is string => typeof v === "string" && /^[a-zA-Z][a-zA-Z0-9._?-]{0,127}$/.test(v);
// The API calls this a sheet ID. Keep short ID-like tokens only, not paths, raw names or opaque data.
const isSheet = (v:unknown):v is string => typeof v === "string" && /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,254}$/.test(v);
const isSeverity = (v:unknown):v is DrcIssue["type"] => v === "warn" || v === "error" || v === "fatalError";
const digest = (v:unknown):v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const order = {fatalError:0,error:1,warn:2};
const compare = (a:string,b:string) => a === b ? 0 : a < b ? -1 : 1;
const issueOrder = (a:DrcIssue,b:DrcIssue) => order[a.type]-order[b.type] || compare(a.rule,b.rule) || compare(a.fingerprint,b.fingerprint);
// Extension metadata at known leaves may be safe scalar fields; reject structures
// (possibly groups of errors), not-yet-complete signals, or unknown shapes.
const leafMetadata = (obj:Obj, required:string[]) => Object.entries(obj).every(([key,v]) =>
  required.includes(key) || (!/^(?:children|issues|entries|errors|truncated|partial|incomplete)$/i.test(key) &&
    (v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || text(v))));
function location(sheet:unknown, designator:unknown):DrcLocation {
  return {...(isSheet(sheet) ? {sheet} : {}), ...(isRef(designator) ? {designator} : {})};
}

// https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_drcerror.html
// Accept only flat ISCH_DrcError records. Some APIs return groups; counting
// their headings would silently understate risk. Never flatten unknown trees.
function issue(entry:unknown, hints?:unknown):DrcIssue | null {
  if (!record(entry) || !leafMetadata(entry,["rule","type","net","primitives"])) return null;
  const {type,rule,net,primitives} = entry;
  if (!isSeverity(type) || !ruleKey(rule) ||
      (net !== undefined && !text(net)) || !Array.isArray(primitives) || !primitives.length) return null;
  if (hints !== undefined && (!Array.isArray(hints) || hints.length !== primitives.length)) return null;
  const refs = new Set<string>();
  const locations = new Map<string,DrcLocation>();
  const keys:string[] = [];
  for (const [i,p] of primitives.entries()) {
    if (!record(p) || !leafMetadata(p,["primitiveId","sheet","designator","name"]) ||
        !text(p.primitiveId) || !p.primitiveId.trim() ||
        [p.sheet,p.designator,p.name].some(s => s !== undefined && !text(s))) return null;
    const hint = Array.isArray(hints) ? hints[i] : undefined;
    if (hint !== null && hint !== undefined &&
        (!record(hint) || !only(hint,["sheet","designator"]) || !isSheet(hint.sheet) || !isRef(hint.designator))) return null;
    // Probe hints come from a unique live-project exact primitive match, not
    // a guessed part name. Prefer the API's explicit identifiers.
    const spot = location(p.sheet || hint?.sheet, p.designator || hint?.designator);
    if (spot.designator) refs.add(spot.designator);
    if (spot.sheet || spot.designator) locations.set(JSON.stringify(spot),spot);
    keys.push(JSON.stringify([p.sheet,p.primitiveId,p.designator,p.name]));
  }
  // Preserve the previous fingerprint of the API record (including no-ref
  // entries). Keep raw net names, pin labels and primitive IDs out of reports.
  const fingerprint = createHash("sha256").update(JSON.stringify([type,rule,net,keys.sort()])).digest("hex");
  return {type,rule,refs:[...refs].sort(),fingerprint,...(locations.size ?
    {locations:[...locations.entries()].sort(([a],[b])=>compare(a,b)).map(([,v])=>v)} : {})};
}

/** Independent risk evidence, never an authorization or PCB verdict. */
export function normalizeDrc(raw:unknown):DrcResult {
  const invalid = () => incomplete("error","原理图 DRC 明细缺失或格式无法核实。");
  if (!record(raw)) return invalid();
  switch (raw.state) {
    case "multiple": return incomplete("unavailable","工程包含多份原理图，无法用当前原理图的检查结果代表全部。");
    case "unavailable": return incomplete("unavailable","当前 EDA 未提供原理图 DRC 接口。");
    case "unsupported": return incomplete("unavailable","当前 EDA 未返回逐条原理图 DRC 明细。");
    case "timeout": return incomplete("error","原理图 DRC 调用超时。");
    case "inconsistent": return incomplete("error","检查期间原理图画布或焦点不一致。");
    case "failed": return incomplete("error","原理图 DRC 调用失败或焦点无法核实。");
    case "checked": break;
    default: return invalid();
  }
  const {strictPassed,entries,locationHints} = raw;
  if (!only(raw,["state","strictPassed","entries","locationHints"]) || !Array.isArray(entries) ||
      typeof strictPassed !== "boolean" || (locationHints !== undefined &&
      (!Array.isArray(locationHints) || locationHints.length !== entries.length))) return invalid();
  const issues:DrcIssue[] = [];
  for (const [i,item] of entries.entries()) {
    const row = issue(item, Array.isArray(locationHints) ? locationHints[i] : undefined);
    if (!row) return invalid();
    issues.push(row);
  }
  // Strict mode counts warnings too. Even [] is insufficient on its own.
  if (strictPassed !== (issues.length === 0))
    return incomplete("error","严格模式结果与原理图 DRC 明细不一致，请人工复核。");
  issues.sort(issueOrder);
  return {...method, status:"run", strictPassed, issueCount:issues.length, issues};
}


// The generated drc.json is not signed. Validate schema, source, scope,
// completion, count and per-issue fields before making a comparison.
function report(raw:unknown):{sha256:string;issues:DrcIssue[]} | null {
  if (!record(raw) || raw.schemaVersion !== 1 || raw.status !== "run" ||
      raw.source !== method.source || raw.scope !== method.scope || raw.strict !== true ||
      ["truncated","partial","incomplete"].some(flag=>Object.hasOwn(raw,flag) && raw[flag] !== false) ||
      !digest(raw.sha256) || !Array.isArray(raw.issues) || raw.issueCount !== raw.issues.length ||
      raw.strictPassed !== (raw.issues.length === 0)) return null;
  const issues:DrcIssue[] = [];
  for (const x of raw.issues) {
    if (!record(x) || !isSeverity(x.type) || !ruleKey(x.rule) || !digest(x.fingerprint) ||
        !Array.isArray(x.refs) || !x.refs.every(isRef)) return null;
    const extra:DrcLocation[] = [];
    if (x.locations !== undefined) {
      if (!Array.isArray(x.locations)) return null;
      for (const p of x.locations) {
        if (!record(p) || !only(p,["sheet","designator"]) || (!isSheet(p.sheet) && !isRef(p.designator)) ||
            (p.sheet !== undefined && !isSheet(p.sheet)) || (p.designator !== undefined && !isRef(p.designator))) return null;
        extra.push(location(p.sheet,p.designator));
      }
    }
    issues.push({type:x.type,rule:x.rule,fingerprint:x.fingerprint,refs:[...x.refs],
      ...(extra.length ? {locations:extra} : {})});
  }
  return {sha256:raw.sha256,issues:issues.sort(issueOrder)};
}

type DrcDelta = {
  schemaVersion:1; status:"pass"|"block"|"review"; source:typeof method.source;
  scope:typeof method.scope; strict:true;
  baseSha256:string|null; candidateSha256:string|null; reason:string;
  added:DrcIssue[]; existing:DrcIssue[]; resolved:DrcIssue[];
  counts:{added:number;existing:number;resolved:number}|null;
};
const matchKey = (x:DrcIssue) => JSON.stringify([x.type,x.rule,x.fingerprint]);

/** Strict comparison of completed reports, not a DRC clearance or authorization verdict. */
export function compareDrc(base:unknown,candidate:unknown):DrcDelta {
  const a=report(base), b=report(candidate);
  const confirm = {schemaVersion:1,...method,baseSha256:a?.sha256 ?? null,candidateSha256:b?.sha256 ?? null} as const;
  const review = (reason:string):DrcDelta => ({...confirm,status:"review",reason,
    added:[],existing:[],resolved:[],counts:null});
  if (!a || !b) return review("基线或候选 DRC 明细未完整证实，不能判断新增问题。");

  // Match distinct occurrences in one pass; a duplicate may itself be new.
  const pending=new Map<string,DrcIssue[]>();
  for (const issue of a.issues) {
    const key=matchKey(issue);
    let entries=pending.get(key);
    if (!entries) pending.set(key,entries=[]);
    entries.push(issue);
  }
  const added:DrcIssue[]=[],existing:DrcIssue[]=[];
  for (const issue of b.issues) {
    const matches=pending.get(matchKey(issue));
    if (matches?.length) { matches.pop(); existing.push(issue); }
    else added.push(issue);
  }
  const resolved=[...pending.values()].flat().sort(issueOrder);
  if (a.sha256 === b.sha256 && (added.length || resolved.length))
    return review("两份工程摘要相同但 DRC 明细不同，请重新采集并核对检查环境。");
  return {...confirm,status:added.length?"block":"pass",
    reason:added.length?"严格模式发现新增 DRC 项（含警告）。":"本次未发现新增原理图 DRC 项；已有问题仍需处理。",
    added,existing,resolved,counts:{added:added.length,existing:existing.length,resolved:resolved.length}};
}
