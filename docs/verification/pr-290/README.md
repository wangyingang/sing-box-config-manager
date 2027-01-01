# PR #290 规则维护生产环境接入验收

[PR #290](https://github.com/wangyingang/sing-box-config-manager/pull/290) 将[规则维护工作流](../../../.github/workflows/rule-maintenance.yml)的生产 Job 绑定到 `rules-production`，保留生产模式、main 来源及 main 目标检查，并移除 [#289 的一次性来源探针](../pr-289/README.md)。最终提交 `ffa72f3` 与合并提交 `84bbaf9` 的 Git 文件树相同。合并前后均确认无待关闭工单。

## 阶段三结果

| 核验项 | 结果 | 包内证据 |
| --- | --- | --- |
| 工作流及本地检查 | 222 项模块测试通过，无跳过。12 种错误配置、4 种合成凭据异常均被拒绝。类型、工作流语法和文档检查通过 | ZIP 内的 `README.md`、`module.log`、`negative.json`、`credentials.log` |
| 真实隔离生命周期 | 10 个 run 共 11 次执行，9 次成功、2 次按预期失败。5 次只读未移动产物分支，6 次进入隔离验收，生产 Job 全部跳过 | ZIP 内的 `attempts.json` 和 `automation/evidence.json` |
| 失败与重跑 | [部分失败](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53175300869)时缺失输入的规则保留旧版本，新增项正常交付。[重跑旧事件](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53174416599/attempts/2)保留事件 `22047c4`，读取最新隔离配置 `16d22c0`，未恢复已删除项 | 同上 |
| 审查与合并 | [首轮云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/290#issuecomment-8286753504)覆盖最终提交，无发现，未使用审查例外。独立审查无阻断项 | `merge.json`、`trees.txt`、`before-merge.json` 和 `after-merge.json` |
| CI | [PR](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53173337781) 和[合并提交](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53176734585)的 Detect changes、Workspace checks 均通过，Native sing-box 按条件跳过 | `merge.json` 和 `main-ci.json` |

两条临时验收分支均已删除。合并未触发规则维护。合并前后的 `pre.json` 和 `post.json` 显示，产物仓库原有 14 条分支、双门禁、仓库级 Secret 名称和更新时间、环境策略均未变化。两个生产开关未设置，环境内无 Secret、变量或 Deployment。快照采集于任务分支清理前。

正式凭据仍在仓库级。未迁移凭据、验证正式身份、执行生产写入或验证真实定时事件。生产 Job 跳过不能证明平台拒绝其他来源，平台来源验收见 #289。未重复执行完整本地验收与原生专项，[#288 的 151 项原生测试](../pr-288/README.md)仅作历史基线。

## 证据校验

[下载验收证据](evidence.tar.gz)。`pr-290-evidence.zip` 保留 PR 待审阅时的验收快照，合并状态以 `merge.json` 为准。在下载目录执行以下命令，校验外层摘要、8 份归档文件和 ZIP 内的 57 份文件。

```sh
printf '%s\n' '2d85af896bb155030e0ef36f5acd9a8c082db382644e565718168fe55d54ccbf  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
unzip -q "$evidence_dir/pr-290-evidence.zip" -d "$evidence_dir/acceptance"
(cd "$evidence_dir/acceptance" && shasum -a 256 -c SHA256SUMS)
```
