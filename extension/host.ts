import type { CaptureProgress, StableProgress } from "./scale.ts";

type Target = {page?:string, primitive?:string, uid?:string, slot?:string, ref?:string};

export async function currentPage(host:any) {
  const doc = await host.dmt_SelectControl.getCurrentDocumentInfo();
  if (doc?.documentType !== 1 || !doc.parentProjectUuid || !doc.uuid || !doc.tabId)
    throw new Error("请先打开要验收的工程原理图。");
  return doc;
}

async function checkFocus(host:any, project:string, page:string, tab:string) {
  const doc = await currentPage(host);
  if (doc.parentProjectUuid !== project || doc.uuid !== page || doc.tabId !== tab)
    throw new Error("当前工程或图页已切换，请重新操作。");
}

export async function captureStable<T extends {project:string}>(host:any, project:string, read:(host:any, progress?:(p:CaptureProgress)=>void)=>Promise<T>, progress?:(p:StableProgress)=>void) {
  const origin = await currentPage(host);
  if (origin.parentProjectUuid !== project) throw new Error("工程已切换，请重新打开验收面板。");
  try {
    const a = await read(host, progress && (p=>progress({...p,pass:1})));
    const b = await read(host, progress && (p=>progress({...p,pass:2})));
    if (a.project !== project || JSON.stringify(a) !== JSON.stringify(b))
      throw new Error("两次读取不一致，请停止编辑、等待同步后重试。");
    return b;
  } finally {
    if (!await host.dmt_EditorControl.activateDocument(origin.tabId)) throw new Error("无法恢复原图页，请检查工程。");
    await checkFocus(host, project, origin.uuid, origin.tabId);
  }
}

export async function locate(host:any, project:string, target:Target) {
  const {page,primitive,uid,slot,ref} = target;
  if (!page || !primitive || !uid || slot === undefined || !ref) throw new Error("缺少可验证的定位信息。");
  if ((await currentPage(host)).parentProjectUuid !== project) throw new Error("工程已切换，请重新验收。");
  const editor = host.dmt_EditorControl;
  const tab = await editor.openDocument(page);
  if (!tab || !await editor.waitForDocumentReady(tab,12000) || !await editor.activateDocument(tab))
    throw new Error("无法打开目标图页。");
  await checkFocus(host,project,page,tab);
  const part = await host.sch_PrimitiveComponent.get(primitive);
  if (!part || part.getState_PrimitiveId() !== primitive || part.getState_UniqueId() !== uid ||
      (part.getState_SubPartName() ?? "") !== slot || part.getState_Designator() !== ref)
    throw new Error("图元身份已变化，请重新验收。");
  await checkFocus(host,project,page,tab);
  const selection = host.sch_SelectControl;
  await selection.clearSelected();
  if (!await selection.doSelectPrimitives([primitive])) throw new Error("无法选中目标图元。");
  const ids = await selection.getAllSelectedPrimitives_PrimitiveId();
  await checkFocus(host,project,page,tab);
  if (ids.length !== 1 || ids[0] !== primitive || !await editor.zoomToSelectedPrimitives(tab))
    throw new Error("缩放未完成，请检查选中状态。");
}
