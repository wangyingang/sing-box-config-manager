# PR #199 JSONC 模板读取验收

[PR #199](https://github.com/wangyingang/sing-box-config-manager/pull/199) 新增 `inspectTemplate(source)`。仅提供 JSONC 原文，就能读取版本线、平台、代理组成员追加权限、开放集合、DNS 与 Route 插入位置，以及各待填出口的引用和适用平台。错位或重复标记会返回源位置，同一对象内的重复字段会指出两处行号。

| 验收对象 | Git 提交 |
| --- | --- |
| 通过离线验收、CI 和云端审查的 PR head | `bb683bf2d4811742cb20d3fc4dd8d18db9ecdeff` |
| 合入 main 的提交 | `e2a6ce0136c3aeafab5d281b6927bd89097773fa` |

合并提交的源码树与验收提交一致。[#187](https://github.com/wangyingang/sing-box-config-manager/issues/187) 的四项验收均已核对，工单以 `COMPLETED` 关闭。五个公开平台值和未知值诊断由 #188 验收。[工单交付记录](https://github.com/wangyingang/sing-box-config-manager/issues/187#issuecomment-7305270525)

14 项公开接口测试在禁网且 PATH 中无 sing-box 的环境全部通过。本地 `pnpm check` 退出码为 0，484 项通过，2 项依赖 sing-box 的既有 Pipeline 用例跳过。原始 `verify.mjs --check-only` 摘要因此记录为未完整通过。GitHub 的 Detect changes 和 Workspace checks 通过，Native sing-box 作业按工作流条件跳过。云端 Codex 审查覆盖上述 PR head，无 findings 或行内讨论。[CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46604385276) · [审查摘要](https://github.com/wangyingang/sing-box-config-manager/pull/199#issuecomment-7304950664)

[下载验收证据](evidence.tar.gz)。归档保留原始离线测试日志、常规检查及其清单、前一轮本地检查、合并前后校验、CI 与审查快照和交付记录。归档中的 `SHA256SUMS` 覆盖 28 份源文件。

```sh
echo 'ef6c8d6e92aba7eea1f3c3d344e82cdc5cd66a95bfdc8e6f5a4dd2e727a186fc  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
