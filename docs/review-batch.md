# 同基线批量真机验收

审两到十二个候选时，普通 `review` 每次都会重新采集基线。批量命令只在本次进程内留存一次完整的官方基线采集；每个候选都独立、完整采集，仍使用 EDA 读取隔离副本和两次采集一致性检查。不持久缓存、不只开修改页，也不把 L1 预检当作真机证据。

```text
node src/cli.ts review-batch --base base/boardguard-divider.eprj3 --manifest batch-input.json --lceda ABSOLUTE_LCEDA_EXE --out new-batch-report --capture-profile device
```

```json
{"schemaVersion":1,"candidates":[
  {"id":"candidate-one","project":"candidate-one/boardguard-divider.eprj3","policy":"policy-one.json"},
  {"id":"candidate-two","project":"candidate-two/boardguard-divider.eprj3","policy":"policy-two.json"}
]}
```

`project`、`policy` 相对清单文件所在目录；`--base`、`--out` 等命令行路径相对当前目录。源工程必须是互不嵌套的独立目录。授权格式及是否确认仍以原规则为准。输出根目录须不存在且不与任何源工程重叠。

每个候选输出独立的 HTML、JSON 和不含策略的差异。只以写完的 `batch.json` 为整批完成标记；其中绑定候选、基线、授权摘要并记录采集次数。聚合退出 0/1/2 分别为全通过、至少一处拦截、无拦截但需复核；读写、采集失败或输入一致性失败退出 3。源工程、授权、输入清单在本批前后再次校验；不等同于锁定文件或防止修改后又恢复成完全相同字节。执行期间不要编辑参与测试的副本。

N 个候选由 2N 次官方采集变为 N+1 次。实际耗时分别测量，包含额外完整摘要检查；本命令不是 DRC、引脚或制板签核。
