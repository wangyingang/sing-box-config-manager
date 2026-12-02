# 开发验证指南

从仓库根目录运行以下命令。需要 Node.js 24 或更高版本，以及根 [package.json](../../package.json) 指定的 pnpm 10.33.2。先执行 `pnpm install --frozen-lockfile`。

## 选择检查

| 命令 | 验证内容 |
| --- | --- |
| `pnpm test:tools` | 仓库工具脚本 |
| `pnpm typecheck`、`pnpm test` | 各工作区声明的类型检查和源码测试。Web App 当前只有包依赖 |
| `pnpm build` | 生成 Compiler 与 Pipeline 的包及类型声明 |
| `pnpm --filter @sing-box-config-manager/config-compiler test:public` | 构建后，通过包名离线验证模板读取、预览、DNS/Route 有限推演和导出 |
| `pnpm smoke:workspace` | 构建后检查 Pipeline 随包 Schema、Compiler 公开包测试，以及 Web App 工作区消费 Compiler 的类型和浏览器打包 |
| `pnpm check` | 依次执行 `test:tools`、`typecheck`、`test`、`build` 和 `smoke:workspace` |

日常运行 `pnpm check` 可以不安装 sing-box。部分 Pipeline 用例只在设置 `SING_BOX_TEST_BINARY` 时执行，请查看测试汇总里的跳过数。Compiler 的 JSONC 接口和公开包验收可以独立离线使用。[Compiler 使用说明](../../packages/config-compiler/README.md)

## 完整本地验收

在 macOS 或 Linux 上，用 `scripts/verify.mjs` 收集一次验证的完整证据。已有的证据目录会被拒绝，换一个新的目录名即可。将示例路径改为本机 sing-box 1.14.4 可执行文件的绝对路径：

```sh
mkdir -p .verification
node scripts/verify.mjs --out .verification/full-run --binary /absolute/path/to/sing-box
```

入口核对 pnpm 及 sing-box 版本，先执行常规检查，再执行原生集成测试。它会记录源码提交、工作区是否干净、工具身份、退出码、测试统计和日志摘要。测试在临时目录中运行，有些用例会启动隔离的 sing-box 实例和本地服务。交付时从 `summary.json` 引用本次源码身份、验证范围与统计。

- 增加 `--release` 还会用固定上游 Release 检验规则下载、构建和原生加载，需要网络。
- `--check-only` 仅收集常规检查。证据工具要求每组测试零跳过；要覆盖依赖原生程序的 Pipeline 用例，在环境中设置 `SING_BOX_TEST_BINARY=/absolute/path/to/sing-box`。
- `--pnpm /absolute/path/to/pnpm` 可指定与项目版本一致的启动器。单独运行原生测试可以使用 `SING_BOX_TEST_BINARY=/absolute/path/to/sing-box pnpm test:integration`。

针对实际规则生产、回读订阅或故障恢复选择验收方式，见 [Pipeline 验证指南](../../packages/rule-set-pipeline/docs/validation.md)。

## 已有证据和交付记录

```sh
mkdir -p .verification
node scripts/inspect-evidence.mjs --evidence /path/to/verification --out .verification/evidence-report
node scripts/check-spec-delivery.mjs --spec 186 --out .verification/spec-report --evidence /path/to/verification
```

`inspect-evidence.mjs` 检查 `verify.mjs` 生成的摘要、文件大小和 SHA-256，分别报告原运行结果与文件完整性。重复使用 `--evidence` 可逐次核验多个目录。`--out` 必须是父目录已经存在的新路径，且位于被核验的证据目录之外。

`check-spec-delivery.mjs` 使用已登录的 `gh` 读取 GitHub 工单、PR、CI 和审查结果。缺少关闭关联时，可用 `--link <子工单编号>:<PR编号>` 补充。仓库外运行时用 `--repo owner/name` 指定目标。报告的 `attention` 提示需判断的跳过、关联或证据缺口；`failed` 表示读取或核验失败，两者均以非零状态退出。行为是否达到验收标准仍需结合对应输入、输出和原始工单判断。[历史验收归档](../verification/)

## GitHub Actions

| 触发方式 | 工作区检查 | 原生集成测试 |
| --- | --- | --- |
| PR 或推送到 main | 完整差异非空且全是 Markdown 时跳过，其余执行 | 跳过 |
| 手动运行 CI | 执行 | 勾选 `full_native` 时执行 |
| 每日 UTC 19:37（北京时间次日 03:37） | 执行 | 执行 |

手动原生回归可在 Actions 的 CI 页面选择分支和 `full_native`，或执行 `gh workflow run ci.yml --ref <分支> -f full_native=true`。CI 原生作业从 [Schema 构建信息](../../packages/config-compiler/schemas/build.json) 读取 1.14.4 测试基线与 Linux 发布包摘要，下载后校验。工作区与原生测试日志作为 artifact 保存 14 天。规则维护的触发条件和写入开关见 [Pipeline 自动化指南](../../packages/rule-set-pipeline/docs/automation.md)。[CI 工作流](../../.github/workflows/ci.yml)
