# PR #238 精确域名互斥与 DNS 分支

模板先对 `a.example` 向服务器 `chosen` 执行 `evaluate`，将响应命名为 `first`。第 1 条规则拒绝另一个精确域名，或拒绝同一个域名。两份输入均使用 `macos-standalone` 和调用方传入的完整 sing-box 1.14.4 Schema。对每份展开结果先调用 `exportConfig()`，再按公开的查询步骤和终结动作核对分支。[工单 #235](https://github.com/wangyingang/sing-box-config-manager/issues/235) · [PR #238](https://github.com/wangyingang/sing-box-config-manager/pull/238)

| 第 1 条拒绝的域名 | 执行第 0 条查询后 | 跳过第 0 条查询后 | 直接导出 |
| --- | --- | --- | --- |
| `b.example` | 默认 DNS | 第 1 条拒绝或默认 DNS | 成功 |
| `a.example` | 第 1 条拒绝 | 默认 DNS | 成功 |

## 源码与验证

| 对象 | 提交 |
| --- | --- |
| PR 最终提交及云端 Codex 审查 | `2cc011d52454309a089935023857facbb2e2c4a2` |
| PR 的 Workspace checks 检出 | `ac707a4a1e09e1aa7695e7d959c8906dec36e6ab` |
| 先行合入的 PR #239 | `feee792afa652148ed6b03981cdad5d5769e4d86` |
| 两项修复均已合入的 `main` | `167b1ad0ce1a3601bd32cab4ed93d10fb73fcde2` |

- 修复前，推演会给出执行 `a.example` 查询后被 `b.example` 拒绝的分支。PR 最终提交通过 7 项定向测试和 305 项 Compiler 常规测试。用例还覆盖精确域名列表的交集、连续两次查询，以及后续规则带有查询类型或逻辑条件的情况。
- 实际合并提交的 Git 树为 `78f946d41b08ff2f9f9a7fcbc5ecb4760392bd7d`，与基于 PR #239 合并提交的预演结果一致。使用该提交重新构建，类型检查通过。从包名导入公开接口，在只允许执行 Node.js 的禁网环境中复核了两张工单共六份输入。联网和额外进程探针均返回 `EPERM`。[#234 的四组覆盖结果](../pr-239/README.md)
- 组合提交上的两组定向回归分别通过 15 项和 7 项，Compiler 全部 320 项常规测试通过，零跳过。源码测试沙盒只允许执行 Node.js 与 esbuild。另用逐域名匹配结果对照 49 组双规则和 343 组三规则输入，所有结果一致。
- PR 的 Workspace checks 有 676 项通过，两项修复均合入后有 691 项通过。两次各跳过 2 项 Pipeline 测试，Native sing-box 作业按工作流跳过。云端审查覆盖 PR 最终提交，没有发现问题或未解决讨论。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46739480416) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46746520735) · [审查结果](https://github.com/wangyingang/sing-box-config-manager/pull/238#issuecomment-7324958482)
- #235 的 4 项验收全部勾选，工单以 `COMPLETED` 关闭。父工单保持开放。[父工单 #186](https://github.com/wangyingang/sing-box-config-manager/issues/186)

## 验收证据

证据包的 `SHA256SUMS` 覆盖 63 个文件。`pr-head/` 收录任务 worktree 中的全部 32 个证据文件，`source-evidence.json` 记录原始文件摘要。`merged/` 保存组合提交的重放脚本、沙盒探针、分支对照及测试日志，`github/` 保存校验、工单、审查与 CI 原始记录。[下载证据包](evidence.tar.gz)

```sh
echo '8c6810af3ede478106bde63643aa085311cb7a4155081c6ddd199b09a57f8956  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
