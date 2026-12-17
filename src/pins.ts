/** Single-page pin connectivity, independent of the component/value review. */
export type PinAnchor = {ref: string; pin: string};
export type PinSnapshot = {
  schemaVersion: 1; source: "fixture" | "eda"; sha256: string; page: string; complete: boolean;
  components: {
    ref: string;
    // null: known isolated endpoint, not proof of a deliberate NC marker.
    pins: {number: string; net: string | null}[];
  }[];
};
export type PinPolicy = {
  schemaVersion: 1; baseSha256: string; confirmed: boolean; protected: PinAnchor[];
};
type PinFinding = {
  code: string; severity: "review" | "block"; message: string; ref?: string; pin?: string;
};
type Neighbors = {net: string | null; peers: PinAnchor[]};
type PinEvidence = PinAnchor & {
  before: Neighbors; after: Neighbors; added: PinAnchor[]; removed: PinAnchor[];
};
export type PinReport = {
  schemaVersion: 1; status: "pass" | "review" | "block";
  source: PinSnapshot["source"] | "mixed" | "unknown";
  findings: PinFinding[]; coverage: {requested: number; checked: number}; evidence: PinEvidence[];
};

type Obj = Record<string, unknown>;
const object = (x: unknown): x is Obj => x !== null && typeof x === "object" && !Array.isArray(x);
const shape = (x: unknown, keys: string[]): x is Obj =>
  object(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const hash = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const id = (x: unknown): x is string =>
  typeof x === "string" && x.length > 0 && x.length < 256 && x.trim() === x &&
  !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x) && !/^(?:unknown|undefined|null|n\/?a|未知|未定义|[-?？]+)$/iu.test(x);
const assigned = (x: unknown): x is string => id(x) && !/[?？]/.test(x);
export { id as pinIdentifier, assigned as assignedPinIdentifier };
const key = ({ref,pin}: PinAnchor) => JSON.stringify([ref,pin]);
const issue = (code: string, message: string, anchor?: PinAnchor): PinFinding =>
  ({code,severity:"review",message,...anchor});

function sourceOf(x: unknown) {
  return object(x) && (x.source === "eda" || x.source === "fixture") ? x.source : "unknown";
}

function readPolicy(x: unknown): PinPolicy | PinFinding {
  if (!shape(x, ["schemaVersion","baseSha256","confirmed","protected"]) || x.schemaVersion !== 1 ||
      !hash(x.baseSha256) || typeof x.confirmed !== "boolean" || !Array.isArray(x.protected)) {
    return issue("invalid-policy","引脚授权格式不合法，请检查版本、摘要和目标清单。");
  }
  if (!x.confirmed) return issue("unconfirmed","未确认引脚保护范围。");
  if (!x.protected.length) return issue("empty-policy","未指定受保护引脚，不能判定通过。");
  const seen = new Set<string>();
  const anchors: PinAnchor[] = [];
  for (const target of x.protected) {
    if (!shape(target, ["ref","pin"]) || !assigned(target.ref) || !assigned(target.pin)) {
      return issue("invalid-target","保护清单中有无法识别的位号或引脚号。");
    }
    const anchor = {ref:target.ref,pin:target.pin};
    const k = key(anchor);
    if (seen.has(k)) return issue("duplicate-target","保护清单中有重复引脚。",anchor);
    seen.add(k);
    anchors.push(anchor);
  }
  return {schemaVersion:1,baseSha256:x.baseSha256,confirmed:true,protected:anchors};
}

// Group by exact net identifiers *within one snapshot*. Never collapse an
// unidentified endpoint: it could be the peer that distinguishes two graphs.
type Graph = {
  page: string; sha256: string;
  nets: Map<string,string | null>; groups: Map<string,PinAnchor[]>;
};
function graph(x: unknown, label: string): Graph | PinFinding {
  if (!shape(x, ["schemaVersion","source","sha256","page","complete","components"]) || x.schemaVersion !== 1 ||
      sourceOf(x) === "unknown" || !hash(x.sha256) || !id(x.page) || !Array.isArray(x.components)) {
    return issue("invalid-snapshot",label+"：不是有效的单页引脚快照。");
  }
  if (x.complete !== true || !x.components.length) {
    return issue("incomplete-snapshot",label+"：不能证明已采集本页全部端点。");
  }
  const refs = new Set<string>();
  const nets = new Map<string,string | null>();
  const groups = new Map<string,PinAnchor[]>();
  for (const part of x.components) {
    if (!shape(part, ["ref","pins"]) || !assigned(part.ref) || !Array.isArray(part.pins) || !part.pins.length) {
      return issue("invalid-component",label+"：器件位号不确定或缺少引脚清单。");
    }
    if (refs.has(part.ref)) return issue("duplicate-ref",label+"：器件位号重复，无法唯一识别。");
    refs.add(part.ref);
    for (const pin of part.pins) {
      if (!shape(pin, ["number","net"]) || !assigned(pin.number)) {
        return issue("invalid-pin",label+"：引脚号不确定或未提供网络观测。");
      }
      const anchor = {ref:part.ref,pin:pin.number};
      const k = key(anchor);
      if (nets.has(k)) return issue("duplicate-pin",label+"：器件内引脚号重复。",anchor);
      const net = pin.net;
      if (net !== null && !id(net)) {
        return issue("unknown-net",label+"：网络标识不确定，不能推断该引脚悬空。",anchor);
      }
      nets.set(k,net);
      if (net !== null) {
        if (!groups.has(net)) groups.set(net,[]);
        groups.get(net)!.push(anchor);
      }
    }
  }
  for (const members of groups.values()) {
    members.sort((a,b) => a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : a.pin < b.pin ? -1 : a.pin > b.pin ? 1 : 0);
  }
  return {page:x.page,sha256:x.sha256,nets,groups};
}

function sameObservation(a: Graph, b: Graph): boolean {
  if (a.nets.size !== b.nets.size) return false;
  for (const [endpoint,net] of a.nets) if (b.nets.get(endpoint) !== net) return false;
  return true;
}

function group(g: Graph, net: string | null): PinAnchor[] {
  // Isolated pins have no peers; null is never a shared net.
  return net === null ? [] : g.groups.get(net)!;
}

export function compareProtectedPins(base: unknown, candidate: unknown, policy: unknown): PinReport {
  const left = sourceOf(base), right = sourceOf(candidate);
  const source = left === right ? left : left === "unknown" || right === "unknown" ? "unknown" : "mixed";
  const requested = object(policy) && Array.isArray(policy.protected) ? policy.protected.length : 0;
  const report = (findings: PinFinding[], evidence: PinEvidence[] = []): PinReport => ({
    schemaVersion:1,source,
    status:findings.some(f => f.severity === "block") ? "block" : findings.length ? "review" : "pass",
    coverage:{requested,checked:evidence.length},findings,evidence,
  });
  const auth = readPolicy(policy);
  if ("code" in auth) return report([auth]);
  const a = graph(base,"基线");
  if ("code" in a) return report([a]);
  const b = graph(candidate,"候选");
  if ("code" in b) return report([b]);
  if (source === "mixed") return report([issue("mixed-source","演示数据和 EDA 证据不能混用。")]);
  if (a.sha256 !== auth.baseSha256) return report([issue("baseline-mismatch","授权绑定的基线摘要不匹配。")]);
  if (a.page !== b.page) return report([issue("page-mismatch","图页不同，不支持跨页配对。")]);
  if (source === "eda" && a.sha256 === b.sha256 && !sameObservation(a,b)) {
    return report([issue("inconsistent-same-digest","相同 EDA 摘要下的引脚观测不一致，请重新采集。")]);
  }

  const findings: PinFinding[] = [], evidence: PinEvidence[] = [];
  // A large shared rail protected at every endpoint expands quadratically.
  // Refuse oversized reports rather than silently truncate a peer list.
  let remaining = 100_000;
  for (const anchor of auth.protected) {
    const k = key(anchor);
    const oldNet = a.nets.get(k), newNet = b.nets.get(k);
    if (oldNet === undefined || newNet === undefined) {
      findings.push(issue("missing-anchor","基线或候选缺少受保护引脚，不能推断断线。",anchor));
      continue;
    }
    const oldGroup = group(a,oldNet), newGroup = group(b,newNet);
    remaining -= 1 + oldGroup.length + newGroup.length;
    if (remaining < 0) return report([issue("evidence-limit","对端证据过多，请拆分保护清单再核对。")]);
    const before = {net:oldNet, peers:oldGroup.filter(p => key(p) !== k)};
    const after = {net:newNet, peers:newGroup.filter(p => key(p) !== k)};
    const removed = before.peers.filter(p => newNet === null || b.nets.get(key(p)) !== newNet);
    const added = after.peers.filter(p => oldNet === null || a.nets.get(key(p)) !== oldNet);
    evidence.push({...anchor,before,after,added,removed});
    if (added.length || removed.length) {
      findings.push({...anchor,code:"pin-connectivity-changed",severity:"block",
        message:"受保护引脚的同网对端集合发生变化。"});
    } else if ((oldNet === null) !== (newNet === null)) {
      findings.push(issue("isolated-net-state-changed","两版均未观测到对端，但引脚在悬空与单端网络之间变化，不能确认改接。",anchor));
    }
  }
  return report(findings,evidence);
}
