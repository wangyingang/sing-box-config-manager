# PR #261 公开包验收归档

Config Compiler 的公开接口验收已接入 `pnpm check`。在仓库根目录构建 Compiler 后，也可用 `pnpm --filter @sing-box-config-manager/config-compiler test:public` 单独重跑。PR 最终提交 `cbe64c0` 与合并提交 `2c43ec8` 的 Git 文件树一致。本次合并没有待关闭工单。[PR #261](https://github.com/wangyingang/sing-box-config-manager/pull/261) · [已完成的 Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186)

| 检查 | 结果 | 归档内的记录 |
| --- | --- | --- |
| 公开接口 | 禁止联网后运行，305/305 通过。按测试名称核对，其中包含 #260 验收的全部 25 项 | `public-package/offline-final.log`、`public-package/archive-cases.txt` |
| DNS 覆盖来源 | 多层子域和直接子域各测试 256 份配置、4,096 个请求。每组各有 45 份配置报告完全覆盖，所有对应的匹配请求均到达列出的前序规则。两组均校验推演前后导出的 JSON 和完整版本号 | `public-package/offline-final.log` |
| 旧版反例 | 在 `b480f7b` 构建公开包后重放直接子域用例，测试按预期失败。对 `us.voice.example.com` 的 A 查询在第 0 条停为未知，覆盖汇总却把第 1 条列为完全覆盖来源 | `public-package/b480f7b-regression.log` |
| 最终提交的本地常规检查 | 工具 167/167、Compiler 源码 335/335、Pipeline 206/206、Compiler 公开包 305/305，零跳过。首轮 `25ef206` 因缺少原生程序而跳过两项 Pipeline 用例。最终一轮为 Pipeline 提供了 1.14.4 | `worktree/compiler-retro-cbe64c0/`、`worktree/compiler-retro-25ef206/` |

组合检查使用轻量 Schema。已有的 DNS 回归继续用完整的 1.14.4 Schema 校验导出。PR 和合并提交的 Detect changes、Workspace checks 均通过，Native sing-box 作业按工作流跳过。云端 Codex 审查覆盖 `cbe64c0`，无发现。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46864572240) · [合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46905700055) · [审查记录](https://github.com/wangyingang/sing-box-config-manager/pull/261#issuecomment-7342966355)

[下载验收证据](evidence.tar.gz)。在本目录运行以下命令，可校验压缩包及清单中的 23 份文件。

```sh
printf '%s\n' '04185f3ed7a440b7c54292392274b0f7ecd5d92a0cafb4491dd071c3a44bd3ef  evidence.tar.gz' | shasum -a 256 -c
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
