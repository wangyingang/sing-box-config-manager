# 读懂规则推演结果

从同一份展开结果分别调用 `analyzeRoute()` 和 `analyzeDns()`。先在 `preview` 找到业务对应的规则，再看它前面的规则能否先接管请求。如果输入不足以确定命中，报告保留各分支的可能去向。[获取展开结果](jsonc-api.md#预览并导出-jsonc-模板)

## 检查 Route 分流

调用 `expansion.analyzeRoute()` 检查同一次展开的 Route 顺序。报告可用时，`entry` 指向首条可分析规则，规则索引从 0 开始。每项 `rules` 保留预览中的条件、动作和来源。`onMatch` 说明命中时的动作或错误，`onMiss` 指向下一条可能命中的规则或 `fallback`。`onMatch` 为 `null` 表示依据当前可比较的条件，前序规则已经排除了该命中。`fallback` 给出显式或隐式的默认出站，无法从展开结果定位时为 `null`。

- 出站分支提供本地 tag 和类型。`selector` 和 `urltest` 的实际成员由客户端决定。`hijack-dns` 把该分支交给 DNS 接管，`reject` 拒绝连接。
- `unavailableRuleSets` 列出该规则使用的远程和本地集合中缺少内容的 tag。报告根据提供的规则条件和集合引用比较匹配关系，实际集合成员仍待客户端运行时判断。
- 命中错误规则时返回原位置及诊断。命中 `unsupported` 动作时，该分支在此停止，其余分支按未命中继续。若该动作可改变后续匹配所用的信息，后续规则和覆盖结论只描述流量继续按顺序检查时的结果。
- `coverage` 指出可证明的完全或部分覆盖。`by` 指向前序规则，`business` 标识受影响的业务，`outbound` 给出业务选择的出站。对于完全被固定模板规则覆盖的业务，`reorderingCanHelp` 为 `false`。其余情况由调用方根据报告判断。

推演使用内存数据。覆盖、直连、未使用的出站及推演能力有限都允许导出，导出资格由展开时的业务和目标 Schema 校验决定。

## 按需推演 DNS 规则

调用 `expansion.analyzeDns()` 检查本次展开后的 DNS 规则。无需传入查询样本。报告中的 `rules` 按最终 DNS 顺序排列，并保留模板位置或业务来源。

```ts
const report = expansion.analyzeDns();
if (report.status === 'analyzed') {
  for (const { steps, outcome } of report.branches()) {
    if (outcome.kind !== 'respond') continue;
    const respond = report.rules[outcome.rule];
    const evaluate = report.rules[outcome.query.rule];
    const skipped = report.rules.slice(outcome.skipsFrom);
    console.log({ steps, respond, evaluate, skipped });
  }
}
```

- `steps` 记录分支的假设，包括原生条件是否匹配、哪条 `evaluate` 得到了可用响应。响应条件会指向对应查询的规则、服务器和 tag。是否匹配取决于请求、响应和规则集内容，检查不会发起 DNS 查询或下载规则集。
- `outcome.query` 指出 `respond` 返回哪次查询的响应。索引从 0 开始，`skipsFrom` 指向终结动作后第一个跳过的位置。模板只检查响应存在时，`NXDOMAIN` 等 RCODE 也可返回。
- `coverage` 报告可证明的完全或部分覆盖。精确域名可逐个判断。相同的域名后缀、正则表达式原文或规则集 tag 也可用来证明覆盖。例如，业务匹配一个规则集或一个额外域名，前序规则只拒绝该域名时会报告部分覆盖。若另一条前序规则也拒绝该规则集，则报告完全覆盖。`by` 列出起作用的前序终结规则在 `rules` 中的索引，`business` 标识受影响的业务，`server` 是业务选择的 DNS 服务器 tag，拒绝查询时为 `null`。完全覆盖时该业务无法选中此服务器。部分覆盖时可从分支查看其余匹配条件的去向。覆盖提示允许配置通过校验后导出。
- 命中错误规则时，`invalid-rule` 提供原诊断。命中推演尚未支持的动作或并行选项时，`unsupported` 标明能推演到的最后一条规则。两种情况下，未命中分支继续检查。目录 ID 缺失时，匹配步骤以 `unresolvedRuleSets: true` 标记无法完整展开的条件。同名规则集发生冲突时，两项引用仍可分别命中。没有有效模板预览时，`status: 'unavailable'` 提供展开诊断。
- 每次调用 `branches()` 都从第一条分支开始，调用方可逐条读取。分支较多时，可暂停迭代并在之后继续。DNS 推演独立于 Route 和导出校验。
