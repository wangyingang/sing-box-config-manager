# PR #247 用户内联规则集错误推演验收

用户内联规则集 `sites` 的 `domain_regex: "["` 现在会使引用它的 DNS 和 Route 命中分支返回带原诊断的 `invalid-rule`，保留路径 `/userInlineRuleSets/0/rules/0/domain_regex` 并停止分支。错误集合不再作为后续业务 `voice` 的覆盖来源。只改为 `^ok$` 后，两种推演恢复第 0 条拒绝和来源 `[0]` 的完全覆盖，分别指出无法由该业务选中的 `chosen` 与 `egress`，并可直接导出。#241 三项验收均通过，已以 `COMPLETED` 关闭。[工单 #241](https://github.com/wangyingang/sing-box-config-manager/issues/241) · [PR #247](https://github.com/wangyingang/sing-box-config-manager/pull/247)

| 验证对象 | 提交 |
| --- | --- |
| PR head、本地回归与云端审查 | `6b18d7ea9239e1c7f6aedb9008177817f1d1f280` |
| PR CI 检出的合并测试提交 | `a1d53e5b5b4278d843785cf24fe020ab2417e9bb` |
| 实际合入 main 的提交 | `0d02bd9a63409e7a97906624075f7218d33b8171` |

PR CI checkout 与实际合并提交的 Git 树均为 `c9d265894943bc4f75081398d573a93276000d2a`。PR head 基于更早的 main，其树不同；规则集错误映射、DNS/Route 推演和本次回归测试的文件内容与合并后相同。身份和范围见 `records/git-identities.json`、`records/changed-source-comparison.txt`。

- 本地类型检查与 Compiler 构建通过；常规测试 Compiler 323 项通过、Pipeline 204 项通过和 2 项跳过。本地日志见 `task-verification/`，不将其描述为完整原生验收。
- 使用完整 1.14.4 Schema，从构建后的公开入口运行禁网且禁止执行原生 sing-box 的回归，3 项通过；包括错误草稿、仅修复正则、裁剪未使用声明后仍保留原始诊断索引。网络和原生执行探针均被 `EPERM` 拒绝。未运行原生集成测试。
- [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46755730289) 与[合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46756562205) 的 Workspace checks 均通过：工具 167 项、Compiler 327 项、Pipeline 204 项通过；Pipeline 2 项因缺少 `SING_BOX_TEST_BINARY` 跳过。Native sing-box 套件按工作流条件跳过。原日志和逐运行统计见 `records/`。
- 本地 Standards/Spec 审查均无 findings。[云端 Codex 首轮审查](https://github.com/wangyingang/sing-box-config-manager/pull/247#issuecomment-7327221207)覆盖最终 PR head，无 findings、行内 comments 或 review threads；审查后无源码修改。

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 37 份文件，包含原始日志、诊断回归、隔离策略与探针、源码身份、CI 和审查快照、验收正文及合并前后核验。

```sh
echo '3f12a696022f939356b808fb39218bd339f7cf142eb40f2ca2762b17ecbcfb33  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
