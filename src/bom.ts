// A closed projection of native ISCH_PrimitiveComponent getters.
// This is NOT a parsed or exported manufacturing BOM.
export const bomFields = ["addIntoBom","manufacturer","manufacturerId","supplier","supplierId"] as const;
type BomField = typeof bomFields[number];
export type Bom = {addIntoBom:boolean|null} & Record<Exclude<BomField,"addIntoBom">,string|null>;
export type BomCoverage = "not-checked" | "partial" | "checked";
export type BomPath = `bom.${BomField}`;
const labels: Record<BomField,string> = {
  addIntoBom:"是否加入 BOM", manufacturer:"制造商", manufacturerId:"制造商编号",
  supplier:"供应商", supplierId:"供应商编号",
};

export function isBom(x: unknown): x is Bom {
  if (!x || typeof x !== "object" || Array.isArray(x) || Object.keys(x).length !== bomFields.length) return false;
  const raw = x as Record<string,unknown>;
  return bomFields.every(field => {
    const value = raw[field];
    return Object.hasOwn(raw,field) && (value === null ||
      (field === "addIntoBom" ? typeof value === "boolean" : typeof value === "string" && value.length <= 2048));
  });
}

// Use fixed field order for stable acquisition and same-digest consistency checks.
export const bomProjection = (bom?:Bom) => bom ? bomFields.map(k => bom[k]) : null;

type Known = {field:BomPath;label:string;before:string;after:string};
type Gap = {field:BomPath;label:string;before?:string;after?:string};
export function compareBom(a?:Bom,b?:Bom) {
  const changes:Known[] = [], gaps:Gap[] = [];
  for (const key of bomFields) {
    const old = a?.[key], next = b?.[key];
    const field:BomPath = `bom.${key}`;
    const label=labels[key];
    if (old == null || next == null) {
      gaps.push({field,label,...(old != null ? {before:String(old)} : {}),...(next != null ? {after:String(next)} : {})});
    } else if (old !== next) {
      changes.push({field,label,before:String(old),after:String(next)});
    }
  }
  return {changes,gaps};
}
