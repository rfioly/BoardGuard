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
export const probeCode = String.raw`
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
for (const entry of p.data) {
  if (['PCB','CBB PCB','Panel'].includes(entry.itemType) && !entry.schematic && !entry.page) continue;
  const schematic = entry.schematic ?? entry;
  if (!id(schematic.uuid) || !Array.isArray(schematic.page) || !schematic.page.length) fail('schematic');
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
  let skipped = 0;
  for (const c of primitives) {
    const type = c.getState_ComponentType();
    if (marks.has(type)) { skipped++; continue; }
    if (type !== 'part') fail('unsupported component type');
    const props = c.getState_OtherProperty();
    if (!props || typeof props !== 'object' || Array.isArray(props)) fail('property map');
    const value = Object.hasOwn(props,'Value') ? props.Value : '';
    if (typeof value !== 'string') fail('Value');
    parts.push({ref:c.getState_Designator(), primitive:c.getState_PrimitiveId(), value, bom:readBom(c)});
  }
  pages.push({id:uuid, schematic:owners.get(uuid), total:primitives.length, skipped, parts});
}
return {project:p.uuid, expectedPages, pages};
`.trim();
