# PR #253 带查询类型的 DNS 覆盖验收

[PR #253](https://github.com/wangyingang/sing-box-config-manager/pull/253) 已合入 `main`，[工单 #252](https://github.com/wangyingang/sing-box-config-manager/issues/252) 已以 `completed` 关闭。

`a.example` 的 A 查询在第 0 条停为 `unsupported`，选项为 `speculative`。AAAA 由第 1 条拒绝，业务 `voice` 的覆盖为 `partial`，来源 `[1]`，A 查询能否选中 `chosen` 仍属未知。仅去掉 `speculative`、去掉 `query_type`、将第 0 条域名改为 `b.example` 时，覆盖分别为 `full [1]`、空、`full [1]`。四组均可直接导出，推演前后 JSON 和完整版本 `1.14.4` 一致。

- PR head `a9ad6fd3d9059287eaf936027d34463b21c21b26` 和合并提交 `253541ebd58621d5555c868188a8b8c5cc4f46d0` 的源码树相同。两个提交构建后的公开包均在禁网且禁止执行原生程序的环境中通过 18 项测试。合并后重新运行了 Compiler 类型检查与构建。[公开包测试](../../../packages/config-compiler/test/package/dns-unsupported-coverage.test.mjs)
- PR head 的本地 `pnpm check` 退出 0，731 项通过、0 项失败、2 项因缺少 `SING_BOX_TEST_BINARY` 跳过。统一验证入口要求零跳过，原始汇总为 `failed`，证据完整性核验通过。
- PR 和实际合并提交的 Detect changes、Workspace checks 均通过。Native sing-box 按工作流跳过。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46814403327) · [合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46816504886)
- 本地双轴审查发现的问题均已修复并复核。云端 Codex 审查覆盖 PR head，无发现项。合并前后的工单关联检查均通过。[云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/253#issuecomment-7335554074)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 38 份文件，包括修复前后的离线日志、隔离策略与探针、本地统一验证、CI 日志、审查数据、源码身份和工单验收记录。

```sh
printf '%s\n' 'd1bc9635f0a63e3e698ae355cac9834004b2a6fdd29e542c0ec20831d01685b9  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
