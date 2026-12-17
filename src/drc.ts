import { createHash } from "node:crypto";

const method = {source:"eda.sch_Drc.check", scope:"schematic", strict:true} as const;
type DrcIssue = {
  type:"warn" | "error" | "fatalError";
  rule:string;
  refs:string[];
  fingerprint:string;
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

// https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_drcerror.html
// Accept only flat ISCH_DrcError records. Some APIs return groups; counting
// their headings would silently understate risk. Never flatten unknown trees.
function issue(entry:unknown):DrcIssue | null {
  if (!record(entry) || !only(entry,["rule","type","net","primitives"])) return null;
  const {type,rule,net,primitives} = entry;
  if (type !== "warn" && type !== "error" && type !== "fatalError") return null;
  if (typeof rule !== "string" || !/^[a-zA-Z0-9_.-]{1,128}$/.test(rule) ||
      (net !== undefined && !text(net)) || !Array.isArray(primitives) || !primitives.length) return null;
  const refs = new Set<string>();
  const keys:string[] = [];
  for (const p of primitives) {
    if (!record(p) || !only(p,["primitiveId","sheet","designator","name"]) ||
        !text(p.primitiveId) || !p.primitiveId.trim() ||
        [p.sheet,p.designator,p.name].some(s => s !== undefined && !text(s))) return null;
    if (typeof p.designator === "string" && /^[a-zA-Z][a-zA-Z0-9._?-]{0,127}$/.test(p.designator))
      refs.add(p.designator);
    keys.push(JSON.stringify([p.sheet,p.primitiveId,p.designator,p.name]));
  }
  // Detect moved issues even at unchanged counts. Keep raw net names, pin
  // labels and primitive IDs out of the report and retain duplicate issues.
  const fingerprint = createHash("sha256").update(JSON.stringify([type,rule,net,keys.sort()])).digest("hex");
  return {type,rule,refs:[...refs].sort(),fingerprint};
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
  const {strictPassed,entries} = raw;
  if (!only(raw,["state","strictPassed","entries"]) || !Array.isArray(entries) ||
      typeof strictPassed !== "boolean") return invalid();
  const issues:DrcIssue[] = [];
  for (const item of entries) {
    const row = issue(item);
    if (!row) return invalid();
    issues.push(row);
  }
  // Strict mode counts warnings too. Even [] is insufficient on its own.
  if (strictPassed !== (issues.length === 0))
    return incomplete("error","严格模式结果与原理图 DRC 明细不一致，请人工复核。");
  const order = {fatalError:0,error:1,warn:2};
  const compare = (a:string,b:string) => a === b ? 0 : a < b ? -1 : 1;
  issues.sort((a,b) => order[a.type]-order[b.type] || compare(a.rule,b.rule) || compare(a.fingerprint,b.fingerprint));
  return {...method, status:"run", strictPassed, issueCount:issues.length, issues};
}
