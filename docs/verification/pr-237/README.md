# PR #237 Route 引用无效规则集验收

在 `macos-standalone` 上，通过 Config Compiler 公开包入口和仓库完整的 sing-box 1.14.4 Schema 展开两份模板。第 0 条 Route 规则引用内联集合 `sites` 并执行 `reject`。后续业务 `voice` 引用同一集合并选择出站 `egress`。两份输入都能按顺序预览这条模板规则和业务规则。[工单 #233](https://github.com/wangyingang/sing-box-config-manager/issues/233) · [PR #237](https://github.com/wangyingang/sing-box-config-manager/pull/237)

| 集合成员的 `invert` | 第 0 条命中时的推演 | 覆盖与导出 |
| --- | --- | --- |
| 数字 `7` | 在 `invalid-rule` 停止，诊断为 `/route/rule_set/0` 的 `SCHEMA_INVALID` | 覆盖报告为空，直接导出失败。 |
| 布尔值 `false` | 返回 `reject` | 第 0 条完全覆盖 `voice`，覆盖来源为 `[0]`，该业务无法选中 `egress`。直接导出成功。 |

## 源码与验证

| 对象 | Git 提交 |
| --- | --- |
| PR 最终提交及云端 Codex 复审 | `41d2ba5db4ed665583293f20df68c3b069cb3da3` |
| 先行合入的 PR #236 | `095508e8303aa026a1a40766af39c0a138f2d3d6` |
| 实际合入两项修复的 `main` 提交 | `fa221c1f05a12e10d1f4c5c69b179454c7c2c8e6` |

- PR 最终提交通过 12 项 Route 定向回归、287 项 Compiler 常规测试、类型检查及构建。定向回归包括规则集字段别名、无效分支前后的覆盖来源，以及域名与端口同时命中时的部分覆盖。
- 合并提交的 Git 树为 `c701eed57ba627a4245d54bc505c4bba8698e1c6`，与两个 PR 最终提交预先计算的合并树一致。从该提交构建后，用包名分别运行 #232 和 #233 的公开接口用例。两个调用环境都只允许执行 Node.js，额外进程及网络探针均返回 `EPERM`。两组定向回归各通过 12 项，Compiler 常规测试 298 项全部通过，零跳过。[DNS 验收场景](../pr-236/README.md)
- 首次复验的源码副本缺少 Artifact Manifest 的两份测试文件。补入同一合并提交的契约文件后，从完整副本重跑全套测试。证据包保留了首次日志和最终重放脚本。
- PR 的 Workspace checks 有 658 项通过，实际合并提交有 669 项通过。两次各跳过 2 项 Pipeline 测试，Native sing-box 作业按工作流跳过。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46734526371) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46736723597)
- 两轮云端 Codex 审查均未报告发现，复审覆盖最终提交 `41d2ba5`，行内评论和未解决讨论均为零。[复审回执](https://github.com/wangyingang/sing-box-config-manager/pull/237#issuecomment-7324216768)
- #233 的四项验收均已勾选，工单已以 `COMPLETED` 关闭。父工单 #186 保持开放。[父工单 #186](https://github.com/wangyingang/sing-box-config-manager/issues/186)

## 证据包

[下载验收证据](evidence.tar.gz)。`SHA256SUMS` 逐项覆盖 71 份文件。`pr-head/` 和 `agent-run/` 分别保留任务工作区和独立运行目录中的原文件，`historical-sources.json` 记录两者的逐文件校验。`merged/` 保存合并树上运行的两份公开接口用例、沙盒重放脚本及测试日志，`github/` 保存合并前后校验、工单、云端审查和 CI 快照。

```sh
echo '17f76438764da15b87893c9d25bd45a81912d2d5f8b25f6c823a886a6962bd0c  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
