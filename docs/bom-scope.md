# 原理图器件的 BOM 属性

`capture` 和 `review` 在采集位号与 Value 时，一并读取下列五项[原生器件属性](https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_primitivecomponent.html)。无需手工导出表格，不按 CSV 行号或器件遍历顺序配对。

| 结果字段 | 原生读取方法 | 值 |
| --- | --- | --- |
| bom.addIntoBom | getState_AddIntoBom() | true 加入，false 不加入 |
| bom.manufacturer | getState_Manufacturer() | 制造商 |
| bom.manufacturerId | getState_ManufacturerId() | 制造商编号 |
| bom.supplier | getState_Supplier() | 供应商 |
| bom.supplierId | getState_SupplierId() | 供应商编号 |

- 参数快照升级至 `schemaVersion: 2`，每个器件必须包含完整的 `bom` 对象。引脚、授权、模型草稿仍使用各自的原格式。已有 `schemaVersion: 1` 快照仅能回放原范围；两份旧版报告标为 `coverage.bom: "not-checked"`，不代表已查 BOM。混用新旧快照不得通过。请重新采集基线和候选，不要手工补值。
- 布尔值直接取自[是否加入 BOM](https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_primitivecomponent.getstate_addintobom.html)，不把未返回值当作 false。四项可选文字成功读到的未设置值（undefined）和空串均记为空串；其余文字逐字比较，保留大小写和空格。方法不存在、抛错、类型异常或文字过长时记为 null，即不可确认。两次读取不一致或快照格式错误时终止，不输出通过。
- 只对双方清单中的同一图页和可唯一配对的位号进行比较。五项中任一变化都不受改值授权覆盖；即使 R1 达标且 R2 的阻值未变，R2 不再加入 BOM 也会拦截。未批准的授权仍只待复核。证据缺失显示 `bom-unavailable`，另一处已确认的违规不会因此隐藏。
- `result.json` 和 `diff.json` 均有 `coverage.bom`（checked、partial、not-checked）。器件增删虽可判定违规，但无对应器件核对 BOM，覆盖标为 partial。BOM 不全不代表其余已知违规失效。差异中的前后值按原有报告格式用文本展示。用例：`node --test tests/bom.test.ts`（合成）；采集和回放命令与 README 相同。模型输入仍只投影明确请求的位号和原值，不包含这些采购文字。
- 限于上述原理图字段，不读取自定义列、封装、装配变体、采购数量或分组，也不保证与导出的生产 BOM 一致。涉及采购或投板时，另核制造输出。分享报告前请检查制造商、供应商及物料编号是否可以公开。
