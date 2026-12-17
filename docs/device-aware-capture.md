# V3 器件观测范围（实验）

器件级快照是保守的原理图观察，不是量产 BOM，也不会校验 PCB、网表或线上料号。V2 快照与既有运行命令保留旧范围；V3 采集必须主动选择。不允许在 V3 失败时回落到 V2 放行。V3 通过条件仍由验收程序给出，采集成功不等于通过。

- 记录 V2 已有的五项 BOM 观测，以及原理图器件的 **Name、是否转入 PCB、关联封装与关联器件标识、UniqueId、SubPartName、Value 是否存在**。库封装记录使用库 UUID 与封装 UUID，名称仅展示；库器件使用器件 UUID 与它所属库 UUID。只有文档化的只读方法会被调用。成功读取未绑定的可选字段用空字符串，不能读取用 null；转入 PCB 的未给出/无效结果总为 null，不猜 true。Value 缺键与明确留空分开。R/C/L 位号规则是有限的命名约定，不推断 RN、RT、RP 等类型。
- 电气属性只读取原理图明确出现的英文 `Voltage`、`Rated Voltage`、`Tolerance`、`Power`、`Rated Power`、`Dielectric` 和 `Temperature Coefficient`，记录原字符串；别名或拼写未知时不猜、不查厂商产品资料。补填或变更不是自动等价，无法读取则待复核。
- 从打开前的副本清单读取图页标题、原理图名称，报告定位仍以图页 UUID 为准。层次原理图、分体器件关联及位号重排并未因此自动判定等价，不宣称支持任意工程。
- 已加载的空页需要图框观测或独立的当前图页 `part` ID 查询，两次采集都须一致。图页清单仍与磁盘核对；真正缺失、焦点不稳、图元标识不明不会被当空页。未识别的图元、额外项目条目和未证明为空的图页都带覆盖问题，不用于证明全量通过。暂不支持只含 PCB 或替代原理图类型的工程。
- 普通参数采集按磁盘图页数在每轮 90–360 秒内给出预算，外部进程预算比调用预算多 10 秒。保留两次完整相等的证据采集；这不是耗时基准。引脚和 DRC 仍为独立旧模式。原件不交给 EDA，临时副本前后验证，授权默认仍绑定整个专用工程目录的字节摘要。
- 仅经过 Node 模拟桥接测试，升级后的真机支持范围、Windows 大工程性能、库属性覆盖不做承诺。检查本机嘉立创版本后再复测。

官方接口参考：[器件观测](https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_primitivecomponent.html) · [关联封装](https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_primitivecomponent.getstate_footprint.html) · [关联器件](https://prodocs.lceda.cn/cn/api/reference/pro-api.isch_primitivecomponent.getstate_component.html) · [限定图页的图元清单](https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_primitivecomponent.getallprimitiveid.html) · [CLI 预算](https://prodocs.lceda.cn/cn/api/guide/cli.html)
