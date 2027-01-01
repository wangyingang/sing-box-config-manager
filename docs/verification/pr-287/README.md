# PR #287 项目授权与操作保护规则验收

[PR #287](https://github.com/wangyingang/sing-box-config-manager/pull/287) 明确[授权与委派](../../../AGENTS.md#授权与委派)、[分支清理与原工作区同步](../../agents/issue-tracker.md#分支清理与原工作区同步)以及[独立审查](../../agents/risk-review.md#独立审查)的操作边界。最终提交 `024aedf` 与合并提交 `526f198` 的 Git 文件树一致，合并前后均通过无待关闭工单校验。

| 核验项 | 结果 | 证据包内文件 |
| --- | --- | --- |
| 文档 | 三份文件与定稿一致，差异检查通过。核对 8 份文档和 Skill 中的 41 处本地链接，其中 12 处含锚点 | `verification/static.json` |
| 场景 | 三组独立审查推演 32 个场景，未发现阻塞问题 | `verification/scenarios.md` |
| 收尾工具 | 123 项现有测试和 2 项补充测试通过，无跳过。用临时仓库和模拟 GitHub 核对未提交修改、清理和快进同步的边界 | `verification/closeout-tests.log`、`verification/cleanup-probes.mjs`、`verification/cleanup-probes.log` |
| 审查与合并 | [首轮云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/287#issuecomment-8274176339)覆盖最终提交，无发现，未使用例外 | `verification/review.json`、`merge.json`、`trees.txt`、`before-merge.json`、`after-merge.json` |
| CI | [PR](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53096018510) 和[合并提交](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53105977663) 的 Detect changes 均通过，Workspace checks 和 Native sing-box 均按条件跳过 | `verification/review.json`、`main-ci.json` |

本次仅修改项目规则。静态推演识别出规则维护工作流在同一步骤声明两套凭据的既有风险。未调整技术隔离或凭据注入方式，未操作生产环境，未执行完整本地验收。

[下载验收证据](evidence.tar.gz)。在本目录核验压缩包和清单中的 14 份文件。

```sh
printf '%s\n' 'b0bb7dd712c7166d134809cb50d9cabd8323a11a5a50673703164a206115ad57  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
