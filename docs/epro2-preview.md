# EPRO2 直接只读预览（L1，非验收）

`previewEpro2(path)` 采用 [嘉立创官方 EasyEDA Viewer PRD §3.3](https://github.com/easyeda/easyeda-viewer/blob/6afb7258e8e46bd636240e8113a48a883f9488f8/docs/PRD.md) 描述的文件类型，按 ZIP 中的 `project2.json` 与单个 `.epru` 记录流读取，不把它冒充松散 `.eprj3` 工程。不会解包到磁盘、启动 EDA、联网或写回文件。支持受限 ZIP32 的储存和 DEFLATE，校验目录、大小、CRC 及有描述符的记录，只解压两份必要条目。文件名按 UTF-8 标志或 GBK 读取，不作为工程身份。不是通用解压器，也不尝试解密、恢复损坏文件或猜测不支持的 ZIP 变体。

预览按 `DOCHEAD`、`META` 重建原理图页及原理图归属，按显式 `COMPONENT`、`ATTR` 关联的位号与原始属性列出已观察字段。识别文档删除、与官方定义一致的连续空 CBB 注册头、少数实测页版本。不依赖展示名称定位，不猜测网络连接，不把图片或库/PCB/仿真文档写入结果，也不擅自用库推测现场生效的 Value 或 BOM。资料未明、重复引用或有歧义时仅提供线索；状态始终为 `needs-eda-verify`。可选摘要仅覆盖当次投影，不等于完整工程内容、L2 采集、政策授权或制板许可。

实测了同一官方仓库提交的 [RA6E2.epro2](https://github.com/easyeda/easyeda-viewer/blob/6afb7258e8e46bd636240e8113a48a883f9488f8/samples/RA6E2-epro2/RA6E2.epro2)。它确实给出两页（一个 P1 为纯图框，另一个观察到 38 个带位号的实例；位号重复/分体有待官方采集）。该工程多个实例靠库元数据继承属性，不能把预览中的 Value 缺失解释为无值；不宣称与官方 EDA 逐字段等价。第三方样例不随项目重新发布。

```text
node --test tests/epro2.test.ts
```

另外读出官方 ReuseBlock_A3967 的一页与八个位号实例。CBB 中观察到的非连续重复 BLOB 记录不参与原理图投影；相同情况若发生在 SCH/SCH_PAGE 或涉及跨文档类型复用，仍拒绝猜测。H610（约 69 MB 解压记录流）和 X86-PC（约 235 MB）超过当前 24 MB 记录流上限，清楚标为范围外，不作半截预览。

V4 Step 1 增补：有精确 `Device` UUID、受支持且无歧义的 `DEVICE` 文档和明确字面 `META.attributes.Value` 时，可以另列 `deviceDefaultValue`。它不填充实例的 `properties.Value`，不会覆盖显式留空、显式覆盖或冲突字段；只有真实 L2 观测到同一器件 UUID 时才进入黄金对照。未知公式、动态属性、库关联变化与其他继承规则仍不解释。
