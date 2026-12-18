# QA04：CLI 实验补丁

默认分支的扩展仍是已经图形界面验收过的 **4.0.3**。本目录不提供 QA04 扩展包；新策略只在扩展外通过 CLI 测试，原生面板尚未验证此能力。

在包含 4.0.3 源码的独立检出副本中，先检查再应用：
```bash
git apply --check experimental/qa04/boardguard-v4.0.3-qa04.patch
git apply experimental/qa04/boardguard-v4.0.3-qa04.patch
node --test tests/v4-core.test.ts
```

QA04 增加显式冻结网络名称策略。冻结名单需要随该次工单提供，不能将普通的同拓扑改名一律当作违规。自动对照的实测和限制见[实验记录](../../docs/experiments/three-way.md)。
