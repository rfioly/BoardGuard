import { probeCode } from "./eda-probe.ts";

/**
 * Static EDA code only. Reuse the Value probe's cold-start, page, focus and
 * primitive checks; never splice project data into executable code.
 *
 * https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_primitivecomponent.getallpinsbyprimitiveid.html
 * https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_netlist.getnetlist.html
 * The latter API is deprecated. Only the observed 4.1.128 JSON pinInfoMap
 * layout is accepted by the host. A different export format must fail shut.
 */
export const pinProbeCode = String.raw`
const live = await (async () => {
${probeCode}
})();
if (live.pages.length !== 1) throw new Error('not a single page');
const page = live.pages[0];
const focus = async () => {
  const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
  if (doc?.documentType !== 1 || doc.uuid !== page.id ||
      doc.parentProjectUuid !== live.project) throw new Error('pin focus');
  return doc.tabId;
};
const tab = await focus();
const symbols = await eda.sch_PrimitiveComponent.getAll();
const allowed = new Set(['part','sheet','netflag','nonElectrical_symbol','diffPairsFlag']);
if (symbols.length !== page.total || symbols.some(c => !allowed.has(c.getState_ComponentType())))
  throw new Error('unsupported connectivity');
const parts = symbols.filter(c => c.getState_ComponentType() === 'part');
const instances = new Map(parts.map(c => [c.getState_PrimitiveId(), c]));
if (instances.size !== parts.length || parts.length !== page.parts.length) throw new Error('parts changed');
for (const part of page.parts) {
  const instance = instances.get(part.primitive);
  if (!instance || instance.getState_Designator() !== part.ref) throw new Error('part identity');
  part.uid = instance.getState_UniqueId();
  const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(part.primitive);
  if (!Array.isArray(pins) || !pins.length) throw new Error('missing pins');
  part.pinNumbers = pins.map(pin => pin.pinNumber);
}
if (await focus() !== tab) throw new Error('pin tab');
const netlist = await eda.sch_Netlist.getNetlist();
const ready = await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:15000});
if (ready?.ok !== true || await focus() !== tab) throw new Error('netlist consistency');
return {...live, netlist};
`.trim();
