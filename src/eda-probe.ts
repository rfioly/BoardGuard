import { ratingKeys } from "./device-capture.ts";
/**
 * Fixed async function body for lceda-pro invoke. Never interpolate a path,
 * designator, policy or any other user or project data here.
 *
 * Project.data may contain BOTH boards and standalone schematics.
 * https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_primitivecomponent.html
 * https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_primitivecomponent.getstate_addintobom.html
 * https://prodocs.lceda.cn/cn/api/reference/pro-api.idmt_projectitem.html
 * https://prodocs.lceda.cn/cn/api/reference/pro-api.esch_primitivecomponenttype.html
 * https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_document.waitforalldocsconsistent.html
 */
const commonProbeCode = String.raw`
const fail = reason => { throw new Error(reason); };
const id = x => typeof x === 'string' && x.length > 0 && x.length < 256 && x === x.trim();
let p;
for (let attempt = 0; attempt < 8; attempt++) {
  if (attempt) await new Promise(done => setTimeout(done,500));
  if (await eda.dmt_Project.waitForReady(undefined,2000) !== true) continue;
  p = await eda.dmt_Project.getCurrentProjectInfo();
  if (p) break;
}
if (!id(p?.uuid) || !Array.isArray(p.data)) fail('project');
const expectedPages = [];
const owners = new Map();
const projectIssues = new Set();
const token = x => typeof x === 'string' && /^[A-Za-z0-9 _.-]{1,80}$/.test(x) && x.trim() === x && x !== '' ? x : 'unknown';
const supportedProjectItems = new Set(['Board','Schematic']);
for (const entry of p.data) {
  if (['PCB','CBB PCB','Panel'].includes(entry?.itemType) && !entry.schematic && !entry.page) continue;
  const schematic = entry?.schematic ?? entry;
  if (!id(schematic?.uuid) || !Array.isArray(schematic.page) || !schematic.page.length) {
    if (!deviceAware || supportedProjectItems.has(entry?.itemType)) fail('schematic');
    projectIssues.add('unsupported-project-item:'+token(entry?.itemType));
    continue;
  }
  if (deviceAware && entry?.itemType !== undefined && !supportedProjectItems.has(entry.itemType))
    projectIssues.add('unsupported-project-item:'+token(entry.itemType));
  if (schematic.parentProjectUuid && schematic.parentProjectUuid !== p.uuid) fail('project id');
  for (const page of schematic.page) {
    if (!id(page.uuid) || owners.has(page.uuid)) fail('page');
    if (page.parentSchematicUuid && page.parentSchematicUuid !== schematic.uuid) fail('schematic id');
    expectedPages.push(page.uuid);
    owners.set(page.uuid,schematic.uuid);
  }
}
if (!expectedPages.length) fail('empty project');
const assertFocus = async (uuid,tab) => {
  const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
  if (doc?.documentType !== 1 || doc.uuid !== uuid || doc.parentProjectUuid !== p.uuid) fail('focus');
  if (doc.tabId && doc.tabId !== tab) fail('tab');
};
const marks = new Set(['diffPairsFlag','sheet','netflag','netport','nonElectrical_symbol','offPageConnector','short_symbol']);
// Only the five documented getters are consulted. Never use truthiness:
// false explicitly excludes a part; null means the field was not observed.
// Optional native text getters on blank components can return '' or undefined.
const readBom = c => {
  const read = (get,flag=false) => {
    try {
      const v = get();
      if (flag) return typeof v === 'boolean' ? v : null;
      if (v === undefined) return '';
      return typeof v === 'string' && v.length <= 2048 ? v : null;
    } catch { return null; }
  };
  return {
    addIntoBom:read(()=>c.getState_AddIntoBom(),true),
    manufacturer:read(()=>c.getState_Manufacturer()),
    manufacturerId:read(()=>c.getState_ManufacturerId()),
    supplier:read(()=>c.getState_Supplier()),
    supplierId:read(()=>c.getState_SupplierId())
  };
};
// Documented optional getters can distinguish an absent association ('')
// from a missing getter/invalid response (null). Do not infer a PCB flag.
const deviceObservation = (c, valuePresent, props) => {
  const bounded = v => typeof v === 'string' && v.length <= 2048 ? v : null;
  const get = (f,normalize) => {try {return normalize(f());} catch {return null;}};
  const text = f => get(f,v=>v === undefined ? '' : bounded(v));
  const libId = v => id(v) && /^[A-Za-z0-9_-]+$/.test(v);
  const assoc = f => get(f,v=>v === undefined ? {libraryUuid:'',uuid:'',name:''}
    : !v || typeof v !== 'object' || Array.isArray(v) ? null
    : v.uuid === '' && (v.libraryUuid === undefined || v.libraryUuid === '') && (v.name === undefined || v.name === '')
      ? {libraryUuid:'',uuid:'',name:''}
    : (v.libraryUuid === '' || libId(v.libraryUuid)) && libId(v.uuid)
      ? {libraryUuid:v.libraryUuid,uuid:v.uuid,name:v.name === undefined ? '' : bounded(v.name)}
      : null);
  const ratings = Object.fromEntries(${JSON.stringify(ratingKeys)}.filter(k=>Object.hasOwn(props,k)).map(k=>[k,bounded(props[k])]));
  const component = assoc(()=>c.getState_Component());
  const fp = assoc(()=>c.getState_Footprint());
  return {name:text(()=>c.getState_Name()),addIntoPcb:get(()=>c.getState_AddIntoPcb(),v=>typeof v === 'boolean'?v:null),
    footprint:fp ? (fp.uuid === '' ? '' : fp.libraryUuid+'/'+fp.uuid) : null,footprintName:fp?.name ?? null,
    deviceUuid:component?.uuid ?? null,deviceLibraryUuid:component?.libraryUuid ?? null,
    uniqueId:text(()=>c.getState_UniqueId()),subPartName:text(()=>c.getState_SubPartName()),valuePresent,ratings};
};
const pages = [];
for (const uuid of expectedPages.sort()) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!id(tab) || await eda.dmt_EditorControl.waitForDocumentReady(tab,12000) !== true) fail('open');
  const ready = await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:15000});
  if (ready?.ok !== true) fail('consistency');
  await assertFocus(uuid,tab);
  const primitives = await eda.sch_PrimitiveComponent.getAll();
  await assertFocus(uuid,tab);
  if (!Array.isArray(primitives)) fail('primitives');
  const parts = [];
  let skipped = 0, hasFrame = false;
  const issues = new Set(projectIssues);
  for (const c of primitives) {
    let type;
    try { type = c.getState_ComponentType(); } catch {
      if (!deviceAware) fail('component type');
      issues.add('unreadable-component-type'); skipped++; continue;
    }
    if (marks.has(type)) { skipped++; if(type === 'sheet') hasFrame = true; continue; }
    if (type !== 'part') {
      if (!deviceAware) fail('unsupported component type');
      issues.add('unsupported-component:'+token(type)); skipped++; continue;
    }
    const props = c.getState_OtherProperty();
    if (!props || typeof props !== 'object' || Array.isArray(props)) fail('property map');
    const valuePresent = Object.hasOwn(props,'Value');
    let value = valuePresent ? props.Value : '';
    if (typeof value !== 'string') {
      if (!deviceAware) fail('Value');
      issues.add('unreadable-value'); value = '';
    }
    parts.push({ref:c.getState_Designator(), primitive:c.getState_PrimitiveId(), value, bom:readBom(c),
      ...(deviceAware ? {device:deviceObservation(c,valuePresent,props)} : {})});
  }
  // An empty return alone is insufficient: verify ready/context before and
  // after the separately scoped component-ID read, or observe a sheet frame.
  let emptyProof = hasFrame ? 'frame' : 'not-needed';
  if (deviceAware && !parts.length && !hasFrame && !issues.size) {
    let ids;
    try { ids = await eda.sch_PrimitiveComponent.getAllPrimitiveId('part',false); } catch {}
    await assertFocus(uuid,tab);
    if (!Array.isArray(ids)) issues.add('unproven-empty-page');
    else if (ids.length) issues.add('inventory-cross-check');
    else emptyProof = 'scoped-ids';
  }
  pages.push({id:uuid, schematic:owners.get(uuid), total:primitives.length, skipped, parts,
    ...(deviceAware ? {issues:[...issues].sort(), emptyProof} : {})});
}
return {project:p.uuid, expectedPages, pages, ...(deviceAware ? {protocol:3} : {})};
`.trim();

// Fixed probe variants; the caller never interpolates a project-controlled value.
export const probeCode = 'const deviceAware = false;\n'+commonProbeCode;
export const deviceProbeCode = 'const deviceAware = true;\n'+commonProbeCode;
