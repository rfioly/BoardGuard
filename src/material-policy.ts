// Authorization for schematic review. Exact material substitutions are
// opt-in; they are not inferred from a value change, nor from model output.
export type Target = {page: string; ref: string; field: "value"};
export type Required = Target & {from: string; to: string};
export type MaterialEndpoint = {
  value: string; supplierId: string; manufacturerId: string;
  supplier?: string; manufacturer?: string;
  name?: string; deviceUuid?: string; deviceLibraryUuid?: string;
};
export type MaterialReplacement = Pick<Target,"page"|"ref"> & {
  from: MaterialEndpoint; to: MaterialEndpoint;
};
type SharedPolicy = {baseSha256: string; confirmed: boolean; required: Required[]; allow: Target[]};
export type Policy = SharedPolicy & (
  {schemaVersion: 1} | {schemaVersion: 2; replacements: MaterialReplacement[]}
);

type Row = Record<string,unknown>;
const text = (v:unknown,blank = false): v is string =>
  typeof v === "string" && v.trim() === v && (blank || v.length > 0) &&
  v.length < 256 && !/[\p{Cc}\p{Cf}]/u.test(v);
function row(v:unknown, necessary:readonly string[], label:string, optional:readonly string[]=[]):Row {
  if (!v || typeof v !== "object" || Array.isArray(v) ||
      !necessary.every(k => Object.hasOwn(v,k)) ||
      Object.keys(v).some(k => !necessary.includes(k) && !optional.includes(k))) {
    throw new Error(label + " 缺少字段或包含未知字段");
  }
  return v as Row;
}
function array(v:unknown,label:string):unknown[] {
  if (!Array.isArray(v)) throw new Error(label + " 应为数组");
  return v;
}
const ids = (r:Row) => text(r.page) && text(r.ref);
export const materialFields = ["supplierId","manufacturerId","supplier","manufacturer"] as const;
export const replacementDeviceFields = ["name","deviceUuid","deviceLibraryUuid"] as const;
const optionalMaterialFields = ["supplier","manufacturer",...replacementDeviceFields] as const;

function materialEndpoint(raw:unknown,label:string):MaterialEndpoint {
  const e = row(raw,["value","supplierId","manufacturerId"],label,optionalMaterialFields);
  if (!text(e.value) || !text(e.supplierId,true) || !text(e.manufacturerId,true) ||
      (!e.supplierId && !e.manufacturerId) ||
      (Object.hasOwn(e,"supplier") && !text(e.supplier,true)) ||
      (Object.hasOwn(e,"manufacturer") && !text(e.manufacturer,true)) ||
      replacementDeviceFields.some(k=>Object.hasOwn(e,k) && !text(e[k]))) {
    throw new Error(label + " 需明确阻值/参数值和两个料号字段，且至少填一个料号");
  }
  return e as MaterialEndpoint;
}

export function validateMaterialPolicy(raw:unknown): asserts raw is Policy {
  const v2 = !!raw && typeof raw === "object" && (raw as Row).schemaVersion === 2;
  const p = row(raw,["schemaVersion","baseSha256","confirmed","required","allow",...(v2 ? ["replacements"] : [])],"授权");
  if ((p.schemaVersion !== 1 && p.schemaVersion !== 2) ||
      typeof p.baseSha256 !== "string" || !/^[a-f0-9]{64}$/.test(p.baseSha256) ||
      typeof p.confirmed !== "boolean") {
    throw new Error("授权版本、基线摘要或确认标记不合法");
  }
  for (const key of ["required","allow"]) {
    for (const item of array(p[key],"授权 " + key)) {
      const r = row(item,["page","ref","field",...(key === "required" ? ["from","to"] : [])],"授权条目");
      if (!ids(r) || r.field !== "value") throw new Error("授权图页、器件或字段不合法");
      if (key === "required" && (!text(r.from) || !text(r.to)))
        throw new Error("授权前后值不能为空");
    }
  }
  if (v2) {
    for (const item of array(p.replacements,"联合换料授权")) {
      const r = row(item,["page","ref","from","to"],"联合换料授权条目");
      if (!ids(r)) throw new Error("联合换料授权须指定单一图页和位号");
      const from = materialEndpoint(r.from,"批准的换料起点");
      const to = materialEndpoint(r.to,"批准的换料目标");
      if (!((to.supplierId && from.supplierId !== to.supplierId) ||
            (to.manufacturerId && from.manufacturerId !== to.manufacturerId))) {
        throw new Error("联合换料必须明确至少一个变化后的非空料号");
      }
      if (optionalMaterialFields.some(k=>Object.hasOwn(from,k) !== Object.hasOwn(to,k))) {
        throw new Error("联合换料的供应商、制造商或器件字段须成对声明");
      }
    }
  }
}
