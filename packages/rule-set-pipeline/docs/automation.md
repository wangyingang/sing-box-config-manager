# GitHub Actions 自动与手工运行

[`rule-maintenance.yml`](../../../.github/workflows/rule-maintenance.yml) 使用三种触发方式，业务写入均调用相同应用服务：

| 触发 | 配置与执行行为 |
| --- | --- |
| `main` 的正式配置 [`packages/rule-set-pipeline/config/rulesets.yml`](../config/rulesets.yml) push | 读取 main 当前配置，执行一次完整 sync，统一识别新增、换源和删除 |
| `acceptance-*` 的同一路径 push | 读取该分支当前配置，只向产物仓库同名隔离目标执行 sync |
| 每日 `23 20 * * *`（UTC 每日 20:23，北京时间每日 04:23） | 先做轻量预检，再按观察结果调用 sync 和 cleanup；已有未完成维护时先续做 cleanup，恢复可写后再 sync 和必要清理 |
| 手工 `workflow_dispatch` | 选择五个 operation 之一、target 和该操作需要的参数；target 默认 main，也可选择已准备的 acceptance 分支 |

例如在同一次正式配置提交中新增 A、将 B 换源、删除 C，push 会完成一次完整 sync，无需另发逐集命令。若 B 的来源失败，A/C 的成功保留，摘要列出 B 仍实际交付的版本，运行整体失败。修复后再次 push，或下一次每日 sync，会按当前配置继续处理。pinned 集跳过上游处理；手工 resume 后恢复 auto 并立即检查当前来源。生产更新开关关闭时，此次 push 显示未应用，而不会假装已经完成配置变更。

每日预检读取当前正式配置、维护和交付登记，以及当前稳定交付的 Git 记录和规则字节。Summary 和 JSON artifact 中的 `schedule-preflight` 记录观察范围、当前交付和下一步恢复入口；历史候选的资格由人工 `status` 审计，后续实际操作按需核验候选。两个生产门禁均关闭时，只报告 sync 与 cleanup 未应用。

日常编排分别保留 sync 和 cleanup 的结果；清理成功不能覆盖更新失败。单集普通来源失败不必阻止可安全执行的清理，共享状态或写入结果尚不明确时停止受影响写入。两类生产开关分别控制各自阶段；未完成维护无法恢复时不能继续更新。每日频率不改变候选保留年龄；不再使用 `RULE_CLEANUP_PERIOD_DAYS` 或 `RULE_CLEANUP_START_AT`。GitHub 的 [schedule 事件可能延迟或丢弃](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)，本模块不承诺准时触发。

稳定文件已提交而 HTTPS 回读暂时失败时，下次 schedule 可将仅关联已登记交付的 pending 交给同一个受保护的 sync 恢复；不重复提交已经核实的稳定交付。损坏、不可读、目标不符、归属未明或混合共享冲突仍阻止后续写入。恢复未完成，或更新门禁关闭而返回 disabled 时，不继续 cleanup，也不把 disabled 当作 pending 已解决。活动维护仍优先由 cleanup 沿用已固化计划恢复。

五个入口的参数保持一致：

| CLI | Node API | workflow_dispatch |
| --- | --- | --- |
| `status [id]` | `getRulesStatus({ id? })` | operation=status，可选 id；不接受 version/dry_run |
| `sync [--dry-run]` | `syncRules({ dryRun? })` | operation=sync，可选 dry_run；不接受 id/version |
| `pin <id> <version> [--dry-run]` | `pinRuleVersion({ id, version, dryRun? })` | operation=pin，必填 id/version，可选 dry_run |
| `resume <id> [--dry-run]` | `resumeRuleUpdates({ id, dryRun? })` | operation=resume，必填 id，可选 dry_run；不接受 version |
| `cleanup [--dry-run]` | `cleanupRuleHistory({ dryRun? })` | operation=cleanup，可选 dry_run；不接受 id/version |

## 执行身份与门禁

手工运行的 target 为 main 时，工作流运行分支也必须是 main。从开发分支运行只能选择已准备好同名配置和产物分支的隔离目标。手工工作流不接受内部维护阶段、证据 URL、expected-head、binary 或状态目录。

`plan` 在事件提交上校验目标、操作和参数，合法请求只启动以下一个执行 Job。执行 Job 检出当前分支，注入写凭据前再次核对原始事件、目标、配置分支和门禁。校验不通过即停止。按目标排队的 concurrency 与业务服务的配置修订、head 和 generation 检查继续生效。

| 请求 | Job | 业务步骤的产物写凭据 |
|---|---|---|
| 任意目标的 status、四种 dry-run | `read_only` | 无 |
| main 对应写入门禁关闭，或两个门禁均关闭的 schedule | `read_only` | 无，保留 disabled 结果 |
| main 对应写入门禁开启，或至少一个门禁开启的 schedule | `production` | `RULE_ARTIFACT_TOKEN` |
| acceptance-* 的实际写操作 | `acceptance` | `RULE_ACCEPTANCE_TOKEN` |

main 的 sync（含配置 push）、pin、resume 使用 `RULE_UPDATE_ENABLED`，cleanup 使用 `RULE_CLEANUP_ENABLED`。只有小写 `true` 开启。schedule 在同一个 Job 内按各自门禁恢复和执行，未恢复的 pending 仍会导致失败。

源码配置、GitHub 上游及公开产物 API 使用工作流自身的 `GITHUB_TOKEN`（`contents: read`）。公开 Raw、Git 查询和拉取使用匿名 HTTPS。只有产物 API 写请求及维护推送使用所选写凭据。缺失、失效或限流时报告错误，不换用其他身份。sing-box 子进程不接收 GitHub 凭据。Job 分工限制本工作流中的凭据传递，不能限制有权修改工作流的人另行引用仓库 Secret。

从 `rule-maintenance-result` 中的 `rule-execution.json` 核对 `executionMode`、`selectionReason` 以及事件、工作流和实际 checkout 的提交。输入校验或安装提前失败时，先检查失败步骤日志。跨版本重跑若旧工作流未传入新版执行身份，校验会拒绝执行。此时核对最新配置和授权后，使用当前工作流重新发起对应操作。

隔离验收的最小凭据设置：在源码仓库 `wangyingang/sing-box-config-manager` 的 **Settings → Secrets and variables → Actions → Repository secrets** 中保存 `RULE_ACCEPTANCE_TOKEN`。使用独立的 Fine-grained PAT，仅选择产物仓库 `wangyingang/sing-box-rule-artifacts`，仓库权限设为 **Contents: Read and write**，有效期只覆盖测试所需时间。创建步骤见 [GitHub Fine-grained PAT 文档](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token)。该 token 授权范围是仓库，不是 acceptance 分支；分支隔离由工作流和应用服务的目标校验约束。不要复制本机 `gh` 登录 token，也不要替换或修改生产 `RULE_ARTIFACT_TOKEN`。

旧事件或 rerun 重新读取对应配置分支的当前 head，并记录实际配置修订，不能重放已删除的旧定义。运行摘要与可下载 JSON 结果保留操作、目标、配置修订、各集实际交付与控制状态、失败原因及继续入口。未解决的 pending、共享状态异常及实际执行的 sync 或 cleanup 失败均使工作流失败。已观察到的维护或待恢复交付在后续操作处理成功后，整次运行可以成功。disabled 表示对应阶段未应用，仍待恢复的交付继续报告为失败。

### 生产环境与凭据迁移

只有 `production` Job 绑定源码仓库的 `rules-production`。在 **Settings → Environments** 选择 **Selected branches and tags**，只添加类型为 Branch 的精确规则 `main`，不加标签规则。关闭管理员绕过，不启用审批、等待或自定义保护规则。`deployment: false` 保留来源检查，不创建 Deployment 记录。环境限制来源分支，无法限定工作流文件。审查所有能在 main 执行的工作流，尤其是环境绑定和 Secret 引用。

目标状态是只在该环境的 **Environment secrets** 保存 `RULE_ARTIFACT_TOKEN`，仅由生产业务步骤映射为 `GH_TOKEN`。验收凭据仍在仓库级。**合并工作流不会迁移凭据。** 如果还保留同名仓库 Secret，未绑定环境的 Job 仍能引用它，环境中缺值时生产 Job 也能取得它。两级同名时环境值优先。仓库值在运行排队时读取，环境值在对应 Job 启动时读取。见 [GitHub Secret 作用域及读取时机](https://docs.github.com/en/actions/reference/security/secrets)。

迁移需要单独授权，保持两个生产门禁关闭。

1. 记录 main 提交、门禁、产物分支、环境策略及两级 Secret 名称和更新时间。由维护者确认能重新提供或签发正式凭据。无法恢复时保留旧值并停止。
2. 核对已合并工作流及全部凭据引用，确认临时探针和标记已移除。检查全仓库排队、等待和执行中的运行，排空可能持有旧值的任务。再次核对源码、环境和门禁。
3. 删除仓库级正式值并回读清单。重新检查跨窗口运行，确认旧任务已结束且环境内无同名值，再由维护者在 `rules-production` 录入正式值。
4. 回读保护规则及两级清单，确认无仓库级副本，验收凭据未变。按[验证指南](validation.md#生产环境来源与验收边界)执行已授权的检查，对照门禁及产物分支。

请求结果不明时先回读，发现旧运行或意外副本时暂停迁移。录入失败时保持生产写入关闭，在正确环境重新录入。不要自动恢复仓库级副本、改用验收身份或重跑历史生产写任务。凭据暂时不可用会阻止后续写入，不影响已有稳定文件。

## GitHub 原生失败通知

维护者在自己的 GitHub 账号中设置通知：

1. 打开 [Notification settings](https://github.com/settings/notifications)，找到 **System → Actions**。
2. 选择 **Email**，同时选择 **Only notify for failed workflows**，保存设置；使用账号已验证的通知邮箱。
3. 从通知或仓库 Actions 打开失败运行，阅读 Summary，下载结果 artifact，按实际当前版本和继续入口处理。

具体选项见 [GitHub Actions 通知设置](https://docs.github.com/en/subscriptions-and-notifications/how-tos/managing-github-actions-notifications)。GitHub 管理邮件内容和收件行为；定时任务通知对象与最初创建工作流、修改 cron 或重新启用工作流的人有关，不能据此承诺固定收件人。详见 [工作流通知规则](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs)。

本项目不配置收件人列表、SMTP、邮件 API 或发送队列，也不承诺每次失败必定送达。手工实际运行及 dry-run 失败也可能按账号设置触发原生通知；dry-run 本身不执行任何邮件发送。代码交付和 Actions 显示失败不等于邮箱已实收；生产启用、账号通知配置核验、原生 schedule 触发与邮箱实收应按部署时的实际证据记录。选择原因见 [自动运行与通知 ADR](adr/0003-automated-operations-and-native-notifications.md)。
