# PR #251 错误 Route 规则之后的覆盖推演验收

[工单 #242](https://github.com/wangyingang/sing-box-config-manager/issues/242) 的四项验收全部完成，已以 completed 关闭。[PR #251](https://github.com/wangyingang/sing-box-config-manager/pull/251) 已合入 main。

错误规则命中时返回原位置的 `invalid-rule`。对可跳过该规则的其他端口，后续规则报告业务 `voice` 的部分覆盖，来源恰为 `[1]`，出口为 `egress`。移除第 0 条域名条件后保持该结果；只修正动作后恢复 `[0,1]` 完全覆盖并可直接导出。显式 `logical/and` 引用错误集合时保留集合声明诊断，仍能证明端口未命中分支的部分覆盖。

| 验证对象 | 提交 |
| --- | --- |
| 最终 PR head、本地验收与云端审查 | `290a7bb4cba1a64310be64e6552b67af4146e5d2` |
| 首轮实现验证，性能修复前 | `3c5d80d2ae7dc6fbac9bf426e2a756b2603fa740` |
| 实际合入 main | `024db6a59c3e2f62d6a5987f7727bbc9adf90325` |

最终 PR head 与合并提交的整树不同，因为 main 同时纳入其他任务。三个变更文件的内容相同，逐文件 SHA-256 与树身份见 `records/git-identities.json`。后续仅补充本归档，不更改实现。

- [公开包入口回归](../../../packages/config-compiler/test/offline/template-route-invalid-coverage.test.mjs)使用完整 1.14.4 Schema 和内存输入，7/7 通过；覆盖四项验收、多条错误规则的约束一致性、回溯和 24 条错误 AND 规则的性能回归。macOS sandbox 禁网并禁止执行除 Node.js 外的程序；网络和原生程序探针均被 `EPERM` 拒绝。策略、命令与日志见 `final-verification/offline.json`、`sandbox-probe.log`、`offline-regression.log`。
- 最新源码的 `verify.mjs --check-only` 中 `pnpm check` 退出 0，类型检查、构建、workspace smoke 均成功；常规测试共 702 通过、0 失败、2 跳过（工具 167，Compiler 324，Pipeline 204，公开入口 7）。两个 Pipeline 测试需要未提供的 `SING_BOX_TEST_BINARY`，严格汇总为 failed。未运行原生集成或 Release 验收。首轮统计为 701 通过、2 跳过，仅属于首轮提交。
- [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46756758347) 的 Workspace checks 和 Detect changes 通过，Native sing-box 按 PR 工作流跳过。合并后运行 [46757730142](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46757730142) 被同一 main 的后续推送取消，不能视作通过；归档提交的最终 CI 状态记录于 PR 和工单收尾评论。
- 本地 Standards 的一项 P2 指数回溯 finding 已修复并复核通过；Spec 无 findings。[首轮云端 Codex review](https://github.com/wangyingang/sing-box-config-manager/pull/251#issuecomment-7327357321)覆盖最终 PR head，无 findings、行内 comments 或 review threads；审查后无实现修改。

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 55 份文件，包含两轮原始证据、完整性报告、PR CI 日志、云端审查、已勾选的验收正文及合并前后核验。

原目录在运行结束后追加过交付材料，旧 `files.json` 未覆盖这些新增文件，`pr-body.md` 也在运行后更新。原文件与原核验失败报告均完整保留；不可变运行文件的大小及摘要均与原运行记录一致。`normalized-checks/` 只复制运行文件并重建范围明确的清单，其完整性核验通过，验证结果仍为 failed（2 项跳过）。这不是重新运行或修改结果。详细说明见 `records/integrity-notes.md`。

```sh
echo '9b9750968dc00f7b600e24e3185667848e4b1284024862bb2f3379edb14c5ad5  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
