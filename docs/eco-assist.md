# 多行 ECO 辅助草案（可选、离线）

`model-input` / `draft` / `confirm-draft` 保留旧的单句严格校验；本路径用于有背景、附注与多行正文的改版单，**不是更宽的自动修改权限**。现在只支持已识别电阻的明确改值，目标须带欧姆单位。换料、封装、BOM、增删、引脚、容感、性能和安全适用性不在模型可输出的授权范围内，仍由人工或独立的专用检查处理。

## 可运行流程

以下命令用合成样例，不调用外部模型。所有输出目录必须尚不存在。样例原文使用 LF；改变换行、空格或标点后要重新生成导入数据，不能沿用旧位置或摘要。

```text
node src/cli.ts eco-input --base examples/base.json --request examples/eco/request.txt --out eco-input-out
node src/cli.ts eco-draft --base examples/base.json --request examples/eco/request.txt --model-output examples/eco/model.fixture.json --out eco-draft-out
```

打开 `eco-draft-out/draft.json`，同时核对：

- `request` 是完整原文，不只看模型选中的片段。确认没有漏项、否定语、顺序/上下文误解或产品意图变化。模型定位有用，不代表它读懂了完整需求。
- `evidence` 的 `excerpt` 是本地从原文取出的整段上下文；`proposal` 给出位号、目标值和可选原值/图页的精确位置。底层仍以图页 ID＋位号定位。若使用标题，必须在基线中唯一且能和原文对应；跨页重名或无法定位应先澄清。
- `required` 的 `from` 来自基线采集，不信任模型推断。`to` 是原文中的目标，不从无单位数字猜测阻值。片段有多个阻值但未指出原值时、提到条件/否定、基线不完整、同页位号不唯一等情况不会自动通过。
- `ready` **只代表可以拿给人审阅**，没有签发任何授权；`clarify` 不可签发。若需要修改，修正原文或重新提取后按新摘要复核，也可以改用人工编写规则，不编辑旧草案并沿用旧摘要。

操作者逐条确认无误后，把 `draft.json` 里的 **完整** `reviewSha256` 填入以下命令（不是前几位）：

```text
node src/cli.ts eco-confirm --base examples/base.json --draft eco-draft-out/draft.json --reviewed-sha256 REVIEWED_SHA256 --confirm yes --out eco-approval-out
node src/cli.ts replay --base examples/base.json --candidate examples/pass.json --policy eco-approval-out/policy.json --out eco-pass-out
node src/cli.ts replay --base examples/base.json --candidate examples/extra-r2.json --policy eco-approval-out/policy.json --out eco-block-out
```

案例分别通过和拦截。只有明确确认后生成只含必改项、无额外允许项的 V1 策略。`confirmation.json` 保留原文、草案与规则摘要，供对照；不是数字签名，也不证明操作员身份。

## 离线导入约定

`eco-input` 仅生成本地文件，不联网、不发送请求。内容是输入的改版原文、两个绑定摘要及原文中出现的候选电阻位号、所在图页与原值。文件也可能含企业或客户信息，只有明确允许对外给指定模型看时才提供，切勿直接上传整份工程。输出模板见 [model.fixture.json](../examples/eco/model.fixture.json)。

模型回传严格 JSON：

- 根为 `schemaVersion: 1`、`mode: "eco-extract"`、原样返回的 `baseSha256`、`requestSha256`、`edits` 和 `questions`。疑问未解决时不要编造：填写 `questions`，运行结果待澄清。模型问题文字不会直接进入报告。
- 每条建议只含 `page`（基线图页 ID）、`ref`、`to`，以及可选的 `from`、`pageAnchor`。后三类定位字段和 `ref` 同形，都是 `{"start":…, "end":…, "text":"原样片段"}`，按 `request` 的 **UTF-16 码元从 0 计、结束位不包含**，不是字节数，也不是显示字形数。没有原值时不补写；有多个阻值必须标明哪个是原值。
- 不回传策略、允许列表、执行指令、厂商验证、自签批准或任何额外字段。原文定位、基线事实和显式人工审批是三个独立检查；任何一个都不能替代另外两个。

本功能在合成样例验证过多人协作式改版问句和人工确认流程；未测试任何厂商的在线 API，也没有用它评价模型准确率。
