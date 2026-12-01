# #245 iOS 原生等价字段的平台诊断

[PR #248](https://github.com/wangyingang/sing-box-config-manager/pull/248) 已 squash 合入 `main`，合并提交为 `e0a6f171f458dc64564e489abb1475c0fd201a08`。工单 [#245](https://github.com/wangyingang/sing-box-config-manager/issues/245) 的三项验收全部完成，以 `COMPLETED` 关闭；合并前后关闭关联校验通过，关联集合仅有 #245。父工单 #186 不在本次关闭范围。

平台检查复用 `nativeOptionName()`。iOS 模板的 `dns.RULES` 第 0 条使用 `process_name`、`PROCESS_NAME` 或 `proceſſ_name`（两个 U+017F）时，均返回 `TEMPLATE_RULE_PLATFORM_UNSUPPORTED` 错误，保留原字段拼写及源码行列。草稿仍可预览和定位，直接导出失败。Schema 接受且平台适用性未知的 `future_process_name` 仍只产生警告，保留原字段和值并允许导出。

## 验证与审查

- 源码和云端审查覆盖的 PR head：`551f085ad9685fcde6760a315114094b05679029`。新增测试通过公开接口检查三种拼写及未知字段对照，测试定义见 [template-platform-spellings.test.ts](../../../packages/config-compiler/test/template-platform-spellings.test.ts)。
- 构建后从包名 `@sing-box-config-manager/config-compiler` 导入，四项回归全部通过。使用分别接受相应字段拼写的内存 Schema 和版本 1.14.4，禁止网络、子进程和原生扩展，无需执行 sing-box。
- 本地 `pnpm check` 退出 0，工具测试 167/167、Compiler 328/328、Pipeline 204/206；共 699 项通过、0 项失败、2 项因缺少 `SING_BOX_TEST_BINARY` 跳过。类型检查、构建和 workspace smoke 通过。统一验证入口的范围为 `check-only`，因要求零跳过而退出 1、摘要状态为 `failed`。证据完整性核验通过；保留原始失败状态，不视为全量验收通过。
- 本地 Standards 和 Spec 审查均无 findings。[云端 Codex review](https://github.com/wangyingang/sing-box-config-manager/pull/248#issuecomment-7327292645) 覆盖 PR head，无 findings、行内评论或 review threads，审查后未追加源码修改。
- [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46756277495) 的 Detect changes 和 Workspace checks 通过，Native sing-box 按工作流条件跳过。[合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46757291493) 的 Detect changes 通过、Native sing-box 跳过，Workspace checks 被后续 `main` 推送取消；不将其表述为合并提交检查通过。原始状态保存在证据包 `records/merge-ci.json`。
- 未运行原生集成测试、设备验证或部署。未为合并收尾重复运行本地测试。

## 证据归档

[证据包](evidence.tar.gz) 保存任务 worktree 中全部 11 份验收材料、原始 CI 和审查记录、已完成的工单正文、合并工具报告、合并前后关联校验及证据完整性报告。包内 `SHA256SUMS` 覆盖归档文件。

```sh
tar -xzf evidence.tar.gz -C /path/to/new-directory
cd /path/to/new-directory
shasum -a 256 -c SHA256SUMS
```

重放公开包回归时，先安装依赖并构建 Compiler，再从仓库根目录执行以下命令。Node.js 需支持网络权限控制；原运行版本为 26.13.0。测试文件已包含网络、子进程和原生扩展权限关闭的断言。

```sh
mkdir -p apps/web/.workspace-smoke-issue-245
cp /path/to/extracted/task-verification/issue-245-public.test.mjs apps/web/.workspace-smoke-issue-245/regression.test.mjs
node --permission --allow-fs-read="$PWD" --test --test-isolation=none apps/web/.workspace-smoke-issue-245/regression.test.mjs
```

删除任务工作区前，从刚获取的 `origin/main` 读取并核验此归档，逐字节比对任务验收材料。任务分支、worktree 和本次临时证据目录的清理结果记录在 PR 与工单收尾评论中。
