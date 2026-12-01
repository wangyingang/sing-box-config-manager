# PR #249 DNS 未知分支与覆盖来源验证

[PR #249](https://github.com/wangyingang/sing-box-config-manager/pull/249) 实现 [#243](https://github.com/wangyingang/sing-box-config-manager/issues/243)：遇到不支持的 DNS 查询选项或动作时，命中后的去向保留未知，coverage 仅列出仍可证明的前序覆盖来源。

本次验证和首轮云端审查覆盖干净提交 `626a017aabfb13afc6c7e9eb7b1fc1a9c8515fae`。归档保留合并前快照；最终合并、工单和清理结果以 PR 与工单收尾记录为准。

- 使用完整 1.14.4 Schema、`macos-standalone` 与内存输入，经构建后公开包入口验证。原例报告 `unsupported` / `speculative`，部分覆盖仅列 `[2]` 并关联 `chosen`；移除 `speculative` 后完全覆盖 `[1,2]`；删除首条规则后完全覆盖 `[0,1]`。三种输入均先直接导出，再在同一展开结果核对分支与 coverage，分析后导出不变。
- 本机公开包回归在 macOS sandbox 禁网、Node permission 禁止启动原生子进程的环境中通过 5/5，另覆盖 `race` 和 `route-options`。CI Node 24 的 Node permission 只用于禁止原生子进程，不据此声称 CI 禁网。
- Compiler 类型检查和 DNS 定向测试 63/63 通过。统一入口 `node scripts/verify.mjs --check-only` 执行的 `pnpm check` 返回 0：工具测试 167/167、Compiler 324/324、Pipeline 204 通过 / 2 跳过、公开包回归 5/5，合计 700 通过 / 2 跳过。类型检查、构建和 workspace smoke 均完成。
- 两项既有 Pipeline configured-build 测试依赖 `SING_BOX_TEST_BINARY`，本次未提供该变量，因此跳过。统一入口按零跳过要求返回 1，原始 `summary.json` 保持 `failed`。这份记录不代表完整本地验收或原生集成验收通过；未运行远端 Release 验收或真实 DNS 查询。
- [CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46756482615) 的 Detect changes 和 Workspace checks 通过，Native sing-box 按 PR 工作流跳过。本地 Standards、Spec 审查均为 0 项发现；[首轮云端 Codex review](https://github.com/wangyingang/sing-box-config-manager/pull/249#issuecomment-7327321500) 完成且无 findings，审查后无代码修改。

[证据归档](evidence.tar.gz) 保留原始日志、完整验证摘要、文件摘要、本地审查记录、云端审查快照、CI 状态、工单验收记录及合并前关联校验，共 19 份文件。外层归档 SHA-256：

```text
ddd80551a809f7a72bf4d75c29084c129d7f3f548eb4b9d64c4f9d20bd43f36e
```

包内 `SHA256SUMS` 覆盖其余 18 份文件，`manifest.json` 记录原始证据文件的大小和摘要。解压后可执行 `shasum -a 256 -c SHA256SUMS` 核对完整性；完整性通过不改变原始验证结果。

## 合入 main 后的复验

最终 PR head 为 `28e62979f95467e7b6da8ea9f9b32b4061bcb9c1`，合入 `024db6a`，保留 workspace smoke 的 DNS、Route 两组公开包回归。DNS 实现与回归测试相对于各自基线的 stable patch-id 均为 `7627cc69979303c1c5bfd2e44040fe916a840050`，冲突处理没有改变这两份补丁。

新 head 的 Compiler 类型检查、DNS 定向 67/67、禁网公开包 5/5、workspace smoke（DNS 5/5、Route 7/7）均通过。[新 head CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46757909818) 的 Detect changes 与 Workspace checks 通过，Native sing-box 按工作流跳过。第二轮云端审查覆盖该 head，无 findings；review submissions、行内 comments 与 review threads 均为空，此后无代码修改。没有对新 head 重跑完整本地常规检查，前述 700 通过 / 2 跳过只属于 `626a017`。

[复验证据](merge-revalidation.tar.gz) 含 12 份文件，保留命令、输出、源码身份、补丁对照、第二轮审查及 CI 快照、重新执行的合并前校验和两次未成功收尾的审计记录。包内含独立的 `manifest.json` 和 `SHA256SUMS`。外层归档 SHA-256：

```text
837034a7e6cc160515055aafc631f6c48092786a0c4cd587fbe8f50207920ff4
```
