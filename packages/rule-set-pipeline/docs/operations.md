# 规则集运维与状态诊断

从仓库根目录运行以下命令。检查配置格式和来源示例见[规则来源](rule-sources.md)，返回字段见[操作与状态契约](../contracts/rules-operations.md)。

所有操作支持 `--json`，四种写操作支持 `--dry-run`。

CLI 在 stderr 显示当前阶段、规则集和累计耗时；同一阶段超过 15 秒仍持续提示。stdout 保留最终文本或单个 JSON 结果，例如 `pnpm --silent rules sync --json > result.json` 可保存结果并在终端查看进度。进度仅说明当前正在处理什么，成功与否以最终结果及退出码为准。

| 命令 | 可观察的结果 |
| --- | --- |
| `pnpm rules status [id]` | 读取正式配置与远端事实，显示期望来源、当前交付、auto/pinned、候选、配置差异与异常；不写入或恢复任务 |
| `pnpm rules sync` | 处理全部配置差异，并为允许自动更新的规则检查最新来源、构建、验证、发布及交付；不提供单集或来源筛选 |
| `pnpm rules pin <id> <version>` | 交付该集一个仍保留且兼容的版本，并停止该集全部上游自动处理；可以固定当前版本，重复同一操作幂等 |
| `pnpm rules resume <id>` | 对齐该集当前正式来源，保存 auto，然后立即检查并更新；失败仍保持 auto，保留原交付 |
| `pnpm rules cleanup` | 按正式保留期清理非当前候选并重建受管 Git 历史；保护当前交付和 pin，不检查新上游；中断后重跑同一命令继续 |

例如，正式配置一次新增 A、将 B 从 X 换到 Y、删除 C。`sync` 可以交付 A、删除 C，并在 Y 获取失败时报告部分失败。此时 B 已撤销旧 pin，显示期望 Y、控制 auto、实际仍交付 X 的旧版本。修复来源后再次 `sync` 继续处理，无需撤销 A/C 的成功。

以下示例只查询或预览。实际应用时，确认目标和预计变化后再移除对应命令的 `--dry-run`。

```sh
pnpm rules status
pnpm --silent rules status openai --json
pnpm --silent rules sync --dry-run --json
pnpm rules pin openai '2026-11-16T12:34:56.789Z~1234abcd' --dry-run
pnpm --silent rules resume openai --dry-run --json
pnpm --silent rules cleanup --dry-run --json
```

pin 示例的版本仅说明格式。实际操作先从 `status openai` 中选择 `selectable: true` 的 `versionId`；不要把 Git head、Release tag 或证据 URL 当作版本参数。人工 `status` 从 Git 审计所查询规则集的全部相关保留候选。核心事实或规则字节损坏时报告不可选原因，缺失的纯追溯文件通过 `missingTraceFiles` 提示。该审计的产物 Raw 请求、原生执行和写入均为零。

sync/pin/resume 的 `--dry-run` 检查真实输入和必要的原生验证；cleanup 的预览只盘点保留集合，不执行原生复验或引用切换。所有预览均不发布候选、不登记控制或进度、不消费正式版本身份，输出区分已验证条件、预计变化和尚未验证的内容；正式执行重新核对前提。

无效 pin 不改变控制、当前交付或尚未同步的配置。新 pin 可以选择当前规则代次内保留的旧源版本；再次实质换源会撤销该固定。`resume` 不补跑固定期间的中间版本，已经为 auto 时也立即检查。

整体结果为 `success`、`disabled`、`partial`、`failed` 或 `pending`。完全成功、无变化、正常固定跳过及环境门禁关闭时返回 0；`disabled` 明确表示未应用，不能当作配置已经生效。部分失败、失败和待核实均返回 1。`pending` 表示提交、回读结果、历史候选归属仍待核实，或维护隔离尚未结束。先查看 status，再根据返回的继续入口处理，不能当作没有发生变更。具体 JSON 字段见 [操作与状态契约](../contracts/rules-operations.md)。

## 同步中断后如何继续

先运行 `pnpm rules status <id> --json` 查看当前交付、候选和 `continueWith`。中断的构建或发布由 `sync` 按原候选和固定输入核实。已有当前版本时，恢复成功的候选先成为可选历史版本，再由最新上游决定是否切换。没有当前版本且只有一个有效在途候选时，可以直接复验并交付。已登记、待核实的稳定交付沿用原操作恢复。

例如，A 正在交付、B 构建中断，上游随后回到 A。重跑 `sync` 会补齐 B 的证据，并继续交付 A。固定输入不可得、证据冲突或历史发布时间缺失时，结果会指出哪一项需要核实。清理期间的中断按 `continueWith` 重新运行 `cleanup`。

多个规则集共享来源时，系统按来源获取输入，各集独立验证。如果仅其他 DLC 列表变化，`successfulInput.source` 可以更新到本次摘要，`current.source` 继续记录当前规则文件实际使用的输入。Git 文件、固定 HTTPS 输入和原生验证的复用条件见[上游文件身份与回退](../contracts/rules-operations.md#上游文件身份与回退)。候选和稳定文件回读次数及操作历史见[证据回读](../contracts/rules-operations.md#证据回读)和[性能验收记录](../../../docs/verification/rules-performance.md)。

## 环境与远端状态

本地 CLI 和默认 Node 宿主使用现有 `gh` 身份访问 GitHub，来源读取可使用 `GITHUB_TOKEN` 或 `GH_TOKEN`。运行环境应具备源码读取及所选操作需要的产物权限。Actions 按[执行身份与门禁](automation.md#执行身份与门禁)分配凭据。status、预览和被门禁关闭的操作均无需配置产物写凭据。

产物仓库固定为 `wangyingang/sing-box-rule-artifacts`，目标分支须已存在且有初始提交。工具不创建仓库、凭据或目标分支。cleanup 仅创建、核验并清理本次维护拥有的临时分支。中断后如仍有临时引用待删除，恢复时核对原 journal、目标和检查点。无法确认归属时保留引用并报告 pending。

原生构建固定使用 sing-box **1.14.4**、Source Format **4**。可在环境中配置绝对路径 `SING_BOX_BINARY`，也可使用本机 sbvm 已安装的 1.14.4 或 PATH 中的 binary；实际版本与能力仍由原生验证检查。

| 目标 | 状态与候选 | 稳定入口 |
| --- | --- | --- |
| `main` | 产物仓库 `candidates` 分支 | 产物仓库 `main` 分支 |
| `acceptance-*` | 专用隔离分支 | 同一隔离分支 |

`RULE_TARGET` 选择已准备的目标，省略时为 `main`。生产更新类写入（sync/pin/resume）只在 `RULE_UPDATE_ENABLED=true` 时允许；历史清理只在 `RULE_CLEANUP_ENABLED=true` 时允许，两个开关默认关闭。CLI、默认 Node 宿主和 Actions 共用这两个门禁，不能改用另一入口绕过。关闭时返回 `disabled`、本次配置修订和未应用原因；它不改变单集 auto/pinned 控制。status 与 dry-run 保持只读，可在写入开关关闭时使用。

隔离目标仅限 `acceptance-*`，不会写产物 main/candidates。默认 CLI/API 仍读取源码 main 当前配置；可信隔离宿主可通过 `RULE_CONFIG_BRANCH` 选择与目标同名的 acceptance 分支，不能用隔离配置授权生产写入。Actions 的隔离运行固定使用同名配置分支。源码配置分支和产物目标须事先准备，配置修订每次从当前 head 解析。环境变量和凭据属于宿主部署配置，不是日常命令参数；启用生产开关、转换生产旧状态及实际运行都需要对应授权。

`sync` 可以为没有受管内容的目标建立缺失状态；发现未知 schema 或未管理的已有内容时拒绝覆盖。正式状态完全保存在远端，换机器不依赖本地缓存。v4 从空状态开始，早期状态转换见[历史记录](../contracts/rules-operations.md#一次性转换)。

每次写入绑定配置修订、输入绑定、控制 revision、规则代次和预期 Git head。并发变更或新配置会使旧操作失效。未知提交先核实原操作；共享写入结果不明时停止相关写入，不用另发一次操作掩盖未知结果。

从配置删除一集后，sync 撤销稳定文件、交付记录、候选和可用索引，并保留防迟到任务的最小记录。有受管内容被移除时，结案提交同时记录待回收历史。相同 ID 再新增使用新代次。已删除的内容仍可能留在旧 Git 历史、CDN 或客户端缓存中。

## 候选保留与历史清理

`cleanup` 以候选首次成功发布的 `publishedAt` 判断年龄。一天为 UTC 连续 24 小时；截止时间为本次 `cleanupObservedAt` 减正式配置的 `candidateRetentionDays`。发布时间等于或晚于 cutoff 的完整候选保留，早于 cutoff 且无保护依赖的候选可删除。

每日仍评估保留期。只有过期且不受保护的候选、已确认失效的残留或已登记的删除历史会触发重建。控制、来源观测和成功输入记录的变动本身仅增加操作历史。没有回收对象、阻塞项或待续维护时，`cleanup` 返回 `unchanged`，原生复验、产物 Raw HTTP、基线写入和引用切换均为零。

当前交付和 pin 目标不受年龄限制。换源失败时仍在交付的旧源版本也属于当前版本。例如 A 已发布 60 天但仍被固定，30 天保留期不会删除它；B 替代 A 后，A 仍按原始发布时间判断，下次清理即可移除，不从替换当天重新计时。

```sh
pnpm rules cleanup --dry-run --json
pnpm rules cleanup --json
# 中断后使用同一入口；不需要选择内部阶段
pnpm rules cleanup --json
pnpm rules status openai
```

预览列出观察时间、截止时间、保留/删除候选及原因、保留候选核心文件与当前稳定文件的逻辑字节数、阻塞项和其他引用，不进入维护或执行恢复。实际执行先隔离写入，再固化本次计划，复制保留候选的核心文件和已有追溯文件，回读新候选固定地址的 JSON/SRS 并切换受管基线，最后回读稳定分支的 JSON/SRS 入口、清理自己的临时引用并恢复写入。恢复沿用原计划；跨日重跑或调整保留期不能扩大该次删除范围。切换后中断会继续核验和收尾，不回滚到旧基线。

清理保留 `versionId`、`publishedAt`、原始来源以及稳定字节/URL，可重写内部 Git commit 和证据地址。完成后 `status` 仍列出保留候选，兼容版本仍可 `pin`。cleanup 不获取最新上游、不生成新候选、不解除固定；sync 不暗中清理。未完整发布、历史时间不明或仍需核实的操作不能按年龄删除，结果列出阻塞原因，无法证明安全时保持 pending。

受管历史回收同时覆盖 candidates 与 main；单分支隔离目标使用同一流程。工具只删除本次维护拥有且 head 匹配的临时/旧引用，其他分支和标签保留并报告；它们可能继续引用旧历史。不承诺固定仓库体积、GitHub 立即回收对象或旧 SHA 立即不可访问。稳定入口核验完成且本轮临时引用处理完毕后，恢复写入的状态提交清除待回收标记。

## Node API

公开包入口与 CLI 共用同一应用服务：

```ts
import {
  getRulesStatus, syncRules, pinRuleVersion, resumeRuleUpdates, cleanupRuleHistory,
} from '@sing-box-config-manager/rule-set-pipeline';

const status = await getRulesStatus({ id: 'openai' });
const preview = await syncRules({ dryRun: true });
const cleanupPreview = await cleanupRuleHistory({ dryRun: true });
```

`pinRuleVersion({ id, version, dryRun? })`、`resumeRuleUpdates({ id, dryRun? })` 和 `cleanupRuleHistory({ dryRun? })` 使用同一结果模型。宿主可通过可信 `context` 注入当前正式配置读取器、受限仓库、目标与 binary；它是集成/隔离测试边界，不是接受不可信调用者任意目标的 API。`draft` 只供 `syncRules({ draft, dryRun: true })`。
