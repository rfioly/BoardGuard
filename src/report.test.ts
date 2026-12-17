import assert from "node:assert/strict";
import test from "node:test";
import { renderReport } from "./report.ts";

type Result = Parameters<typeof renderReport>[0];
const sample: Result = {
  schemaVersion: 1, evidence: "fixture", status: "block",
  coverage: { expectedPages: ["P1", "P2"], comparedPages: ["P1", "P2"], pins: "not-checked" },
  findings: [
    { type: "ok", severity: "info", page: "P1", ref: "R1", field: "value",
      before: "1kΩ", after: "2kΩ", expected: "2kΩ", message: "符合要求" },
    { type: "unexpected", severity: "block", page: "P2", ref: "R2", field: "value",
      before: "10kΩ", after: "2kΩ", message: "未授权改动" },
  ],
};

test("报告将拦截置前，保留 JSON 序号与原值，不修改输入", () => {
  const original = structuredClone(sample);
  const html = renderReport(sample);
  assert.deepEqual(sample, original);
  assert.equal(renderReport(sample), html);
  assert.match(html, /<h2 id="verdict">拦截<\/h2>/);
  assert.match(html, /模拟样例 · 非 EDA 实测/);
  assert.match(html, /已比对 2 \/ 2 页/);
  assert.match(html, /未检查引脚和网络连接/);
  assert.match(html, /#2.*未授权改动.*P2.*R2.*10kΩ.*2kΩ.*#1.*符合要求.*R1.*预期/s);
});

test("明确区分缺页、混合来源和声明为 EDA 的快照", () => {
  const mixed = renderReport({ ...sample, evidence: "mixed", status: "review",
    coverage: { ...sample.coverage, comparedPages: ["P1"] },
    findings: [{ type: "missing", severity: "review", message: "缺页" }] });
  assert.match(mixed, /待复核.*混合来源.*未比对图页.*P2.*不视为器件删除/s);
  const eda = renderReport({ ...sample, evidence: "eda", status: "pass", findings: [sample.findings[0]] });
  assert.match(eda, /通过.*EDA 快照.*未在线核验/s);
});

test("输入的图页、位号、文字、引号与方向控制字符均不能变成活跃内容", () => {
  const payload = '</style><script>alert(1)</script><img src="x">&\'\u202E';
  const html = renderReport({ ...sample,
    coverage: { ...sample.coverage, expectedPages: [payload], comparedPages: [] },
    findings: [{ type: payload, page: payload, ref: payload, field: payload, before: payload,
      after: payload, expected: payload, severity: "block", message: payload }] });
  assert.doesNotMatch(html, /<(?:script|img|a |link|iframe)|url\(|@import|\u202e/i);
  assert.match(html, /default-src 'none'/);
  assert.equal(html.split("&lt;img src=&quot;x&quot;&gt;&amp;&#39;\\u202e").length - 1, 9);
});

test("拒绝将覆盖不全、包含拦截的结果渲染为通过", () => {
  assert.throws(() => renderReport({ ...sample, status: "pass" }));
  assert.throws(() => renderReport({ ...sample, status: "pass", findings: [],
    coverage: { ...sample.coverage, comparedPages: [] } }));
});
