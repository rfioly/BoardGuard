/** Pure comparison. The CLI validates the JSON schema before calling review. */
import { bomProjection, compareBom, type Bom, type BomCoverage, type BomPath } from "./bom.ts";
import { materialFields, replacementDeviceFields, type MaterialEndpoint, type MaterialReplacement, type Policy, type Required, type Target } from "./material-policy.ts";
type Component = {ref: string; kind: string; value: string; bom?: Bom; device?: {
  name:string|null; deviceUuid:string|null; deviceLibraryUuid:string|null; valuePresent:boolean;
}};
type Page = {id: string; components: Component[]; issues?:string[]};
type Snapshot = {
  schemaVersion: 1 | 2 | 3; source: "fixture" | "eda"; sha256: string;
  expectedPages: string[]; pages: Page[];
};
type Finding = {
  type: string; severity: "info" | "review" | "block"; message: string;
  page?: string; ref?: string; field?: string;
  before?: string; after?: string; expected?: string;
};
type Result = {
  schemaVersion: 1; status: "pass" | "review" | "block";
  coverage: {expectedPages: string[]; comparedPages: string[]; pins: "not-checked"; bom?: BomCoverage};
  evidence: "fixture" | "eda" | "mixed"; findings: Finding[];
};

// Canonical coefficient + base-ten exponent; no floats, rounding or tolerance.
// Require a whole token: never parse just the numeric prefix of "2k ±1%".
const exponent: Record<string, number> = {"": 0, m: -3, k: 3, K: 3, M: 6, G: 9};
export function ohms(text: string): string | undefined {
  const parsed = /^(\d+)(?:\.(\d+))?(?:[ \t]*([mkKMG]))?(?:[ \t]*(?:Ω|Ω|[oO][hH][mM][sS]?))?$/.exec(text.trim());
  if (!parsed) return undefined;
  const [, whole, fraction = "", unit = ""] = parsed;
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return "0";
  let end = digits.length;
  while (digits[end - 1] === "0") end--;
  return digits.slice(0, end) + "e" + (exponent[unit] - fraction.length + digits.length - end);
}
export function equivalentValue(kind: string, left: string, right: string): boolean | undefined {
  if (kind !== "resistor") return left === right;
  const a = ohms(left), b = ohms(right);
  return a === undefined || b === undefined ? undefined : a === b;
}

// A duplicate key is ambiguous, never "last entry wins". Map also permits
// literal identifiers like "__proto__"; tuple keys avoid separator collisions.
function index<T>(items: T[], key: (item: T) => string): Map<string, T | null> {
  const out = new Map<string, T | null>();
  for (const item of items) {
    const k = key(item);
    out.set(k, out.has(k) ? null : item);
  }
  return out;
}
const targetKey = ({page, ref}: Pick<Target,"page"|"ref">) => JSON.stringify([page, ref]);
const union = (...lists: Iterable<string>[]) => [...new Set(lists.flatMap(xs => [...xs]))].sort();
const unassigned = (ref: string) => /[?？]/.test(ref);
function ambiguous(parts: Map<string, Component | null>) {
  for (const [ref, part] of parts) if (part === null || unassigned(ref)) return true;
  return false;
}

function canonicalProjection(snapshot: Snapshot): string {
  const rows = snapshot.pages.map(page => JSON.stringify([
    page.id,
    page.components.map(c => JSON.stringify([c.ref,c.kind,c.value,bomProjection(c.bom)])).sort(),
  ])).sort();
  return JSON.stringify([[...snapshot.expectedPages].sort(), rows]);
}

function materialMatch(part:Component, goals:MaterialEndpoint): { state: boolean|undefined; differences: string[] } {
  let uncertain = false;
  const differences: string[] = [];
  const sameValue = equivalentValue(part.kind,part.value,goals.value);
  if (!part.value.trim() || part.device?.valuePresent === false || sameValue === undefined) uncertain = true;
  else if (!sameValue) differences.push("value");
  for (const k of materialFields) {
    if (goals[k] === undefined) continue;
    const actual = part.bom?.[k];
    if (actual == null) uncertain = true;
    else if (actual !== goals[k]) differences.push("bom." + k);
  }
  for (const k of replacementDeviceFields) {
    if (goals[k] === undefined) continue;
    const actual = part.device?.[k];
    if (actual == null) uncertain = true;
    else if (actual !== goals[k]) differences.push("device." + k);
  }
  return {state:differences.length ? false : uncertain ? undefined : true,differences};
}
const materialSummary = (p:Record<string,unknown>) => JSON.stringify(p);
const observedMaterial = (c?:Component) => c && materialSummary({
  value:c.value, supplierId:c.bom?.supplierId, manufacturerId:c.bom?.manufacturerId,
  ...(c.bom?.supplier != null ? {supplier:c.bom.supplier} : {}),
  ...(c.bom?.manufacturer != null ? {manufacturer:c.bom.manufacturer} : {}),
  ...Object.fromEntries(replacementDeviceFields.filter(k=>c.device?.[k] != null).map(k=>[k,c.device![k]])),
});

// Same nonempty binding plus no evidence of any identifier change cannot
// prove that an authorized schematic value edit actually changed the part.
function sameBoundPart(before:Bom|undefined,after:Bom|undefined):boolean {
  const keys = ["supplierId","manufacturerId"] as const;
  const both = keys.map(k=>[before?.[k],after?.[k]] as const);
  return both.some(([a,b])=>a != null && a.trim().length > 0 && a === b) &&
    !both.some(([a,b])=>a != null && b != null && a !== b);
}

export function review(base: Snapshot, candidate: Snapshot, policy: Policy): Result {
  const checkBom = base.schemaVersion >= 2 || candidate.schemaVersion >= 2;
  let comparedBom = 0, missingBom = false;
  const evidence = base.source === candidate.source ? base.source : "mixed";
  const findings: Finding[] = [];
  if ((base.schemaVersion === 1) !== (candidate.schemaVersion === 1)) {
    missingBom = true;
    findings.push({type:"bom-snapshot-version",severity:"review",
      message:"一侧为不含 BOM 观测的旧版快照，请用同一版本重新采集。"});
  }
  const required = index<Required>(policy.required, targetKey);
  const allowed = new Set(policy.allow.map(targetKey));
  const replacementRules = policy.schemaVersion === 2 ? policy.replacements : [];
  const replacement = index<MaterialReplacement>(replacementRules,targetKey);
  const rules = new Map<string, Set<string>>();
  let trusted = true;

  if (policy.confirmed !== true) {
    trusted = false;
    findings.push({type:"unconfirmed", severity:"review", message:"尚未确认改版授权，差异仅供核对。"});
  }
  if (base.sha256 !== policy.baseSha256) {
    trusted = false;
    findings.push({type:"baseline-mismatch", severity:"review", before:base.sha256, expected:policy.baseSha256,
      message:"授权绑定的基线摘要不匹配，请核对工程版本。"});
  }
  if (evidence === "mixed") {
    trusted = false;
    findings.push({type:"mixed-source", severity:"review", message:"演示数据和 EDA 快照混用，不能据此验收。"});
  }
  if (evidence === "eda" && base.sha256 === candidate.sha256 && canonicalProjection(base) !== canonicalProjection(candidate)) {
    trusted = false;
    findings.push({type:"inconsistent-same-digest", severity:"review",
      message:"两份 EDA 快照的工程摘要相同但读取结果不同，可能有快照缺失或采集不一致。请重新采集。"});
  }
  for (const rule of [...policy.required, ...policy.allow, ...replacementRules]) {
    const {page, ref} = rule;
    if (!rules.has(page)) rules.set(page, new Set());
    rules.get(page)!.add(ref);
  }

  const manifestA = index(base.expectedPages, id => id);
  const manifestB = index(candidate.expectedPages, id => id);
  const pagesA = index(base.pages, p => p.id);
  const pagesB = index(candidate.pages, p => p.id);
  const expectedPages = union(manifestA.keys(), manifestB.keys());
  const comparedPages: string[] = [];
  if (!expectedPages.length) {
    findings.push({type:"empty-coverage", severity:"review", message:"图页清单为空，不能证明覆盖范围。"});
  }

  for (const page of union(expectedPages, pagesA.keys(), pagesB.keys(), rules.keys())) {
    const oldPage = pagesA.get(page), newPage = pagesB.get(page);
    const a = index(oldPage?.components ?? [], c => c.ref);
    const b = index(newPage?.components ?? [], c => c.ref);
    // A false precondition invalidates the authorization even if the
    // candidate later removed this component, changed its type or lost a page.
    const mismatches = new Set<string>();
    for (const ref of rules.get(page) ?? []) {
      const target: Target = {page, ref, field:"value"};
      const k = targetKey(target);
      const rule = required.get(k), change = replacement.get(k);
      const original = a.get(ref);
      const current = manifestB.get(page) ? b.get(ref) : undefined;
      if (rule === null || change === null || (change && (rule || allowed.has(k)))) {
        trusted = false;
        mismatches.add(ref);
        findings.push({...target, type:"duplicate-target", severity:"review",
          message:"同一目标有重叠或重复的必改/换料授权，请先合并授权。"});
      } else if (change) {
        const observed = original && manifestA.get(page) && !unassigned(ref)
          ? materialMatch(original,change.from).state : undefined;
        if (observed !== true) {
          trusted = false;
          mismatches.add(ref);
          findings.push({...target, field:"material", type:observed === false ? "replacement-from-mismatch" : "replacement-from-unavailable",
            severity:"review", before:observedMaterial(original ?? undefined), after:observedMaterial(current ?? undefined),
            expected:materialSummary(change.from),
            message:observed === false ? "基线参数或料号不符，请重新确认换料授权。" : "换料授权的基线参数或料号证据不足，无法确认授权前提。"});
        }
      } else if (rule && original && manifestA.get(page) && !unassigned(ref)) {
        const start = equivalentValue(original.kind, original.value, rule.from);
        if (start !== true) {
          trusted = false;
          mismatches.add(ref);
          findings.push({...target, type:start === false ? "from-mismatch" : "unknown-quantity",
            severity:"review", before:original.value, ...(current ? {after:current.value} : {}), expected:rule.from,
            message:start === false ? "基线值与授权的起始值不符，请重新确认授权。"
              : "无法复核授权的起始电阻值，不能据此作违规裁决。"});
        }
      }
    }
    if (oldPage === null || newPage === null || manifestA.get(page) === null || manifestB.get(page) === null) {
      findings.push({type:"duplicate-page", severity:"review", page, message:"图页 ID 重复，无法唯一配对。"});
      continue;
    }
    if (!manifestA.has(page) || !manifestB.has(page)) {
      findings.push({type:"page-scope", severity:"review", page, message:"图页不在双方共同声明的清单内，请核对覆盖范围。"});
      continue;
    }
    if (!oldPage || !newPage) {
      const missing = !oldPage && !newPage ? "双方" : !oldPage ? "基线" : "候选";
      findings.push({type:"missing-page", severity:"review", page, message:missing + "缺少整页数据，不能据此推断增删。"});
      continue;
    }
    if (!oldPage.components.length && !newPage.components.length) {
      const observedEmpty = base.schemaVersion === 3 && candidate.schemaVersion === 3 &&
        oldPage.issues?.length === 0 && newPage.issues?.length === 0;
      if (!observedEmpty) {
        findings.push({type:"empty-page", severity:"review", page, message:"两个版本均无器件，无法核实图页覆盖。"});
        continue;
      }
      if (!rules.get(page)?.size) {
        comparedPages.push(page);
        continue;
      }
    }

    const ambiguousA = ambiguous(a), ambiguousB = ambiguous(b);
    let complete = !ambiguousA && !ambiguousB;
    for (const ref of union(a.keys(), b.keys(), rules.get(page) ?? [])) {
      const oldPart = a.get(ref), newPart = b.get(ref);
      const target: Target = {page, ref, field:"value"};
      const key = targetKey(target);
      const rule = required.get(key), change = replacement.get(key);
      if (oldPart === null || newPart === null || unassigned(ref)) {
        complete = false;
        findings.push({type:"uncertain-identity", severity:"review", page, ref, message:"位号重复或未分配，不能唯一识别器件。"});
        continue;
      }
      // R1 -> R? is not proof of a deletion. Still compare independently
      // identified pairs on this page; a known edit elsewhere can block.
      if ((!oldPart && ambiguousA) || (!newPart && ambiguousB)) {
        findings.push({type:"unpaired", severity:"review", page, ref, field:"presence",
          message:"本页存在不确定位号，无法断定未配对器件是否增删。"});
        continue;
      }
      if (!oldPart && !newPart) {
        findings.push({...target, type:"absent-target", severity:rule || change ? "block" : "review",
          message:"两个版本均找不到授权条目中的器件。"});
        continue;
      }
      if (!oldPart || !newPart) {
        findings.push({type:oldPart ? "removed" : "added", severity:"block", page, ref, field:"presence",
          ...(oldPart ? {before:oldPart.kind + " · " + oldPart.value} : {after:newPart!.kind + " · " + newPart!.value}),
          message:oldPart ? "候选版本删除了器件，改值授权不包含删除。" : "候选版本新增了器件，改值授权不包含新增。"});
        continue;
      }
      // The joint rule covers only listed, observed fields and only when
      // both endpoints match. Allowed Value edits are not material permission.
      const declaredMaterial = new Set<BomPath>();
      const nextMaterial = change && !mismatches.has(ref) && oldPart.kind === newPart.kind
        ? materialMatch(newPart,change.to) : null;
      if (nextMaterial && nextMaterial.state !== false && change) {
        for (const f of materialFields) if (change.to[f] !== undefined) declaredMaterial.add(`bom.${f}`);
      }
      if (checkBom) {
        const {changes,gaps} = compareBom(oldPart.bom,newPart.bom);
        comparedBom++;
        for (const {label,...item} of gaps) {
          missingBom = true;
          complete = false;
          findings.push({type:"bom-unavailable",severity:"review",page,ref,...item,
            message:"无法核实 BOM 字段「"+label+"」，不能视作未变。"});
        }
        for (const {label,...item} of changes) {
          if (declaredMaterial.has(item.field)) {
            const fullyVerified = nextMaterial?.state === true;
            findings.push({type:fullyVerified ? "bom-replacement-authorized" : "bom-replacement-pending",
              severity:fullyVerified ? "info" : "review",page,ref,...item,
              message:fullyVerified ? "BOM 字段「"+label+"」符合明确的联合换料目标。"
                : "BOM 字段「"+label+"」符合声明，但联合换料目标尚未全部核实。"});
            continue;
          }
          findings.push({type:"bom-changed",severity:"block",page,ref,...item,
            message:item.field === "bom.addIntoBom"
              ? (item.after === "true" ? "器件改为加入 BOM，改值授权不包含此项。" : "器件改为不加入 BOM，改值授权不包含此项。")
              : "BOM 字段「"+label+"」变化，改值授权不包含此项。"});
        }
      }
      const before = oldPart.value, after = newPart.value;
      const diff = {...target, before, after};
      if (oldPart.kind !== newPart.kind) {
        findings.push({type:"kind-changed", severity:"block", page, ref, field:"kind", before:oldPart.kind, after:newPart.kind,
          message:"器件类型变化，改值授权不包含更换类型。"});
        if (before !== after || rule || change) findings.push({...diff, type:"kind-value", severity:"review",
          message:"类型变化后无法按同类器件核对参数。"});
        continue;
      }
      if (evidence === "eda" && oldPart.kind === "resistor" && (!before.trim() || !after.trim())) {
        complete = false;
        findings.push({...diff, type:"missing-value", severity:"review",
          message:"真实采集未提供电阻值，不能据此证明该字段保持不变。"});
        continue;
      }
      if (equivalentValue(oldPart.kind, before, after) === false && sameBoundPart(oldPart.bom,newPart.bom)) {
        findings.push({...diff,type:"value-changed-without-part-change",severity:"review",
          message:"参数值已变化，但仍观察到相同的已绑定料号且未观察到其它料号变化；请人工确认实际选料。"});
      }
      if (mismatches.has(ref)) continue;
      if (change) {
        const next = nextMaterial!;
        findings.push({...diff, field:"material",
          type:next.state === true ? "replacement-target-met" : next.state === false ? "replacement-target-missed" : "replacement-target-unavailable",
          severity:next.state === true ? "info" : next.state === false ? "block" : "review",
          before:observedMaterial(oldPart), after:observedMaterial(newPart), expected:materialSummary(change.to),
          message:next.state === true ? "观察到的参数和料号符合明确的联合换料目标；未验证物料适用性。"
            : next.state === false ? "联合换料目标未达成：" + next.differences.join("、") + "。"
            : "联合换料目标的参数或料号证据不完整。"});
      } else if (rule) {
        const start = equivalentValue(oldPart.kind, before, rule.from), end = equivalentValue(newPart.kind, after, rule.to);
        if (start === undefined || end === undefined) {
          findings.push({...diff, type:"unknown-quantity", severity:"review", expected:rule.to,
            message:"无法精确解析必改项的电阻值，不猜测单位。"});
        } else {
          findings.push({...diff, type:end ? "target-met" : "target-missed", severity:end ? "info" : "block",
            expected:rule.to, message:end ? "观察值符合指定的前后值。" : "未达到必改目标。"});
        }
      } else if (before !== after) {
        const same = equivalentValue(oldPart.kind, before, after);
        if (same === true) {
          findings.push({...diff, type:"equivalent", severity:"info", message:"电阻值等价，仅写法变化。"});
        } else if (same === undefined) {
          const authorized = allowed.has(key);
          if (authorized) complete = false;
          findings.push({...diff, type:"unknown-quantity", severity:"review",
            message: authorized ? "该电阻在允许改值清单内，但无法解析前后阻值，不能据此通过验收。"
              : "受保护电阻的文字改变，无法判明数值是否等价。"});
        } else if (allowed.has(key)) {
          findings.push({...diff, type:"allowed", severity:"info", message:"该字段在允许改值清单内；未指定目标阻值。"});
        } else {
          findings.push({...diff, type:"unauthorized", severity:"block", message:"受保护的值发生变化，未列入授权范围。"});
        }
      }
    }
    if (complete) comparedPages.push(page);
  }
  // Trust is global, coverage is local. A missing page cannot erase a known
  // violation elsewhere, but an invalid authorization cannot prove a violation.
  if (!trusted) {
    for (const f of findings) if (f.severity === "block") f.severity = "review";
  }
  const status = findings.some(f => f.severity === "block") ? "block"
    : findings.some(f => f.severity === "review") ? "review" : "pass";
  // A presence change blocks independently, but that component has no
  // counterpart on which to check BOM. A Value-only gap is not a BOM gap.
  const bomGaps = new Set(["duplicate-page","page-scope","missing-page","empty-page","mixed-source",
    "inconsistent-same-digest","unpaired","uncertain-identity","removed","added"]);
  const bom:BomCoverage = !checkBom ? "not-checked" :
    missingBom || !comparedBom || findings.some(f=>bomGaps.has(f.type)) ? "partial" : "checked";
  return {schemaVersion:1, status, coverage:{expectedPages, comparedPages, pins:"not-checked",bom}, findings, evidence};
}
