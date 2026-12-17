# BoardGuard V3 候选版：验收与发布边界

正式公开基线为 `c755635`（V2.2），该版 L7 已在 Windows 嘉立创 EDA 4.1.128 真机复验。V3 是新的云端候选版；不把归档回放和模拟桥接称作 V3 真机结果。

## 已实现

| 项目 | 可核验行为 | 边界 |
|---|---|---|
| 精确换料 | 授权 v2 同时指定图页、位号、原/新标称值、C 编号和厂商料号；不换料只改值 → 待复核，未授权 BOM、封装及入 PCB 状态变化仍拦截 | 编号是观测，不查原厂规格，不作量产适用性背书 |
| 器件采集 | `--capture-profile device` 才启用新采集。观测 Name、入 PCB、封装、器件标识、UniqueId、SubPartName、限定电气标注和图页可读名称；缺观测或未知图元不冒充通过 | 未打通多子件合并、自动重编号；支持范围须由新版真机证实 |
| 合法空页 | 两轮图页/焦点确认，图框或独立清单证明空页，不等同缺页。未知图元成为明确复核项，独立确认的违规仍可拦截 | 不支持替代原理图格式或任意模块；动态预算不是提速实测 |
| 数值 | 识别受支持的 RKM 和明确分类的容、感、频率单位，保持精确十进制；不丢弃公差、功率或其他后缀后放行 | 不把未知位号猜成特定器件，不覆盖所有厂商编码 |
| DRC | `drc-diff` 对归档两份报告列出新增/存量/已消失，新增诊断拦截，证据不全待复核 | 数据来自官方 DRC；只呈现可确认位置，存量不是豁免，也不是可投板 |
| ECO 草稿 | 辅助抽取多行原文片段，唯一定位图页与位号，核对原值，提交完整摘要人工确认；不自动签发 | 仅电阻明确改值、离线样例；未联通线上厂商，模型不负责换料授权 |
| 可追溯 | HTML/JSON 保留授权原文件摘要；新增语义观测摘要用于诊断，正式授权仍锚定原字节摘要 | 没有切换默认基线绑定方式；不把摘要当数字签名 |

## 可复跑命令（Node 24）

```text
node scripts/verify-candidate.mjs NEW_OUTPUT
node scripts/verify-candidate.mjs ANOTHER_NEW_OUTPUT --frozen PATH_TO_EXPANDED_WINDOWS_V2_EVIDENCE
node evaluation/run.mjs NEW_EVALUATION_OUTPUT
```

归档来自 `evidence/windows-v2/BoardGuard-Value-Evidence-v2.zip`。可读命令和输出边界详见：[器件采集](device-aware-capture.md)、[DRC 增量](v3-drc-delta.md)、[ECO 草稿](eco-assist.md)、[工程导入与扩展边界](project-input-boundary.md)。

授权 v2 的 `required` / `allow` 保留原义，`replacements` 是新的精确换料规则数组。一个位号不得同时存在普通规则和换料规则。例（料号为合成占位符，不可用于采购）：

```json
{"page":"P1","ref":"R1","from":{"value":"1kΩ","supplierId":"example-old","manufacturerId":""},"to":{"value":"2kΩ","supplierId":"example-new","manufacturerId":""}}
```

上述是 `replacements` 中一项，不是完整授权文件；完整测试数据可见 `tests/v3-material.test.ts`。可选厂商/供应商名与器件 UUID/名称若写入，必须同时在起点与终点明确给出。只允许声明字段的精确替换，不授权任意 BOM 变更。

## 仍未交付的能力，不算已完成

1. 不直接解包并审查 `.epro2`。官方样本是工程记录流，不是能直接运行的松散 `.eprj3` 项目。暂走官方导入到独立副本。
2. 跨页引脚、多子件稳定身份与重编号、单会话联合采集、`.eext` 扩展与画布跳转、真实线上模型接入是后续单独验证项。保留旧单页安全边界，不以支持未知图元为由擅自放宽。
3. 发布前先在 Windows 新建受控双页样例：合法换料、仅改值不换料、漏项、足迹变化、不转 PCB、空封面；再用允许使用的真实板卡样本确认图页读全、超时与私有工程不被改动。再决定是否用于演示；已稳定 V2.2 可回滚。
