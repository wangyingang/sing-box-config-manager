# PR #229 DNS 业务完全覆盖验收

模板第 0 条 DNS 规则先拒绝查询，业务 `voice` 再为同一匹配条件指定服务器 `chosen`。使用相同域名后缀 `ok.example` 和引用同一内联规则集 `voice-sites` 的两组回归均通过。推演报告给出完全覆盖、模板来源 `/dns/rules/0`、业务 `voice` 和无法选中的服务器 `chosen`。两组分支都只有模板拒绝和默认 DNS，推演前后导出的 JSON 一致。#228 三项验收通过，已以 `COMPLETED` 关闭。[工单 #228](https://github.com/wangyingang/sing-box-config-manager/issues/228) · [PR #229](https://github.com/wangyingang/sing-box-config-manager/pull/229)

| 验证对象 | 提交 |
| --- | --- |
| PR head、本地最终验收和云端审查 | `f82527f76c88f0cdebbf7f2816d227f87df05738` |
| PR CI 检出的合并测试提交 | `d14a4faf4d62c798c0db0e067c0faaeb8be25423` |
| 实际合入 `main` 的提交 | `eadb41e0e54abdfddba9816f6cf1a41957271f91` |

三份提交的 Git 树均为 `fca3a2e9cdd5f18435453c24bdb49519e7e6dbc2`。归档中的 `records/git-trees.txt` 记录了对应关系。

- 在禁网且禁止执行原生 sing-box 的环境中，PR head 通过 66 项 DNS 推演、Route 推演和规则集公开接口测试。实际合并提交上另跑 3 项定向回归，涵盖上述两种有效输入，以及目标 Schema 拒绝规则集声明时的错误分支。完整 1.14.4 Schema 由调用方传入。合并后日志见 `records/merged-offline-228.log`。
- PR head 的本地工作区检查范围为 `check-only`，工具 167 项、Compiler 268 项、Pipeline 206 项全部通过，零跳过。该次检查向两项 Pipeline 测试提供了原生 1.14.4。早期一次检查有两项跳过，严格证据入口将该次标为失败。原始运行与最终结果分别保存在 `issue-228/workspace` 和 `issue-228/workspace-final`。
- PR 和合并后的 Workspace checks 均通过，各有 639 项通过，2 项依赖原生 sing-box 的 Pipeline 测试跳过。完整 Native sing-box 套件按工作流条件跳过。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46713789155) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46714872855)
- 云端 Codex 审查覆盖最终 PR head，未报告发现，行内评论和未解决讨论均为零。[审查结果](https://github.com/wangyingang/sing-box-config-manager/pull/229#issuecomment-7320820808)

[下载验收证据](evidence.tar.gz)。包内的 `SHA256SUMS` 覆盖 45 份文件，包括回归测试修复前后的日志、目标提交、工作区检查、CI、云端审查及合并前后工单状态。

```sh
echo '0ba7ef6d947278c4d6588e2e7600c7e949a4510b31eed2b84a5c9528f28b1871  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
