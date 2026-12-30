# PR #266 云端审查与合并收尾验收

[PR #266](https://github.com/wangyingang/sing-box-config-manager/pull/266) 的最终提交 `d722f5d` 与 squash 合并提交 `11c845f` 的 Git 文件树相同。合并前后均通过无待关闭工单校验。[首轮云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/266#issuecomment-8214218632) 覆盖最终提交，无 findings。实际预览和合并均走默认路径，未使用[云端审查例外](../../agents/issue-tracker.md#云端审查例外)。

| 验收范围 | 结果 | 包内证据 |
| --- | --- | --- |
| 提交与交付 | 8 个文件变更，PR 与合并提交的文件树一致 | `changes.txt`、`before-merge.json`、`after-merge.json`、`closeout.json` |
| 本地工具回归 | `pnpm test:tools` 通过 211 项，无跳过。临时 Git 仓库和模拟 GitHub 覆盖两类例外、合并前状态变化、回执丢失、分次清理及错误拦截 | `tools.log` |
| 真实 PR 只读预览 | #265、#260 通过。#236 的审查未覆盖最终提交。#203、#208 还保留未解决 findings 标记，后三个 PR 均按默认规则被拦截 | `historical-previews.json` |
| [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/52707020414) 与[合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/52708140477) | 工具 211 项、Compiler 常规 335 项、Pipeline 204 项、Compiler 公开包 305 项通过。Pipeline 跳过 2 项，Native sing-box 作业按工作流跳过 | `pr-ci.json`、`pr-tests.log`、`main-ci.json`、`main-tests.log` |

归档保留核验所需的报告字段和测试结果，省略本机路径。真实 GitHub 上没有使用例外执行合并或清理。工具检查记录与状态，证据是否充分、问题是否解决及授权范围仍需人工判断。未运行完整原生集成验收。

在本目录核验[证据包](evidence.tar.gz)及其内部清单。

```sh
printf '%s\n' '29c694585faeb877c36d67e0fd44efa7f0a6943a66f0f1a2bcbf35d84d8b683d  evidence.tar.gz' | shasum -a 256 -c
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
