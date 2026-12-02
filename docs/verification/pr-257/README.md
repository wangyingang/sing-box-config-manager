# PR #257 DNS 后缀覆盖验收

[PR #257](https://github.com/wangyingang/sing-box-config-manager/pull/257) 已合入 `main`，[工单 #256](https://github.com/wangyingang/sing-box-config-manager/issues/256) 已以 `completed` 关闭。合并提交 `12db8f8d58aaa4bcce4f8790e3ea67d8d0421611` 与 PR head `b67b96a7a4a1681a5e96f50e8c857d8188caa9ae` 的源码树一致。

主例中，`a.example.com` 的 A 查询在规则 0 停为 `unsupported`，`b.example.com` 在规则 1 被拒绝。业务 `voice` 的覆盖为 `partial [1]`，关联服务器为 `chosen`。三个对照依次为 `full [1]`、`full [1]` 和空。四组均可直接导出，推演前后 JSON 和完整版本 `1.14.4` 一致。

- 在合并提交重新构建公开包并通过类型检查。禁网并禁止执行原生程序时通过 32 项公开包测试，包含 #252、#254、#256 的十二组输入。 [公开包测试](../../../packages/config-compiler/test/package/dns-unsupported-coverage.test.mjs)
- 复核 #186 的四项基本验收与七个场景。236 项模板测试和两组设备订阅探针通过。1.15 版本线使用调用方提供的测试 Schema，逐项证据见包内 `main/spec-186-acceptance.md`。#186 保持 open。 [Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186)
- PR head 的 `pnpm check` 退出码为 0，745 项通过、0 项失败、2 项因缺少原生 sing-box 跳过。统一验证入口将汇总标为 `failed`，证据完整性通过。
- PR 与合并提交的 Detect changes 和 Workspace checks 均通过，Native sing-box 按工作流跳过。首轮云端审查的一项 P2 已修复并关闭讨论，复审覆盖 PR head，无发现项。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46834029075) · [合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46834918368) · [首轮 P2](https://github.com/wangyingang/sing-box-config-manager/pull/257#discussion_r4766161574) · [云端复审](https://github.com/wangyingang/sing-box-config-manager/pull/257#issuecomment-7338437328)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 51 份文件。

```sh
printf '%s\n' 'cb20b658cb6f524ede09387f67d06ab0c86e05f48e18f752e38f129ef6fcee1b  evidence.tar.gz' | shasum -a 256 -c
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
