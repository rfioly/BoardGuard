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
  return result({state:'checked', strictPassed, entries});
} catch (error) {
  return result({state:error === timedOut ? 'timeout' : 'failed'});
}
`.trim();
