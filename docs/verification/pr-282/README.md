# PR #282 设计工作流验收

[PR #282](https://github.com/wangyingang/sing-box-config-manager/pull/282) 在 [AGENTS.md](../../../AGENTS.md#design-workflow) 中增加[设计工作流](../../agents/design-workflow.md)入口，明确访谈、原型、Spec 和正式实施的授权与完成条件，并补充[工单跟踪约定](../../agents/issue-tracker.md#用-map-工单组织子工单)。最终提交 `cd16ff6` 与合并提交 `c5eb94c` 的 Git 文件树一致，合并前后均通过无待关闭工单校验。

| 核验项 | 结果 | 证据包内文件 |
| --- | --- | --- |
| 文档 | 三份文件与定稿一致，差异检查通过。核对 16 处链接，其中 8 处含锚点，以及 GitHub CLI 参数 | `verification/static.json` |
| 场景 | 三组独立审查推演 25 个场景，未发现阻断问题。只读核对设计地图的 13 张子工单，按当时状态筛选出两项候选 | `verification/scenarios.md`、`verification/map.jsonl` |
| 审查与合并 | [首轮云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/282#issuecomment-8217800445)覆盖最终提交，无发现，未使用例外 | `verification/review.json`、`merge.json`、`trees.txt`、`before-merge.json`、`after-merge.json` |
| CI | [PR](https://github.com/wangyingang/sing-box-config-manager/actions/runs/52730144514) 和[合并提交](https://github.com/wangyingang/sing-box-config-manager/actions/runs/52731420008) 的 Detect changes 均通过，Workspace checks 和 Native sing-box 均按条件跳过 | `verification/review.json`、`main-ci.json` |

场景推演未实际改写工单、并发写入地图、制作原型或组织用户试用。未验证所有可选 Skill 在新工作区中的自动发现和执行，未执行完整本地构建或原生集成验收。标签、认领和阻塞状态以验收时的快照为准。

[下载验收证据](evidence.tar.gz)。在本目录核验压缩包和清单中的 12 份文件。

```sh
printf '%s\n' '092300e53a51b12786b581ce5c0ea8adb855fe8382487d3abca2180ca5ca2efa  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
