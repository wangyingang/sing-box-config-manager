# PR #220 下载客户端 ECS 验收

模板与 `userHttpClients` 中手写的 `domain_resolver.client_subnet` 都会阻止导出，诊断指向具体客户端和字段。删除固定字段后可导出。启用 ECS 并传入可信 `/24` 时，只有 `@with-ecs` 标记的二次 DNS 查询获得该网段。 [Issue #213](https://github.com/wangyingang/sing-box-config-manager/issues/213) · [PR #220](https://github.com/wangyingang/sing-box-config-manager/pull/220)

| 对象 | 提交 |
| --- | --- |
| PR head、本地常规检查与云端 Codex 审查 | `07ff99d92262590270177565d707f94652ca023a` |
| PR CI 检出的合并测试提交 | `434151a6e5ec3b1a007bee72a67359d1a223564e` |
| 合入 `main` 的提交 | `8f16a8cdd5118a72a30dd9273c8dcea6a89f9c4c` |

PR head 与 PR CI 的 Git 树一致。PR #221 先进入 `main`，因此实际合并提交还包含其修改。PR #220 修改的三个文件在两份源码中一致。两份源码分别在禁止网络且只能执行 Node.js 和 esbuild 的环境中通过 34 项公开接口测试。#213 的三项验收全部通过，工单以 `COMPLETED` 关闭。

- PR head 的本地常规检查 604 项通过，无失败或跳过。两项常规 Pipeline 用例使用已安装的 sing-box 1.14.4 执行规则编译和匹配。归档也保留未指定二进制的首次运行。该次 `pnpm check` 成功退出，两项 Pipeline 用例跳过，因此证据工具将该次运行标为失败。
- PR 和实际合并提交的 Detect changes 与 Workspace checks 均通过。PR CI 有 602 项通过，合并后 CI 有 604 项通过。两次均无失败，各跳过两项需要本机二进制的 Pipeline 用例。完整 Native sing-box 套件按工作流条件跳过。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46679462724) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46681291205)
- 本地规范审查没有违规，一处非阻塞建议是复用字段匹配逻辑，本次保留显式的 HTTP 客户端字段范围。工单验收审查无发现。云端 Codex 审查无发现、行内评论或待解决讨论。 [云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/220#issuecomment-7315974624)

[下载验收证据](evidence.tar.gz)。归档包含离线日志、验证运行摘要、CI 日志、审查快照及工单验收清单。全套证据的文件清单见包内 `SHA256SUMS`。

```sh
printf '%s\n' 'c7608724c9d39fe93c2efbb37f4cbda863f729bc8b58e344e48e2fa800ce6762  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
