# 从一句改版要求到可复跑的规则

示例只改 P1 上的 R1，从 1kΩ 变为 2kΩ。R2 仍受保护。这里的 `model.fixture.json` 是手写的**模拟输出**，不会调用任何模型。完整流程在仓库根目录运行，需要 Node.js 24，每次使用新的输出目录。

### 1. 检查准备交给模型的数据

```sh
node src/cli.ts model-input --base examples/base.json --request examples/assist/request.txt --out assist-input
```

对照 [input.json](input.json) 查看生成的 `assist-input/model-input.json`。它只有版本、基线摘要、需求句子和明确指向的候选项（页、位号、字段、原值），不包含 C1、R2、工程文件或候选版本。本程序只写本地文件，不负责外发。需要实际模型时，先人工检查内容是否准许外发，再将 [prompt.txt](prompt.txt) 和该 JSON 交给获准使用的模型，单独保留原始回答与厂商、型号、日期等记录。

### 2. 导入回答，核对待确认草稿

```sh
node src/cli.ts draft --base examples/base.json --request examples/assist/request.txt --model-output examples/assist/model.fixture.json --out assist-review
```

打开 `assist-review/draft.json` 核对需求、基线摘要、必改项和问题。即使显示 `ready`（退出 0），仍应为 `confirmed: false`，并非授权。模型无权填写 `allow`、`confirmed` 或其他额外字段。版本和基线必须匹配。有歧义、漏项、夹带 R2、目标不一致或模型仍有问题时，返回 `clarify`（退出 2），清空全部必改项，不作部分授权。文件损坏、格式错误或混入授权字段会退出 3。

**如何修订：**保留原回答，复制一份编辑其 `required` 与 `questions`。如需改变授权范围，须先修订原句并重新检查输入。将修订副本作为 `--model-output`，换新目录重跑第 2 步，然后重新审阅。不要直接改 `draft.json`、伪造摘要或沿用旧确认。

### 3. 由操作者确认，随后断开模型复跑

不同意就停在第 2 步。仅在核实无误后，把下面的 `REVIEWED_SHA256` 换成**刚审阅的草稿**中完整的 `reviewSha256`，不是基线摘要。不要自动从文件取值并代替人工确认。

```sh
node src/cli.ts confirm-draft --base examples/base.json --draft assist-review/draft.json --reviewed-sha256 REVIEWED_SHA256 --confirm yes --out assist-approved
node src/cli.ts replay --base examples/base.json --candidate examples/pass.json --policy assist-approved/policy.json --out assist-pass
node src/cli.ts replay --base examples/base.json --candidate examples/extra-r2.json --policy assist-approved/policy.json --out assist-block
```

确认时重新执行范围核验，生成 v1 授权 `policy.json`（`allow: []`）及独立的 `confirmation.json`，后者记录草稿与授权的摘要。摘要绑定获准版本，不是身份签名，也不能防止有人绕过流程手写另一份规则。两次回放分别预期通过（0）和拦截（1，R2 越权）。它们不读取模型输出。没有可用模型时，也可以直接回放已经人工核实的规则。

### 支持范围

- 仅支持中文电阻改值的有限句式，例如「将 Main 的 R1 从 1kΩ 改为 2kΩ；把 R2 由 10kΩ 改为 4.7kΩ」。最多 8 项，分号分开，顺序一致；不写图页时，位号必须在基线中唯一。图页 ID 支持 Main、P 加 1 至 6 位数字、16 至 64 位十六进制串或标准 UUID。
- 原值与目标值均须明确写明单位（如 Ω、kΩ、MΩ、Ohm）。原值不得与基线冲突；模型的 `from` 照抄候选原值，`to` 照抄需求中的目标值。相同阻值换单位不算改值。
- 本地规则独立核对完整句子，不猜测条件句或附注的授权范围。不能解析时，`model-input` 拒绝导出；若已有模型回答，`draft` 会要求澄清。仅核对受检参数，不代表引脚、DRC 或整板通过。

用 `node --test tests/assist.test.ts` 单独复测。本地脚本中的确认用例仅测试确认机制，不代表参赛者已签署或授权。
