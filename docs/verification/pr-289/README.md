# PR #289 生产环境来源验收

[PR #289](https://github.com/wangyingang/sing-box-config-manager/pull/289) 引入[一次性手动探针](https://github.com/wangyingang/sing-box-config-manager/blob/813179f9ff421f01f1039acf0bec3d848852d51e/.github/workflows/rule-environment-probe.yml)。PR 提交 `b6c949a15b1d718409f37af0f248c813b8fed8f9` 与合并提交 `813179f9ff421f01f1039acf0bec3d848852d51e` 的 Git 文件树相同。合并前后均确认无待关闭工单。

## 正式仓库实测

`rules-production` 仅允许类型为 Branch 的 `main`，无标签规则、管理员绕过、等待或审批。两次手动触发均使用合并提交，均为 attempt 1。探针只判断环境内独立无权限标记 `RULE_3B_PROBE_MARKER` 是否存在，不引用正式凭据。

| 场景 | 运行和结果 | 包内证据 |
| --- | --- | --- |
| F01 | [main 绑定环境](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53171921473/job/164655809950) 的 protected 输出 yes，成功 | `run-main.json` |
| F02 | [同次运行不绑定环境](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53171921473/job/164655810306) 的 control 输出 no，成功 | `run-main.json` |
| F03 | [开发分支](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53171928098) 的 protected 被 GitHub 环境来源策略明确拒绝，步骤为零。运行预期失败，control 跳过 | `run-test.json` |

F03 的分支为 `codex/probe-289-2debd16711`。判定依据是 GitHub 对分支与目标环境的拒绝注释及受保护步骤未启动。脚本自身失败不能证明来源限制。三项验收均通过。

已删除标记和临时开发分支。验收前后环境 Secret 和变量均为零，没有新增 Deployment。两个仓库级 Secret 的名称和更新时间、未设置的生产开关、产物仓库 14 条分支的提交均与基线一致，合并未触发规则维护。对照见 `pre.json`、`post.json`、`marker-clean.json` 和 `branch-clean.json`。快照采集于任务分支清理前。

正式凭据尚在仓库级。此次未验证正式身份或写权限，未执行生产写入。后续接入工作流时需移除探针，并在迁移凭据前再次检查标记和活动运行。

## 审查与验证

- [云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/289#issuecomment-8286371970) 覆盖最终 PR 提交，无发现，未使用审查例外。独立审查未发现阻塞项。
- [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53171022124) 和[合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53171802604) 的 Detect changes、Workspace checks 均通过，Native sing-box 按事件规则跳过。见 `merge.json` 和 `main-ci.json`。
- `pre-merge/` 保留合并前的设置回读、审查和本地检查。其待验收说明对应当时状态。合并后的实测结果见上表。

下载[证据包](evidence.tar.gz)后，在文件所在目录校验外层摘要和两份内部清单。

```sh
printf '%s\n' '4fa496923c9731b1c7a36f85f53fc56cc4e23216c8cd8703b9b9e82087f32715  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
(cd "$evidence_dir/pre-merge" && shasum -a 256 -c SHA256SUMS)
```
