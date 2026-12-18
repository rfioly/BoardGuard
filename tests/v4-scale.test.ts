import test from "node:test";
import assert from "node:assert/strict";
import { captureStable } from "../extension/host.ts";
import { MAX_PANEL_STORAGE_BYTES, panelStorageRecord, panelStorageRead, MAX_LEGACY_PANEL_STORAGE_BYTES, showCaptureProgress } from "../extension/scale.ts";

test("panel storage uses a UTF-8 byte budget", () => {
  const ascii = "a".repeat(MAX_PANEL_STORAGE_BYTES);
  assert.equal(panelStorageRecord(ascii), ascii);
  assert.throws(()=>panelStorageRecord(ascii+"a"), /256 KiB/);
  assert.throws(()=>panelStorageRecord("图".repeat(MAX_PANEL_STORAGE_BYTES)), /256 KiB/);
  assert.throws(()=>panelStorageRecord(null), /不是文本/);
});

test("progress reports sequential passes and preserves tab restoration", async () => {
  const marks:string[] = [];
  const doc = {documentType:1,parentProjectUuid:"board",uuid:"page",tabId:"origin"};
  const host = {
    dmt_SelectControl:{getCurrentDocumentInfo:async()=>doc},
    dmt_EditorControl:{activateDocument:async(tab:string)=>{marks.push(tab);return true;}},
  };
  const read = async (_host:any, progress?:(p:{page:number,total:number,parts:number})=>void) => {
    marks.push("read"); progress?.({page:1,total:1,parts:25}); return {project:"board"};
  };
  assert.deepEqual(await captureStable(host,"board",read,p=>marks.push(showCaptureProgress(p))),{project:"board"});
  assert.deepEqual(marks,["read","采集 1/2 · 图页 1/1 · 已读取 25 个器件单元。请暂停编辑。",
    "read","采集 2/2 · 图页 1/1 · 已读取 25 个器件单元。请暂停编辑。","origin"]);
  let differences=0;
  await assert.rejects(captureStable(host,"board",async()=>({project:"board",n:++differences})),/两次读取不一致/);
  assert.equal(marks.at(-1),"origin");
});

test("legacy read is bounded independently from storage write",()=>{
  assert.equal(panelStorageRead("x".repeat(287093)).readOnly,true);
  assert.equal(panelStorageRead("x".repeat(MAX_PANEL_STORAGE_BYTES)).readOnly,false);
  assert.equal(panelStorageRead("图".repeat(100000)).readOnly,true);
  assert.throws(()=>panelStorageRead("图".repeat(MAX_LEGACY_PANEL_STORAGE_BYTES/2)),/1 MiB/);
});
