# sing-box-config-manager

本项目帮助管理者维护 sing-box 配置，并让配置引用的系统规则持续更新。

例如，管理者为家人的电脑和手机分别准备配置。两份配置可以复用同一个代理节点，但平台限制、DNS 策略和路由策略各自保存。节点连接信息更新后，由管理者明确选择哪些配置升级；系统规则更新则经过验证和激活，通过稳定地址交给客户端获取。

## 模块如何协作

仓库采用三模块 pnpm monorepo：

| 模块 | 接收什么、完成什么 | 当前边界 |
| --- | --- | --- |
| [Rule Set Pipeline](packages/rule-set-pipeline/README.md) | 根据正式配置协调新增、换源和删除，验证候选后交付稳定规则入口 | `pnpm rules` 提供 status、sync、pin、resume、cleanup；正式配置定义域名与地址规则集。实际交付以产物清单和稳定入口为准 |
| [Config Compiler](packages/config-compiler/README.md) | 将模板、配置选择、节点修订、规则元数据和客户端能力组合成完整配置，并检查错误 | 已实现纯内存编译、发布快照及 Node 本地发布适配器 |
| [Configuration Manager Web App](apps/web/README.md) | 计划负责编辑、存储、管理授权、配置交付和订阅服务 | 当前只有工作区骨架及 Compiler 依赖，没有页面、HTTP API 或数据库 |

管理者保存的一份配置选择称为 **Recipe**。它记录使用哪个模板和节点修订，以及 DNS、Route 策略的顺序。模板提供公共设置和可复用策略；节点修订保存某个代理服务在一个固定版本中的连接信息。

调用 Compiler 的应用或脚本称为**宿主**。宿主负责取得可信依赖、检查管理权限和保存数据。Compiler 只处理传入的内存对象，不查询数据库、不下载规则，也不自行执行 Pipeline。真实 `sing-box check` 由宿主提供的执行器完成；仓库已有 Node 本地执行器。

Pipeline 将每个规则集以 JSON 和 SRS 两种格式交付，并在交付记录中列出稳定地址。宿主为 Recipe 的系统规则订阅提供这些地址，并声明适用的 DNS 或 Route 用途和所需客户端能力。Compiler 据此生成远程规则配置。两个包的构建产物可以独立运行。Web App 目前只有工作区骨架。[Pipeline 交付契约](packages/rule-set-pipeline/contracts/README.md) · [Compiler 订阅输入](packages/config-compiler/contracts/rule-subscription-v2.md)

## 配置发布与规则更新

项目中有两种不同的发布与更新：

- **配置发布**：固定 Recipe、模板、节点和校验结果，生成可交付的配置快照。继续编辑草稿不会改变已经发布的快照。
- **规则交付**：管理者提交正式配置，用 `pnpm rules sync` 统一处理新增、换源、删除与最新输入。`pin` 交付选定版本并停止该集全部自动处理，`resume` 恢复 auto 并立即更新。客户端按自身机制从稳定入口获取规则。部分失败保留独立成功及失败集的原交付。详见 [CLI 操作](packages/rule-set-pipeline/README.md#操作分别产生什么结果)。`cleanup` 每日评估保留期，只在有过期且不受保护的候选、已确认失效的残留或已删除的受管历史需要回收时重建。当前和 pin 目标受保护，中断后重跑同一命令继续。配置 push 会触发完整 sync，每日任务组合更新和历史清理；生产写入分别受更新与清理开关控制，默认关闭。失败详情保存在 Actions 摘要与结果文件，通知使用 GitHub 原生失败邮件。详见 [自动运行与通知](packages/rule-set-pipeline/README.md#actions-自动与手工运行)。代码合并不等于生产转换或启用。

Recipe／Template v2 使用 Rule Subscription v2 绑定稳定入口。配置发布时，快照保存选中的订阅声明；此后客户端按自身更新机制从稳定地址获取规则。模板和节点使用固定修订。Recipe／Template v1 通过 Artifact Manifest v2 绑定固定产物。[规则订阅决策](docs/adr/0006-follow-active-rule-subscriptions.md) · [固定产物契约](packages/rule-set-pipeline/contracts/artifact-manifest-v2.md)

## 第一次阅读

1. 阅读 [Compiler 的配置生成与发布流程](packages/config-compiler/README.md#从配置选择到完整配置)，理解一份配置如何产生。
2. 阅读 [Pipeline 的操作与结果](packages/rule-set-pipeline/README.md#操作分别产生什么结果)，理解规则如何新增、固定、恢复和删除。
3. 需要接入接口时，再查模块 README 中的字段、示例和契约链接。
4. 需要理解设计原因时查 [ADR](docs/adr/)；判断某项能力完成到什么程度时，查对应验收记录。

历史记录中的代号可从原设计查起。[配置组合机制设计（D06）](packages/config-compiler/docs/architecture/config-composition-design.md)记录采用 TypeScript Composer 的决定。[配置数据契约设计（M2）](docs/architecture/m2-contract-plan.md)记录 Recipe 和共享节点契约的设计过程。

Recipe 编译契约和首个规则生产流程分别已有 [Spec #1 完成记录](https://github.com/wangyingang/sing-box-config-manager/issues/1#issuecomment-6583710546)与 [Spec #14 完成记录](https://github.com/wangyingang/sing-box-config-manager/issues/14#issuecomment-6613968065)。这些记录说明当次交付和验收范围，不代表管理平台已经上线，也不能用来判断实际设备当前加载了哪个版本。

## 开发检查分别证明什么

需要 Node.js ≥24 和 **pnpm 10.33.2**。pnpm 版本固定在根 `package.json` 的 `packageManager` 字段，可由 Corepack 按该字段选择。常规测试不需要本机 sing-box。在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm check
```

本地完整验证使用 `node scripts/verify.mjs --out <新证据目录> --binary <1.14.4绝对路径>`。入口按根 `package.json` 核对 pnpm 版本，并让嵌套脚本使用同一启动器；版本不符时在执行检查前失败。可用 `--pnpm <启动器绝对路径>` 指定已安装的匹配版本。`--check-only` 只运行常规检查；`--release` 另运行固定官方 Release 验收，覆盖单列表基线、三个既有 V2Fly 域名集的回归，以及八个新增域名集的构建与原生加载，并核对代表性匹配。验收只读上游。

每次运行保留工具身份、Git 状态、命令、退出码、测试统计、日志及文件摘要。证据目录必须不存在，已有证据不覆盖；用于阶段收尾的证据应在清理 worktree 前归档。Spec #14 的最终验收证据见 [docs/verification/spec-14-final/](docs/verification/spec-14-final/)。历史测试数量只属于记录中的提交和日期，不能表述为当前提交已经重新执行通过。

读取已有验证证据或汇总父 Spec 的交付状态：

```sh
mkdir -p .verification
node scripts/inspect-evidence.mjs --evidence /path/to/verification --out .verification/evidence-report
node scripts/check-spec-delivery.mjs --spec 66 --out .verification/spec-report --evidence /path/to/verification
```

两条命令只读取输入，完整结果写入新目录中的 `report.json`，终端输出摘要；输出目录的父目录须已存在，且不能写入被核验的证据目录。`--evidence` 可重复，按运行分别保留源码身份、验证范围和通过／失败／跳过统计。证据读取器核验 `verify.mjs` 的 schemaVersion 1 格式、文件大小和 SHA-256，分别报告原运行结果和文件完整性；不解析任意历史 JSON，也不把旧提交的结果认定为当前源码已通过。

父 Spec 工具通过 `gh` 读取全部层级的子工单、正文和评论，复用单 PR 交付校验，汇总合并结果、CI、云端 Codex 审查提交及行内讨论。它处理分页并检查读取期间的对象变化；缺少 GitHub 关闭关联时，可用 `--link <子工单编号>:<PR编号>` 显式补充，参数可重复。仓库外运行时加 `--repo owner/name`。

父 Spec 报告中的 `passed` 仅表示机械核对没有发现异常；CI 未完成或被跳过、审查未覆盖 PR head、未解决讨论、缺少关联或本地证据等均产生 `attention`，读取失败产生 `failed`；后两种状态返回非零退出码。证据读取命令在任一输入损坏或原验证未通过时返回非零退出码。工具不判断验收语义，也不自动关联本地证据与 PR、不修改工单状态、不触发生产更新或清理；收尾仍须逐项对照验收标准。

| 命令 | 作用 |
| --- | --- |
| `pnpm test:tools` | 执行根目录工具脚本测试 |
| `pnpm typecheck` | 执行已实现模块的类型检查 |
| `pnpm test` | 执行常规测试，并用固定预期输出检查回归 |
| `pnpm build` | 生成模块构建产物和 TypeScript 声明 |
| `pnpm smoke:workspace` | 加载 Pipeline 构建产物并核对随包 Schema，再从 Web App 工作区验证 Compiler 包引用、类型和浏览器打包 |
| `pnpm check` | 顺序执行 test:tools、typecheck、test、build、smoke:workspace |
| `pnpm test:integration` | 原生 sing-box 集成测试，必须显式指定 binary |

原生集成测试要求 **1.14.4**，其 Schema 摘要必须与 Compiler 保存的构建信息一致。缺少 binary 时失败，不静默跳过。

```sh
SING_BOX_TEST_BINARY=/absolute/path/to/sing-box pnpm test:integration
```

[CI](.github/workflows/ci.yml) 将逐次提交的快速反馈与全量原生回归分开执行：

| 触发方式 | 工作区 `pnpm check` | 全量 `pnpm test:integration` |
| --- | --- | --- |
| PR、推送到 `main` | 执行；完整差异非空且仅含 `.md` 时跳过 | 不执行 |
| 手动触发，默认参数 | 执行 | 不执行 |
| 手动触发，`full_native=true` | 执行 | 执行 |
| 每日 UTC 19:37（北京时间次日 03:37） | 执行 | 执行 |

差异为空或变更判断失败时，工作区检查仍执行。每日回归使用默认分支最新提交，GitHub 调度可能延迟；合并前的手动运行不等于已经观察到真实 schedule。快速检查与全量回归使用独立的 concurrency 分组；同模式、同 ref 的新运行仍取消旧运行，快速检查不会取消正在进行的全量回归。

在 Actions 的 CI 页面选择分支并勾选 `full_native`，或在仓库目录执行：

```sh
gh workflow run ci.yml --ref <待验证分支> -f full_native=true
```

普通测试整理按相关行为做定向验证，并检查最新快速 CI；修改实际交付、恢复、cleanup 或原生验证行为时，应在最终待合并提交上补一次全量验证。全量回归移到手动／每日执行意味着部分回归可能较晚发现；**快速检查通过不代表原生回归或远端验收通过**，报告需注明执行范围及实际覆盖的 commit。本地完整验证入口及其证据要求保持不变。

原生 job 仍下载配置指定的官方 linux-amd64 发布包，核对归档 SHA-256 后执行 `pnpm test:integration`，测试继续核对 Schema 摘要。两个检查 job 使用锁文件安装依赖，日志作为含提交 SHA 的 artifact 保留 14 天（失败时也尝试上传）。是否强制阻止合并由 GitHub 分支保护另行配置；不得将普通 PR 不执行的 Native sing-box job 当作每次 PR 已通过的全量门禁。

CI 的 sing-box 版本读取自 [Schema 构建配置](packages/config-compiler/schemas/build.json) 的 `version`，Linux 发布包摘要读取自 `releaseAssets.linux-amd64.sha256`。下载地址和解压路径自动生成。升级时更新该配置，并同步核验 Schema、原生校验器和测试基线，无需修改 workflow。

测试在临时目录执行 Compiler 检查和 Pipeline 原生验证。自动更新、回滚及故障恢复测试会启动隔离的 sing-box 实例和本地服务，结束后清理；不修改生产规则入口、系统代理或旧配置仓库。

规则产物的原生策略验证编译和 JSON／SRS 实际加载。正式 v4 配置的 16 集从空 GitHub 隔离目标建立产物和交付记录，逐集核对稳定地址、JSON/SRS 的实际匹配，以及 Git 和 HTTPS 上的文件完整性。运行方式见 [Pipeline 自动化验证](packages/rule-set-pipeline/README.md#自动化验证)。

五份旧配置候选保持生成语义并通过原生 check；旧 Android 配置含不支持的进程规则，正式 compile 和发布会拒绝它。

当前测试和构建来自 Compiler 与 Pipeline；Web App 骨架没有占位构建或空测试。递归命令只执行模块实际声明的脚本。单独操作 Compiler：

```sh
pnpm --filter @sing-box-config-manager/config-compiler check
pnpm --dir packages/config-compiler build
```

## 调用入口

- `@sing-box-config-manager/rule-set-pipeline`：Node 应用服务 `getRulesStatus`、`syncRules`、`pinRuleVersion`、`resumeRuleUpdates`、`cleanupRuleHistory`，与根 CLI 共用业务规则；[结果及状态契约](packages/rule-set-pipeline/contracts/rules-operations.md)。

- `@sing-box-config-manager/config-compiler`：独立核心包，不依赖 Node、数据库、文件、网络或 binary。
- `compile(input)`：返回完整配置或结构化错误；有错误时不返回成功配置。
- `compileRecipe(input)`／`resolveRecipe(input)`：验证封闭 Recipe 契约并解析固定修订依赖。
- `prepareRecipePublication(input, check)` 校验启用与关闭 DNS 客户端子网（ECS）的两种配置，保存完整输入摘要和固定依赖记录。Node 入口提供 `publishRecipe`。[ECS 与订阅渲染](packages/config-compiler/README.md#ecs-与订阅渲染)
- `inspectRecipeComposition(input)`：新契约迁移审计，带错误候选不得交付。
- `inspectComposition(input)`：预览及迁移审计，可返回带错误的候选，不能将候选直接用于发布或下载。
- `preparePublication(input, check)`：校验启用／关闭 ECS 两种配置，并固定输入和输出摘要。`check` 是可信宿主提供的执行器；mock 只用于单元测试。
- `renderSubscription(publication, params)`：校验可信发布快照，只修改声明的 ECS 字段，不调用 binary。
- `@sing-box-config-manager/config-compiler/publisher`：Node 专用适配器，提供原生检查和本地原子发布；不从核心入口导入。

Compiler 同时提供已解析编译输入 `CompileInput` 和 Recipe 入口。接口用法见 [Compiler README](packages/config-compiler/README.md)，五份静态迁移映射及发布边界见[样本迁移记录](packages/config-compiler/README.md#五份样本迁移与-recipe-发布)。

`inspectTemplate` 和 `expandTemplate` 提供原生 JSONC 模板读取、规则预览和配置导出，共用 `TargetPlatform`。JSONC 入口解释调用方交入的 Schema，Recipe 入口使用从固定 Schema 预生成的校验代码。两种校验运行时均无需 `new Function`。[JSONC 入口用法](packages/config-compiler/README.md#预览并导出-jsonc-模板)

`pnpm build` 生成浏览器兼容的核心 bundle 和 Node 发布适配器。尚未实现 Web 页面、HTTP 订阅端点或线上部署。

## 设计与证据

- [#22 固定 Release 重建验收](packages/rule-set-pipeline/docs/verification/issue-22.md)
- [#21 客户端故障与缓存恢复验收](packages/rule-set-pipeline/docs/verification/issue-21.md)
- [#84 配置驱动操作验收](docs/verification/issue-84.md)
- [配置驱动规则操作 ADR](packages/rule-set-pipeline/docs/adr/0001-configuration-driven-rule-operations.md)
- [#20 旧单列表 v1 回滚验收（历史）](packages/rule-set-pipeline/docs/verification/issue-20.md)
- [#19 旧单列表 v1 激活与客户端自动更新验收（历史）](packages/rule-set-pipeline/docs/verification/issue-19.md)
- [#18 不可变候选发布与远程回读验收](packages/rule-set-pipeline/docs/verification/issue-18.md)
- [#16 JSON／SRS 原生构建验收](packages/rule-set-pipeline/docs/verification/issue-16.md)
- [1.14.4 merge 源码审计](packages/config-compiler/docs/architecture/sing-box-merge-analysis.md)
- [配置组合、ECS 与发布契约（D06）](packages/config-compiler/docs/architecture/config-composition-design.md)
- [2026-11-02 配置组合原始验收与当时待办（D06）](packages/config-compiler/docs/architecture/d06-validation.md)
- [monorepo 迁移记录](docs/architecture/monorepo-migration.md)
- [配置数据契约设计与实施计划（M2，历史背景及后续事项）](docs/architecture/m2-contract-plan.md)
- [领域术语索引](GLOSSARY-MAP.md)
- [初始交接文档](docs/history/2026-11-02-configuration-management-handoff.md)（历史参考，部分决策已被后续 ADR 和 spec 替代）
- [2026-11-06 Rule Set Pipeline 需求交接](docs/history/2026-11-06-ruleset-pipeline-scope-handoff.md)（历史归档，原文保留；不代表当前实现或执行授权）

各层 `node_modules/`、`dist/` 和生成的 validator 均被 Git 忽略。依赖锁文件只维护根目录 `pnpm-lock.yaml`。
