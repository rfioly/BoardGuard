import { ratingKeys } from "./device-capture.ts";
import { parseStrictJson } from "./strict-json.ts";

/**
 * A single read-only pass. The CLI and sidebar both take two matching samples.
 * The CLI sends the stripped function plus its two static dependencies, never
 * user-supplied data or code. Keep Node-specific logic in v4-native.ts.
 */
export async function captureActive(eda:any, onProgress?:(p:{page:number,total:number,parts:number})=>void):Promise<any> {
  const id = (x:any) => typeof x === "string" && x.length > 0 && x.length < 256 && x === x.trim() &&
    !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x) && !/^(?:unknown|undefined|null|n\/?a|未知|未定义|[-?？]+)$/iu.test(x);
  const obj = (x:any) => !!x && typeof x === "object" && !Array.isArray(x);
  const cmp = (a:string,b:string) => a === b ? 0 : a < b ? -1 : 1;
  const issues = new Set<string>();
  let project:any;
  for (let i=0; i<8; i++) {
    if (i) await new Promise(done => setTimeout(done,500));
    // Guard the sidebar even when the bridge fails to settle its own timeout.
    let timer:ReturnType<typeof setTimeout> | undefined;
    try {
      const ready = await Promise.race([
        eda.dmt_Project.waitForReady(undefined,2000),
        new Promise((_,reject) => {
          timer = setTimeout(()=>reject(new Error("等待工程就绪超时，请检查 EDA 连接")),3000);
        }),
      ]);
      if (ready !== true) continue;
    } finally { clearTimeout(timer); }
    project = await eda.dmt_Project.getCurrentProjectInfo();
    if (project) break;
  }
  if (!id(project?.uuid) || !Array.isArray(project.data)) throw new Error("工程未就绪");
  const pages:any[] = [];
  const seen = new Set<string>();
  for (const item of project.data) {
    if (["PCB","CBB PCB","Panel"].includes(item?.itemType) && !item.schematic && !item.page) continue;
    const sch = item?.schematic ?? item;
    if (item?.itemType !== undefined && !["Board","Schematic"].includes(item.itemType))
      issues.add("unsupported-project-item");
    if (!id(sch?.uuid) || !Array.isArray(sch.page) || !sch.page.length) {
      issues.add("unreadable-schematic");
      continue;
    }
    if (sch.parentProjectUuid && sch.parentProjectUuid !== project.uuid) throw new Error("原理图归属不一致");
    for (const page of sch.page) {
      if (!id(page?.uuid) || seen.has(page.uuid) || page.parentSchematicUuid && page.parentSchematicUuid !== sch.uuid)
        throw new Error("图页标识或归属不一致");
      seen.add(page.uuid);
      const title = typeof page.title === "string" ? page.title : typeof page.name === "string" ? page.name : "";
      pages.push({id:page.uuid,title,schematic:sch.uuid,parts:[]});
    }
  }
  if (!pages.length) throw new Error("未找到原理图页");
  pages.sort((a,b) => cmp(a.schematic,b.schematic) || cmp(a.id,b.id));
  const marks = new Set(["diffPairsFlag","sheet","netflag","netport","nonElectrical_symbol","offPageConnector","short_symbol"]);
  // All pages of one schematic contribute to the same exported UID/pin map.
  const inventory = new Map<string,{ref:string,slots:Set<string>,numbers:Set<string>}>();
  const refs = new Map<string,string>();
  let first = 0;
  let readParts = 0;
  for (const [index,page] of pages.entries()) {
    onProgress?.({page:index+1,total:pages.length,parts:readParts});
    const tab = await eda.dmt_EditorControl.openDocument(page.id);
    if (!id(tab) || await eda.dmt_EditorControl.waitForDocumentReady(tab,12000) !== true)
      throw new Error("无法打开图页");
    const focus = async () => {
      const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      if (doc?.documentType !== 1 || doc.uuid !== page.id || doc.parentProjectUuid !== project.uuid ||
          doc.tabId && doc.tabId !== tab) throw new Error("采集期间画布焦点变化");
    };
    const consistent = async () => {
      const state = await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:15000});
      if (state?.ok !== true) throw new Error("原理图数据尚未同步");
      await focus();
    };
    await consistent();
    const symbols = await eda.sch_PrimitiveComponent.getAll();
    await focus();
    if (!Array.isArray(symbols)) throw new Error("无法读取图页图元");
    const primitives = new Set<string>();
    for (const c of symbols) {
      const type = c.getState_ComponentType();
      if (marks.has(type)) continue;
      if (type !== "part") { issues.add("unsupported-component"); continue; }
      const primitive = c.getState_PrimitiveId();
      if (!id(primitive) || primitives.has(primitive)) throw new Error("图元标识缺失或重复");
      primitives.add(primitive);
      const read = (getter:()=>any) => {
        try { return getter(); } catch { issues.add("unreadable-attribute"); return null; }
      };
      const text = (v:any) => {
        if (v === undefined) return "";
        if (typeof v === "string" && v.length <= 2048) return v;
        issues.add("unreadable-attribute"); return null;
      };
      const flag = (v:any) => {
        if (typeof v === "boolean") return v;
        issues.add("unreadable-flag"); return null;
      };
      const assoc = (v:any) => {
        if (v === undefined || v?.uuid === "" && !v.libraryUuid && !v.name) return "";
        if (id(v?.uuid) && (v.libraryUuid === "" || id(v.libraryUuid)) &&
            !v.uuid.includes("/") && !v.libraryUuid.includes("/")) return v.libraryUuid+"/"+v.uuid;
        issues.add("unreadable-association"); return null;
      };
      const uid = text(read(()=>c.getState_UniqueId())) ?? "";
      const slot = text(read(()=>c.getState_SubPartName())) ?? "";
      const ref = text(read(()=>c.getState_Designator())) ?? "";
      if (!id(uid) || !id(ref) || /[?？]/.test(ref) || (slot && !id(slot))) issues.add("unassigned-identity");
      const entry = inventory.get(uid) ?? {ref,slots:new Set<string>(),numbers:new Set<string>()};
      if (entry.slots.has(slot) || entry.slots.size && (!slot || entry.slots.has("")) || entry.ref !== ref)
        issues.add("ambiguous-uid-slot");
      if (refs.has(ref) && refs.get(ref) !== uid) issues.add("duplicate-designator");
      refs.set(ref,uid);
      entry.slots.add(slot);
      inventory.set(uid,entry);
      const props = read(()=>c.getState_OtherProperty());
      if (!obj(props)) issues.add("unreadable-properties");
      const hasValue = obj(props) && Object.hasOwn(props,"Value");
      const value = hasValue ? text(props.Value) : "";
      // A failed property read is different from a successful read without Value.
      const valuePresent = !obj(props) || value === null ? null : hasValue;
      const footprint = read(()=>c.getState_Footprint());
      const attributes:Record<string,any> = {
        valuePresent, name:text(read(()=>c.getState_Name())), addIntoPcb:flag(read(()=>c.getState_AddIntoPcb())),
        footprint:assoc(footprint), footprintName:text(footprint?.name),
      };
      for (const key of ratingKeys) {
        if (!obj(props)) attributes[key] = null;
        else if (Object.hasOwn(props,key)) attributes[key] = text(props[key]);
      }
      const bom = {
        addIntoBom:flag(read(()=>c.getState_AddIntoBom())),
        manufacturer:text(read(()=>c.getState_Manufacturer())), manufacturerId:text(read(()=>c.getState_ManufacturerId())),
        supplier:text(read(()=>c.getState_Supplier())), supplierId:text(read(()=>c.getState_SupplierId())),
      };
      const numbers:string[] = [];
      let pins;
      try { pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(primitive); }
      catch { issues.add("unreadable-pins"); }
      if (!Array.isArray(pins) || !pins.length) issues.add("missing-symbol-pins");
      else for (const pin of pins) {
        const number = pin?.pinNumber;
        if (!id(number) || /[?？]/.test(number) || entry.numbers.has(number)) {
          issues.add("ambiguous-pin-number"); continue;
        }
        entry.numbers.add(number);
        numbers.push(number);
      }
      const device = assoc(read(()=>c.getState_Component())) ?? "";
      if (!device) issues.add("unbound-device");
      page.parts.push({uid,slot,ref,primitive,device,
        value:value ?? "",bom,attributes,numbers:numbers.sort(),pins:[]});
      if (++readParts % 25 === 0) onProgress?.({page:index+1,total:pages.length,parts:readParts});
    }
    onProgress?.({page:index+1,total:pages.length,parts:readParts});
    // Even a visible sheet frame does not prove the part inventory was complete.
    let ids;
    try { ids = await eda.sch_PrimitiveComponent.getAllPrimitiveId("part",false); } catch {}
    if (!Array.isArray(ids) || ids.length !== primitives.size || new Set(ids).size !== ids.length ||
        !ids.every((key:any)=>primitives.has(key))) issues.add("inventory-cross-check");
    page.parts.sort((a:any,b:any) => cmp(a.primitive,b.primitive));
    await focus();
    if (pages[index+1]?.schematic === page.schematic) continue;
    let netlist:any;
    try {
      const raw = await eda.sch_Netlist.getNetlist();
      if (typeof raw === "string") netlist = parseStrictJson(raw);
    } catch { issues.add("unreadable-netlist"); }
    await consistent();
    const valid = netlist?.projectId === project.uuid && obj(netlist.components);
    if (!valid) issues.add("unverified-netlist");
    const components = valid ? netlist.components : {};
    for (const key of Object.keys(components)) if (!inventory.has(key)) issues.add("extra-netlist-component");
    const verified = new Map<string,any>();
    for (const [uid,entry] of inventory) {
      const component = Object.hasOwn(components,uid) && components[uid];
      const props = component?.props;
      if (!obj(component?.pinInfoMap) || !obj(props) || props.Designator !== entry.ref ||
          Object.hasOwn(props,"Unique ID") && props["Unique ID"] !== uid) {
        issues.add("netlist-identity-mismatch");
        continue;
      }
      verified.set(uid,component.pinInfoMap);
      for (const n of Object.keys(component.pinInfoMap)) if (!entry.numbers.has(n)) issues.add("extra-netlist-pin");
    }
    for (const sheet of pages.slice(first,index+1)) for (const part of sheet.parts) {
      const map = part.ref === inventory.get(part.uid)?.ref && verified.get(part.uid);
      for (const number of part.numbers) {
        const pin = obj(map) && Object.hasOwn(map,number) && map[number];
        if (!obj(pin) || number !== pin.number || pin.props !== undefined &&
            (!obj(pin.props) || Object.hasOwn(pin.props,"Pin Number") && pin.props["Pin Number"] !== number) ||
            !(pin.net === "" || id(pin.net))) {
          issues.add("unverified-pin"); continue;
        }
        part.pins.push({number,net:pin.net === "" ? null : pin.net});
      }
      delete part.numbers;
    }
    first = index+1;
    inventory.clear();
    refs.clear();
  }
  return {schemaVersion:4,project:project.uuid,issues:[...issues].sort(),pages};
}
