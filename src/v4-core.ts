import { compareBom, isBom, type Bom } from "./bom.ts";
import { sha256 } from "./v4-digest.ts";

type Pin = {number:string,net:string|null};
export type Part = {uid:string,slot:string,ref:string,primitive:string,device:string,value:string,bom:Bom,
  attributes?:Record<string,string|boolean|null>,pins:Pin[]};
type Page = {id:string,title:string,schematic:string,parts:Part[]};
export type Snapshot = {schemaVersion:4,project:string,issues:string[],pages:Page[],rawSha256?:string};
export type Policy = {schemaVersion:4,baseDigest:string,confirmed:boolean,
  required:{uid:string,slot:string,from:string,to:string}[]};
export type Finding = {severity:"block"|"review"|"info",type:string,message:string,page?:string,
  primitive?:string,uid?:string,slot?:string,ref?:string,before?:string,after?:string};
export type Result = {status:"pass"|"block"|"review",findings:Finding[],
  coverage:{pages:number,parts:number,devices:number,pins:number},
  baseDigest:string,candidateDigest:string,policyDigest:string};
type Row = {part:Part,page:Page};
const key = (...args:string[])=>JSON.stringify(args);
const sorted = (o:object)=>Object.entries(o).sort(([a],[b])=>a===b?0:a<b?-1:1);
export const MAX_V4_FIELD_LENGTH = 2048;
const strings = (...xs:unknown[])=>xs.every(x=>typeof x==="string" && x.length<=MAX_V4_FIELD_LENGTH);
const object = (v:any)=>!!v && typeof v==="object" && !Array.isArray(v);
const fields = (v:any,keys:string[],optional:string[]=[])=>object(v) &&
  keys.every(k=>Object.hasOwn(v,k)) && Object.keys(v).every(k=>keys.includes(k)||optional.includes(k));
const assigned = (s:string)=>s.length>0 && s===s.trim() && !/[\p{Cc}\p{Cf}\p{Cs}?？]/u.test(s) &&
  !/^(unknown|undefined|null|n\/?a|未知|未定义|-+)$/iu.test(s);

export function assertSnapshot(s:any):asserts s is Snapshot {
  if (!fields(s,["schemaVersion","project","pages","issues"],["rawSha256"]) || s.schemaVersion!==4 ||
    !strings(s.project) || !assigned(s.project) || !Array.isArray(s.issues) || !s.issues.every((i:any)=>strings(i)) ||
    !Array.isArray(s.pages) || s.rawSha256!==undefined && !/^[a-f0-9]{64}$/.test(s.rawSha256))
    throw Error("不是 V4 工程快照");
  for (const page of s.pages) {
    if (!fields(page,["id","title","schematic","parts"]) || !strings(page.id,page.title,page.schematic) ||
      !Array.isArray(page.parts)) throw Error("图页数据无效");
    for (const p of page.parts) {
      if (!fields(p,["uid","slot","primitive","ref","value","device","bom","pins"],["attributes"]) ||
        !strings(p.uid,p.slot,p.primitive,p.ref,p.value,p.device) || !isBom(p.bom) ||
        p.attributes!==undefined && (!object(p.attributes) || !Object.values(p.attributes).every(v=>
          v===null || typeof v==="boolean" || strings(v))) || !Array.isArray(p.pins) ||
        !p.pins.every((n:any)=>fields(n,["number","net"]) && strings(n.number) && (n.net===null||strings(n.net))))
        throw Error("V4 器件或引脚数据无效");
    }
  }
}

// Session/project IDs of temporary EDA clones and unrelated files are not design identity.
function digest(s:Snapshot) {
  assertSnapshot(s);
  const pages=s.pages.map(page=>JSON.stringify([page.id,page.schematic,page.title,
    page.parts.map(p=>JSON.stringify([p.uid,p.slot,p.primitive,p.ref,p.device,p.value,sorted(p.bom),
      sorted(p.attributes??{}),p.pins.map(n=>JSON.stringify([n.number,n.net])).sort()])).sort()])).sort();
  return sha256(JSON.stringify([4,pages,s.issues.slice().sort()]));
}
export function makePolicy(base:Snapshot):Policy {
  return {schemaVersion:4,baseDigest:digest(base),confirmed:false,required:[]};
}

function target({page,part}:Row) {
  const {uid,slot,primitive,ref}=part;
  return {uid,slot,primitive,ref,page:page.id};
}

// Scope a net to one schematic. Its member list is materialized only once,
// even for a ground rail with thousands of endpoints.
type Net = {name:string,members:string[]};
const evidenceLabels:Record<string,string>={
  "netlist-identity-mismatch":"网表缺少器件或身份不符，请核对“转到 PCB”属性和 UID",
  "unverified-pin":"部分引脚无法与网表对应",
  "ambiguous-pin-number":"同一物理器件的引脚编号缺失或重复",
  "unreadable-netlist":"无法读取原理图网表",
  "unverified-netlist":"网表的工程归属或结构无法确认",
  "extra-netlist-component":"网表出现未匹配的器件",
  "extra-netlist-pin":"网表出现未匹配的引脚",
  "missing-symbol-pins":"未读取到符号引脚",
  "unreadable-pins":"读取引脚失败",
  "unsupported-project-item":"存在尚未覆盖的工程类型",
  "unsupported-component":"存在尚未覆盖的图元类型",
  "inventory-cross-check":"图元清单与实际读取不一致，请等待同步后重试",
  "unbound-device":"存在未绑定器件的符号",
  "unassigned-identity":"存在未分配的 UID 或位号",
  "ambiguous-uid-slot":"分体槽位重复或同一 UID 对应多个位号",
  "duplicate-designator":"不同器件使用了相同位号",
  "unreadable-schematic":"原理图清单不完整",
  "unreadable-attribute":"器件属性无法读取",
  "unreadable-flag":"器件开关状态不明",
  "unreadable-association":"器件或封装关联无法读取",
  "unreadable-properties":"器件自定义属性无法读取",
};
function inventory(s:Snapshot,base:boolean,findings:Finding[]) {
  const pages=new Map<string,string>(), rows=new Map<string,Row>(), devices=new Map<string,Row>();
  const refs=new Map<string,string>(), numbers=new Set<string>(), nets=new Map<string,Net>();
  const endpoints=new Map<string,{row:Row,number:string,net:Net|null}>();
  const invalid=new Set<string>();
  let topologyIncomplete=false;
  const issue=(message:string,row?:Row,affectsTopology=true)=>{
    if (affectsTopology) topologyIncomplete=true;
    findings.push({severity:"review",type:"evidence",message:(base?"基线":"候选")+" · "+message,
      ...(!base && row ? target(row):{})});
  };
  // A missing material attribute cannot negate independently observed wiring.
  // Unknown causes still require manual review of the topology.
  for (const i of s.issues) issue(Object.hasOwn(evidenceLabels,i)?evidenceLabels[i]+" ["+i+"]":i,
    undefined,!["unreadable-attribute","unreadable-properties","unreadable-flag","unreadable-association"].includes(i));
  let count=0;
  for (const page of s.pages) {
    if (!assigned(page.id)||!assigned(page.schematic)||pages.has(page.id)) issue("图页身份有歧义");
    pages.set(page.id,page.schematic);
    const seen=new Set<string>();
    for (const part of page.parts) {
      count++;
      const row={page,part}, {uid,slot,ref,device,primitive,attributes}=part;
      const k=key(uid,slot), first=devices.get(uid), r=key(page.schematic,ref);
      if (!assigned(primitive)||seen.has(primitive)) issue("图元身份有歧义");
      seen.add(primitive);
      if (!assigned(uid)||!assigned(ref)||slot!==""&&!assigned(slot)||!assigned(device)||
          rows.has(k)||first && (!slot||!first.part.slot||first.page.schematic!==page.schematic||
          ref!==first.part.ref||device!==first.part.device)) {
        invalid.add(uid);
        issue("Unique ID、槽位、位号或器件绑定不明确 " + ref);
      }
      if (refs.has(r)&&refs.get(r)!==uid) issue("位号归属冲突 "+ref);
      refs.set(r,uid);
      devices.set(uid,row);
      rows.set(k,row);
      if (Object.values(part.bom).includes(null)||Object.values(attributes??{}).includes(null))
        issue(ref+" 属性证据不全",row,false);
      if (!part.pins.length) issue(ref+" 缺少引脚证据",row);
      for (const {number,net} of part.pins) {
        const pin=key(uid,number);
        if (!assigned(number)||numbers.has(pin)||net!==null&&!assigned(net)) {
          issue(ref+" 引脚重复或网络不明",row);
          invalid.add(uid);
          continue;
        }
        numbers.add(pin);
        const id=key(uid,slot,number);
        let group:Net|null=null;
        if (net!==null) {
          const n=key(page.schematic,net);
          group=nets.get(n)??{name:net,members:[]};
          group.members.push(id);
          nets.set(n,group);
        }
        endpoints.set(id,{row,number,net:group});
      }
    }
  }
  if (!count) issue("工程没有可验收器件");
  for (const n of nets.values()) n.members.sort();
  return {pages,rows,invalid,endpoints,topologyIncomplete,coverage:{pages:s.pages.length,parts:count,devices:devices.size,pins:endpoints.size}};
}

export function inspectBase(base:Snapshot) {
  assertSnapshot(base);
  const issues:Finding[]=[];
  const {coverage}=inventory(base,true,issues);
  return {coverage,issues};
}

export function reviewActive(base:Snapshot,candidate:Snapshot,policy:Policy):Result {
  const baseDigest=digest(base), candidateDigest=digest(candidate);
  const findings:Finding[]=[];
  const a=inventory(base,true,findings), b=inventory(candidate,false,findings);
  const result=():Result=>({
    status:findings.some(x=>x.severity==="block")?"block":findings.some(x=>x.severity==="review")?"review":"pass",
    coverage:b.coverage,findings,baseDigest,candidateDigest,policyDigest:sha256(JSON.stringify(policy)??"null")
  });
  const invalidPolicy=(reason:string)=>{
    findings.push({severity:"review",type:"policy",message:reason});
    return result();
  };
  if (!fields(policy,["schemaVersion","baseDigest","confirmed","required"]) || policy.schemaVersion!==4 ||
      policy.confirmed!==true || !Array.isArray(policy.required) || policy.baseDigest!==baseDigest)
    return invalidPolicy("请核实授权已确认且与当前基线一致");
  const goals=new Map<string,string>();
  for (const rule of policy.required) {
    if (!fields(rule,["uid","slot","from","to"])||!strings(rule.uid,rule.slot,rule.from,rule.to)||
        !rule.to.trim()||rule.from===rule.to) return invalidPolicy("改值授权格式或目标无效");
    const id=key(rule.uid,rule.slot), row=a.rows.get(id);
    if (!row || a.invalid.has(rule.uid) || goals.has(id) || row.part.value!==rule.from ||
        row.part.attributes?.valuePresent===false || row.part.attributes?.valuePresent===null)
      return invalidPolicy("授权重复或与基线器件不符");
    goals.set(id,rule.to);
  }
  const incomplete=a.topologyIncomplete||b.topologyIncomplete;
  const structural=(type:string,message:string,row?:Row)=>{
    findings.push({severity:incomplete?"review":"block",type,message,...(row?target(row):{})});
  };
  for (const [id,owner] of a.pages) if (b.pages.get(id)!==owner)
    structural("page-missing","图页消失或所属原理图变化 "+id);
  for (const id of b.pages.keys()) if (!a.pages.has(id)) structural("page-added","新增图页 "+id);
  for (const [id,old] of a.rows) {
    const prev=old.part, next=b.rows.get(id);
    if (a.invalid.has(prev.uid)||b.invalid.has(prev.uid)) continue;
    if (!next) { structural("part-missing","缺少器件或槽位 "+prev.ref+" "+prev.slot);continue; }
    const p=next.part;
    const change=(type:string,label:string,before:string,after:string,severity:Finding["severity"]="block")=>{
      findings.push({type,severity,message:p.ref+" · "+label+" "+before+" → "+after,before,after,...target(next)});
    };
    if (prev.ref!==p.ref) change("renumber","位号调整",prev.ref,p.ref,"info");
    if (old.page.schematic!==next.page.schematic) change("schematic","所属原理图",old.page.schematic,next.page.schematic);
    else if (old.page.id!==next.page.id) change("move","图页变更",old.page.title,next.page.title,"info");
    if (prev.device!==p.device) change("device","器件绑定",prev.device,p.device);
    for (const d of compareBom(prev.bom,p.bom).changes) change("bom",d.label,d.before,d.after);
    const left=prev.attributes??{}, right=p.attributes??{};
    for (const k of new Set([...Object.keys(left),...Object.keys(right)])) {
      const x=left[k], y=right[k];
      if (x!==y && x!==null && y!==null) change("attribute",k,String(x??"未设置"),String(y??"未设置"));
    }
    if (left.valuePresent===null || right.valuePresent===null) continue;
    const goal=goals.get(id);
    if (goal!==undefined) {
      if (p.value!==goal) change("target-missed","目标值未达成（目标 → 实际）",goal,p.value);
      else change("authorized","授权改值",prev.value,p.value,"info");
    } else if (prev.value!==p.value) change("value","未授权改值",prev.value,p.value);
  }
  for (const [id,row] of b.rows) if (!a.rows.has(id)) structural("part-added","新增器件或槽位 "+row.part.ref,row);

  // The first endpoint determines the sole possible equal network. Cache
  // failures too, so a single changed ground connection stays linear.
  const matched=new Map<Net,Net|null>();
  const describe=(net:Net|null,board:typeof a)=>{
    if (!net) return "悬空";
    const sample=net.members.slice(0,4).map(id=>{
      const p=board.endpoints.get(id)!;
      return p.row.part.ref+"."+p.number;
    });
    return net.name+" ("+net.members.length+" 脚 · "+sample.join(", ")+(net.members.length>4?" …":"")+")";
  };
  for (const [id,old] of a.endpoints) {
    const next=b.endpoints.get(id);
    if (!next) {
      const row=b.rows.get(key(old.row.part.uid,old.row.part.slot));
      if (row) structural("pin-missing",row.part.ref+" 缺少引脚 "+old.number,row);
      continue;
    }
    const x=old.net, y=next.net;
    if (!x&&!y) continue;
    if (x&&y) {
      if (!matched.has(x)) {
        matched.set(x,null);
        if (x.members.length===y.members.length && x.members.every((v,i)=>v===y.members[i])) {
          matched.set(x,y);
          if (x.name!==y.name) findings.push({type:"net-rename",severity:"info",
            message:"连接端点未变，网络更名 "+x.name+" → "+y.name,before:x.name,after:y.name,...target(next.row)});
        }
      }
      if (matched.get(x)===y) continue;
    }
    const before=describe(x,a), after=describe(y,b);
    findings.push({severity:incomplete?"review":"block",type:"connection",before,after,...target(next.row),
      message:next.row.part.ref+" 引脚 "+old.number+" 连接端点变化 "+before+" → "+after});
  }
  for (const [id,p] of b.endpoints) if (!a.endpoints.has(id) && a.rows.has(key(p.row.part.uid,p.row.part.slot)))
    structural("pin-added",p.row.part.ref+" 新增引脚 "+p.number,p.row);
  return result();
}
