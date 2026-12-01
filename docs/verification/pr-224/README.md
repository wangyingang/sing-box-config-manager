# PR #224 规则集下载出口适用平台验收

远程规则集及唯一引用它的固定 Route 都限定为 Android。只传入 JSONC 时，`inspectTemplate()` 报告必选出口 `download-proxy`、引用 `/route/rule_set/0/http_client/detour` 的行列，以及适用平台 `['android']`。同一模板在 Windows 无需选择即可导出。在 Android，留空会在原字段定位缺失选择，选定有效代理节点后导出的 `detour` 使用该节点的 tag。两项验收通过，工单以 `COMPLETED` 关闭。 [工单 #216](https://github.com/wangyingang/sing-box-config-manager/issues/216) · [PR #224](https://github.com/wangyingang/sing-box-config-manager/pull/224)

| 对象 | 提交 |
| --- | --- |
| PR head、本地工作区检查与云端 Codex 审查 | `ee86f0004a24e82dd7a4ba93ad87b9e7ab6009e9` |
| PR CI 检出的合并测试提交 | `b21a5d6998813f111326fef6e6d1bc53cfe1b676` |
| 合入 `main` 的提交与合并后 CI | `32913a197cd4ab84604549b13632a8e827db902e` |

PR head 与 PR CI 的 Git 树一致。合并时的 `main` 已包含另外两项 DNS 推演修复。实际合并提交保留了本 PR 的补丁，提交树和补丁对照见包内 `records/commit-trees.txt` 与 `records/merge-range-diff.txt`。

- 在禁止网络且只允许执行 Node.js 和 esbuild 的环境中，新用例在修复前复现 `platforms: null`。PR head 和实际合并提交各有 13 项公开接口测试通过，无失败或跳过。
- PR head 的本地工作区检查共 607 项通过，无失败或跳过。两项 Pipeline 构建用例使用 sing-box 1.14.4 规则集命令。包内保留首次运行记录，当时工作区检查成功退出，证据工具因这两项跳过而判为不完整。
- 本地审查提出的命名建议和 README 缺口均已处理。云端 Codex 审查覆盖 `ee86f00`，无发现或行内讨论。 [云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/224#issuecomment-7316628663)
- PR CI 和合并后 CI 的 Detect changes 与 Workspace checks 均通过。PR CI 共 605 项通过，合并后 CI 共 617 项通过。两次均有两项依赖本机 sing-box 的 Pipeline 用例跳过，完整 Native sing-box 套件按工作流条件跳过。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46684127808) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46702243701)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 36 份文件，包括离线测试、本地检查、CI 日志、云端审查、工单验收清单及合并前后校验。

```sh
echo '45857a9adbd00c259d326888b974e31ef2d8e21860f10ebf1e0402fd87b75d41  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
