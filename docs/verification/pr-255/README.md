# PR #255 DNSSEC 覆盖验收

[PR #255](https://github.com/wangyingang/sing-box-config-manager/pull/255) 已合入 `main`，[工单 #254](https://github.com/wangyingang/sing-box-config-manager/issues/254) 已以 `completed` 关闭。合并提交 `85072dfef45982c4bab2426db1b9650d6ba737b2` 与 PR head `ca254ba34b986f26b54456fcd89722dc77c30c96` 的源码树一致。

主例中，请求 DNSSEC 信息的 A 查询在规则 0 停为 `unsupported`，未请求的 A 查询由规则 1 拒绝。业务 `voice` 的覆盖为 `partial [1]`，关联服务器为 `chosen`。仅增加 `query_type: "A"`、移除 `speculative`、移除 `query_dnssec` 时，覆盖结果依次为 `partial [1]`、`full [1]`、空。四组均可直接导出，推演前后 JSON 和完整版本 `1.14.4` 一致。

- 在合并提交重建 Compiler 并通过类型检查。公开包 22 项测试在禁网且禁止执行原生程序的环境中通过，包括 #254 和 #252 的八组输入。[公开包测试](../../../packages/config-compiler/test/package/dns-unsupported-coverage.test.mjs)
- 复核 #186 的四项基本验收和七个场景。模板测试 236 项通过，另补跑设备订阅场景的两组公开包探针。1.15 版本线使用调用方提供的测试 Schema。逐项证据见包内 `main/spec-186-acceptance.md`。[Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186)
- PR 本地 `pnpm check` 退出码为 0，共 735 项通过、0 项失败、2 项因缺少原生 binary 跳过。统一验证入口要求零跳过，因此原汇总为 `failed`，证据完整性检查通过。
- PR 与合并提交的 Detect changes、Workspace checks 均通过。Native sing-box 按工作流跳过。云端 Codex 审查覆盖 PR head，无发现项。工单关闭关联核验通过。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46822237069) · [合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46824026980) · [云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/255#issuecomment-7336668372)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 25 份文件，包括修复前后的离线测试、合并后回归与 #186 复核、类型检查、CI 和工单记录。

```sh
printf '%s\n' 'c51faefcc83ad88b2b447e10a0b652d94d6f63479c0f769df4003d47cea671e6  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
