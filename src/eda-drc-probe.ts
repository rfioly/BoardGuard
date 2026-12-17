import { probeCode } from "./eda-probe.ts";

/**
 * Fixed invoke body. DRC operates on the *active schematic*. Do not report a
 * partial result for a project with multiple schematics. No save, write or UI.
 * https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_drc.check.html
 * https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_drc.check_1.html
 */
export const drcProbeCode = String.raw`
const live = await (async () => {
${probeCode}
})();
const result = drc => ({...live, drc});
if (new Set(live.pages.map(page => page.schematic)).size !== 1)
  return result({state:'multiple'});
if (typeof eda.sch_Drc?.check !== 'function') return result({state:'unavailable'});

const activePage = live.pages[live.pages.length - 1].id;
const focus = async () => {
  const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
  if (doc?.documentType !== 1 || doc.uuid !== activePage ||
      doc.parentProjectUuid !== live.project) throw new Error('drc focus');
  return doc.tabId;
};
const timedOut = new Error('drc timeout');
let timer;
const check = async verbose => {
  // invoke also has an outer time limit. Abort the remaining calls on timeout;
  // the host destroys only this isolated session.
  try {
    return await Promise.race([
      eda.sch_Drc.check(true, false, verbose),
      new Promise((_, reject) => { timer = setTimeout(() => reject(timedOut), 20000); }),
    ]);
  } finally { clearTimeout(timer); }
};
try {
  const tab = await focus();
  const stable = async () => {
    const ready = await eda.sch_Document.waitForAllDocsConsistent({timeoutMs:15000});
    return ready?.ok === true && await focus() === tab;
  };
  const entries = await check(true);
  if (!await stable()) return result({state:'inconsistent'});
  if (typeof entries === 'boolean') return result({state:'unsupported'});
  if (!Array.isArray(entries)) return result({state:'invalid'});
  const strictPassed = await check(false);
  if (!await stable()) return result({state:'inconsistent'});
  // The API need not return designator/sheet for every issue. Resolve only
  // IDs that uniquely match the already-read inventory of this same project.
  // Keep the original entry unchanged so location enrichment doesn't
  // invalidate old fingerprints or mistake a name/pin label for a ref.
  const anchors = new Map();
  for (const page of live.pages) {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,254}$/.test(page.id)) continue;
    for (const part of page.parts) {
      if (typeof part.primitive !== 'string') continue;
      const rows = anchors.get(part.primitive) ?? [];
      rows.push({sheet:page.id,designator:part.ref});
      anchors.set(part.primitive,rows);
    }
  }
  const locationHints = entries.map(entry => Array.isArray(entry?.primitives) ?
    entry.primitives.map(p => {
      if (typeof p?.primitiveId !== 'string') return null;
      // Graphic IDs can be page-local; a globally unique match among
      // parts alone doesn't identify which page a raw DRC ID came from.
      if (!p.sheet && live.pages.length !== 1) return null;
      const all = anchors.get(p.primitiveId) ?? [];
      const found = p.sheet ? all.filter(a => a.sheet === p.sheet) : all;
      return found.length === 1 && typeof found[0].designator === 'string' &&
        /^[a-zA-Z][a-zA-Z0-9._?-]{0,127}$/.test(found[0].designator) ? found[0] : null;
    }) : null);
  return result({state:'checked', strictPassed, entries, locationHints});
} catch (error) {
  return result({state:error === timedOut ? 'timeout' : 'failed'});
}
`.trim();
