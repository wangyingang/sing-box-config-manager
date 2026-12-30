# PR #281 独立审查机制验收

[PR #281](https://github.com/wangyingang/sing-box-config-manager/pull/281) 在 [AGENTS.md](../../../AGENTS.md#risk-review) 和[风险审查指南](../../agents/risk-review.md#独立审查)中明确了独立审查的触发条件、职责、反证与分歧处理。PR 最终提交 `e85799a` 与合并提交 `723d740` 的 Git 文件树一致。合并前后均通过无待关闭工单校验。

| 核验项 | 结果 | 证据包内文件 |
| --- | --- | --- |
| 定稿和引用 | 仅两份文件三处变更，差异检查通过。核对 14 处链接，其中含 4 处锚点，另核对 6 个文档路径 | `verification/static.json`、`verification/check-docs.py` |
| 场景重放 | 三个独立上下文只读检查 14 个场景，各抽查一次，判断均符合预期。覆盖风险触发、分工、反证、证据限制及云端审查边界 | `verification/scenarios.md` |
| 审查和合并 | [首轮云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/281#issuecomment-8215900609)覆盖最终提交，无发现，未使用例外 | `merge.json`、`trees.txt`、`before-merge.json`、`after-merge.json` |
| CI | [PR](https://github.com/wangyingang/sing-box-config-manager/actions/runs/52717744677) 与[合并提交](https://github.com/wangyingang/sing-box-config-manager/actions/runs/52718360847) 均通过 Detect changes，按条件跳过 Workspace checks 和 Native sing-box | `verification/review.json`、`main-ci.json` |

任务 worktree 只包含项目跟踪的 `verify-project`。本次直接委派独立审查，未运行第三方 `code-review`。场景重放仅验证规则判断，未验证跨会话长期触发效果，未执行完整本地构建或原生集成验收。

[下载验收证据](evidence.tar.gz)。在本目录核验压缩包和清单中的 12 份文件。

```sh
printf '%s\n' 'e3fc2b64b1319c6564db7866ad96dc0f9a09db1d65151d0c1cd700b20b6ef809  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
