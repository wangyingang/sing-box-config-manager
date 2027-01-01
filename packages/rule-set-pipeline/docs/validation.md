# 规则集验证

仓库统一入口区分常规检查、原生集成与在线验收，并记录运行范围、源码身份和跳过项。[开发检查与验证](../../../docs/development/verification.md)

## 本地测试与只读验收

在仓库根目录执行。包测试检查配置、解析、操作与传输等逻辑。原生集成使用真实 sing-box 1.14.4 和隔离的 Git、上游与客户端，不写入 GitHub。

```sh
pnpm --dir packages/rule-set-pipeline test
SING_BOX_TEST_BINARY=/absolute/path/to/sing-box-1.14.4 pnpm --dir packages/rule-set-pipeline test:integration
```

| 要验证的行为 | 公开入口与证据 |
| --- | --- |
| 选择版本、固定、并发与证据完整性 | `test/integration/rules-selection.test.ts` 比较候选和稳定字节；`status` 只检查结构，`pin` 还会原生复验。[历史断言迁移](../../../docs/verification/issue-94.md) |
| 共享来源、单集失败与部分成功 | `test/integration/rules-inputs.test.ts` 包含四集双来源场景。[输入验收](../../../docs/verification/issue-96.md) |
| 清理、中断与恢复 | `test/integration/rules-cleanup*.test.ts` 检查保留、交错和恢复。[清理验收](../../../docs/verification/issue-98.md) |
| 客户端从稳定地址重新加载 | `rules-domain-client.test.ts`、`rules-cidr-client.test.ts` 和 `client-failure-recovery.test.ts` 通过新请求观察切换及缓存恢复。部分集成使用固定修订的旧 Compiler 测试样本。[客户端验收](../../../docs/verification/issue-97.md) |
| 固定 Release 的真实构建与加载 | 设定 `SING_BOX_TEST_BINARY` 后运行 `pnpm --dir packages/rule-set-pipeline test:release`，读取固定官方 Release，检查域名清单与代表性匹配。[入口与证据](../../../docs/verification/issue-101.md) |

## 远端隔离验收

以下探针按需启用，会写入指定隔离目标。需要相应的 GitHub 权限；没有实际运行的远端探针应记为跳过。

正式 16 集的真实 GitHub 验收使用尚不存在的隔离分支、具有该分支写权限的 `gh` 登录、原生编译器和新证据路径。

```sh
RULE_FORMAL_V4_PROBE=1 \
RULE_FORMAL_V4_EVIDENCE=/absolute/path/to/new-evidence.json \
SING_BOX_TEST_BINARY=/absolute/path/to/sing-box-1.14.4 \
pnpm --dir packages/rule-set-pipeline test:acceptance:rules
```

探针用正式 v4 配置和实时上游首次同步，逐集核对固定上游内容和全部匹配谓词，再验证当前候选、Git 中的交付记录及固定候选、固定交付和稳定分支地址。两种格式均通过真实加载和正反例匹配。探针在隔离目标执行 pin、resume 及清理预览，结束时删除隔离分支并核对生产 refs 与门禁。旧验收的来源和范围保留在 [#96](../../../docs/verification/issue-96.md) 与 [#164](../../../docs/verification/issue-164/README.md) 的历史记录。

若同步中断且原探针已清理分支，可通过 `RULE_FORMAL_V4_RESUME_EVIDENCE` 指向该次证据，并为续跑另设证据路径。探针会核对配置摘要、初始空提交及上一轮记录的隔离 head，再从同一提交链继续。已交付候选需要保留原身份。

cleanup 的真实隔离验收使用单独入口，四集包含域名与 CIDR，验证首次发布时间窗口、当前/pin 豁免、切换中断、HTTPS 回读失败恢复及两轮清理后版本选择：

```sh
RULE_CLEANUP_PROBE=1 \
RULE_CLEANUP_EVIDENCE=/absolute/new-cleanup-evidence.json \
SING_BOX_TEST_BINARY=/absolute/path/to/sing-box \
pnpm --dir packages/rule-set-pipeline test:acceptance:cleanup
```

必须提供尚不存在的证据文件，探针在首次远端写入前保留源码身份。只创建随机 `acceptance-issue-98-*` 目标及其维护临时引用，真实来源/Git/HTTPS 与原生验证继续执行。证据记录成功或失败、运行/回读、生产 main/candidates 与 Actions variables 前后对照，以及临时引用清理结果。默认 CI 和完整本地验证不打开门禁。

原子引用与租约是独立 transport 能力；使用 `RULE_MAINTENANCE_REF_PROBE=1 pnpm --dir packages/rule-set-pipeline test:acceptance:transport` 显式验收。该入口保留随机隔离引用、原子更新与陈旧租约拒绝，不调用旧人工维护阶段。常规 transport 保护在 `test/maintenance-transport.test.ts`；候选清理与交错保护在 `test/integration/rules-cleanup*.test.ts`。

push／dispatch 自动化验收使用显式入口，必须指定已经推送的受审查分支和它的完整 40 位 commit SHA，以及尚不存在的证据目录：

```sh
RULE_AUTOMATION_PROBE=1 \
RULE_AUTOMATION_BRANCH=codex/reviewed-implementation \
RULE_AUTOMATION_COMMIT='<完整的受审查commit-SHA>' \
RULE_AUTOMATION_EVIDENCE=/absolute/path/to/new-automation-evidence \
pnpm --dir packages/rule-set-pipeline test:acceptance:automation
```

该入口要求本机 `gh` 登录可创建和删除两个仓库的隔离分支、触发及读取 Actions。只创建随机 `acceptance-automation-*` 源码配置分支和同名产物目标。真实隔离写入需要独立 `RULE_ACCEPTANCE_TOKEN`，只读操作不使用它。工作流按需安装并校验真实 sing-box。

探针在运行前、后续 push/dispatch、运行轮询及旧事件重跑前核对受审查分支 head，不会自动接受新 head。逐次核对事件、工作流和 checkout 提交及实际执行的 Job。status 和四种预览必须进入 `read_only` 且产物 head 不动，实际写入只进 `acceptance`。重跑保持旧事件和工作流身份，但必须检出当前隔离配置分支并读取当前配置。部分失败及旧事件重跑预期显示失败，探针还会检查已完成交付和失败项。仅在业务断言、生产状态比对和临时资源清理均成功后，证据中的 `passed` 才为 true。

常规测试使用合成凭据验证生产路由、缺失凭据拒绝、子进程环境和输出脱敏。真实隔离运行不打开生产门禁。复核公开读取能力时，使用没有产物写凭据的 runner，分别核对源码分支、产物 ref、commit、tree、blob、路径历史、Raw、匿名 Git 及上游请求，并检查完整 status 和四种预览的结果与限额。

证据目录保存本地探针源码身份、受审查 branch/SHA、每次配置内容与 commit、运行及 attempt、实际工作流/checkout SHA、摘要与业务结果、生产 refs/Actions variables 前后对照及隔离清理结果。门禁未打开时跳过，不能作为验收通过。默认 CI 与完整本地验证不会启用此远端写入入口；本地拒绝测试使用外部 `gh` 故障模拟，不能代替真实 push/dispatch，也不能把手工通过表述为 schedule 已观察或邮件已实收。当前覆盖、旧 suite 退役及实际执行证据见 [#100 记录](../../../docs/verification/issue-100.md)。

## 生产环境来源与验收边界

结合[生产环境与凭据迁移](automation.md#生产环境与凭据迁移)分别核对以下证据。

- **工作流结构。** 模块测试解析实际 YAML，检查生产分支、目标、模式、环境绑定和业务步骤的凭据映射。其他工作流直接引用正式凭据、绑定同名环境或动态选择环境时需要审查。静态检查不能证明 GitHub 已执行来源限制。
- **平台来源。** [首次来源验收](../../../docs/verification/pr-289/README.md)使用无权限标记。main 绑定环境可见，未绑定不可见。非 main 分支必须由 GitHub 明确因来源限制拒绝，且受保护步骤未启动。Job 跳过或脚本退出失败不足以证明拒绝。一次性探针已完成用途，勿用真实凭据复现。
- **隔离生命周期。** 上述自动化入口逐次核对事件、执行身份和 Job，生产 Job 应全部跳过。检查只读操作前后的产物 head、失败与重跑结果、临时分支清理及生产状态。该入口不验证正式凭据。
- **迁移后复核。** 核对正式 Secret 仅存在于目标环境，验收 Secret 的作用域及更新时间不变。获授权后从 main 分别执行 status 和 sync 预览，观察双门禁关闭时的自然定时运行，核对只读路径和未变化的产物分支。尚未发生的定时事件记为待观察。设置回读和只读业务运行均不能证明正式凭据认证成功或具有生产写权限。真实身份认证及生产写入各需单独授权。

## 历史验收

- 操作入口、候选保留和自动化的决定及验收分别见 [#84](../../../docs/verification/issue-84.md)、[#85](../../../docs/verification/issue-85.md)、[#86](../../../docs/verification/issue-86.md)。旧 `update`、`rebuild`、`activate`、`rollback` 和分阶段维护命令已退役。
- 旧产物状态的转换和保护见 [#99](../../../docs/verification/issue-99.md)，集成测试共享基础状态的范围和运行时间见 [#132](../../../docs/verification/issue-132.md)。
- 早期五集首次交付共发起 20 次产物 Raw GET，在候选和稳定交付 commit 上各回读 10 个规则文件。该计数只对应当次场景。[#138 回读范围](https://github.com/wangyingang/sing-box-config-manager/issues/138)
- 早期转换、原生验证、候选、激活、回滚、重建及四集配置分别见 [#15](verification/issue-15.md)、[#16](verification/issue-16.md)、[#18](verification/issue-18.md)、[#19](verification/issue-19.md)、[#20](verification/issue-20.md)、[#22](verification/issue-22.md)、[#67](verification/issue-67.md)。客户端故障与实机试用见 [#21](verification/issue-21.md) 与 [SFM TestFlight 记录](verification/sfm-testflight-2026-11-09.md)。
