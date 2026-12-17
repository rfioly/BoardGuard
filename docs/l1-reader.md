# L1 本地直读预览（实验，不参与签核）

`src/l1-reader.ts` 只读取 **4.1.128 仓库夹具**实证过的松散目录约定：一个 `.eprj3` 入口、按其 `profile` 声明的原理图目录配置和 `.esch2` 图页。不猜 ZIP、`.epro2` 或 `.epru`，不启动编辑器，不写原件。其他 EDA 版本和扩展记录仍需官方验证。

`previewLooseProject(path)` 展示图页及明确写在组件实例上的少数原始属性。公式、库继承、重复位号、分体合并、新格式、未知图元和缺失证据不猜解。 `compareLooseProjects(base,candidate)` 只认同一图页 UUID、同位号、同图元 ID 和同子槽位，给出双方显式且值不同的属性；不根据单侧观测推断新增、删除或重命名。不评估网络、电气适用性、完整 BOM 或 DRC。

## 结论和摘要

结果始终是 `needs-eda-verify`，即使没有观测差异也不是通过。 `designContentSha256` 是**只读诊断指纹**，不是 V3 的授权锚，不能用于审批、跳过 L2 或缓存权威采集。它绑定当前受支持且读全的声明图页及原理图配置记录，保留其顺序与有效载荷；不读其他目录文件，且忽略记录 ticket 和已知 DOCHEAD 会话/保存元数据。该指纹不包含完整工程状态，不保证隔离本机并发改图；不支持或读取不完整可返回 null。两个工程的属性或显示文本相同不能据此证明所有功能相同。

本机 Node 24 检查（从仓库目录执行）：

```text
node --test tests/l1-reader.test.ts
node --input-type=module -e 'import {compareLooseProjects} from "./src/l1-reader.ts"; console.log(JSON.stringify(await compareLooseProjects("examples/eda-original/T0-baseline","examples/eda-original/T3-only-r-one"),null,2));'
```

要发布为正式快速验证路径，需冻结新的受控 `.eprj3` 工程，在真实 Windows EDA 上逐字段对账并跑多种原生场景，不得将云端文件读取耗时除以旧版 EDA 命令耗时来宣传提速倍数（两者覆盖范围不同）。
