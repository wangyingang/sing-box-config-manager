# PR #223 新增 DNS 服务器的 endpoint 验收

`expandTemplate()` 校验未被业务引用的新增 DNS 服务器。引用缺失、同名资源属于出站或 endpoint 协议不匹配时，草稿仍可预览，诊断定位到 `dns.servers[i].endpoint`，`exportConfig()` 失败。引用修正后可以导出，无业务引用的 DNS 服务器仍保留在 `dns.servers` 中。两项验收已通过，#217 以 `COMPLETED` 关闭。 [工单 #217](https://github.com/wangyingang/sing-box-config-manager/issues/217) · [PR #223](https://github.com/wangyingang/sing-box-config-manager/pull/223)

| 对象 | 提交 |
| --- | --- |
| PR head、本地常规检查与云端 Codex 审查 | `5433c3b42f3c3f7f7ddfe400a0a696a462a2b14e` |
| PR CI 检出的合并测试提交 | `9603dc0608b67d1c0fe522c9c692713a1e1299b3` |
| 合入 `main` 的提交与合并后 CI | `28670b1e9876eec5726962c817beebe566139e30` |

PR CI 检出的 Git 树与 PR head 一致。实际合并基于更新后的 `main`，保留了原实现和回归测试的补丁。Git 树与补丁对照见包内 `records/commit-trees.txt` 和 `records/merge-range-diff.txt`。

- 在禁止网络且只允许执行 Node.js 和 esbuild 的环境中，修复前的回归用例复现了缺少 `REFERENCE_MISSING` 诊断。PR head 和实际合并提交各通过 19 项 DNS 测试，无失败或跳过。
- PR head 的 `verify.mjs --check-only` 共通过 612 项，无失败或跳过。两项常规 Pipeline 用例使用本机 sing-box 1.14.4 执行规则集命令。包内保留首次运行记录，当时工作区检查退出码为零，有两项 Pipeline 用例跳过。
- PR 和合并提交的 Detect changes 与 Workspace checks 均通过。PR CI 共 610 项通过，合并后 CI 共 623 项通过，各有两项需本机 sing-box 的 Pipeline 用例跳过。完整 Native sing-box 套件按工作流条件跳过。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46683927588) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46704443935)
- 本地规范审查无违规，保留各类引用独立的类型判断。工单验收审查无发现。云端 Codex 审查覆盖 `5433c3b`，无发现、行内评论或待解决讨论。 [云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/223#issuecomment-7316599276)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 33 份文件，包括离线测试、本地工作区检查、CI 日志、审查快照和工单验收记录。

```sh
printf '%s\n' '760f9cc2d73107d6fe87b079eadae7a100000bd0dcd6ee5ae81dfcc1db98efb2  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
