/** Conservative BoardGuard budget, not a vendor quota. */
export const MAX_PANEL_STORAGE_BYTES = 256 * 1024;
export const CLI_REVIEW_FALLBACK = "大型工程请用 CLI 的 v4-capture 保存快照、v4-review 验收。";

export function panelStorageRecord(raw:unknown):string {
  if (typeof raw !== "string") throw new Error("扩展配置不是文本，请重新采集基准。");
  if (raw.length > MAX_PANEL_STORAGE_BYTES ||
      new TextEncoder().encode(raw).byteLength > MAX_PANEL_STORAGE_BYTES)
    throw new Error("基准与约定超过面板的 256 KiB 保存上限。" + CLI_REVIEW_FALLBACK);
  return raw;
}

// Permit bounded read-only recovery of previously stored configurations.
export const MAX_LEGACY_PANEL_STORAGE_BYTES = 1024 * 1024;
export function panelStorageRead(raw:unknown):{text:string; readOnly:boolean} {
  if (typeof raw !== "string") throw new Error("扩展配置不是文本。");
  if (raw.length > MAX_LEGACY_PANEL_STORAGE_BYTES)
    throw new Error("扩展配置超过 1 MiB 恢复上限。"+CLI_REVIEW_FALLBACK);
  const bytes = new TextEncoder().encode(raw).byteLength;
  if (bytes > MAX_LEGACY_PANEL_STORAGE_BYTES)
    throw new Error("扩展配置超过 1 MiB 恢复上限。"+CLI_REVIEW_FALLBACK);
  return {text:raw,readOnly:bytes>MAX_PANEL_STORAGE_BYTES};
}

export type CaptureProgress = {page:number,total:number,parts:number};
export type StableProgress = CaptureProgress & {pass:1|2};
export function showCaptureProgress({pass,page,total,parts}:StableProgress):string {
  return "采集 " + pass + "/2 · 图页 " + page + "/" + total +
    " · 已读取 " + parts + " 个器件单元。请暂停编辑。";
}
