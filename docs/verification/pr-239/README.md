# PR #239 DNS 业务复合条件的覆盖来源

业务 `work` 对内联规则集 `work-sites` 或精确域名 `extra.example` 选择 DNS 服务器 `chosen`，其他请求默认使用 `normal`。在 `macos-standalone` 上向 `expandTemplate()` 传入内存中的完整 sing-box 1.14.4 Schema。四份输入均先直接导出成功，再从同一份展开结果读取覆盖报告和分支。[工单 #234](https://github.com/wangyingang/sing-box-config-manager/issues/234) · [PR #239](https://github.com/wangyingang/sing-box-config-manager/pull/239)

| 前序拒绝规则 | 业务的覆盖报告 | 该业务能否选中 `chosen` |
| --- | --- | --- |
| 无 | 无报告 | 可以 |
| 第 0 条拒绝 `extra.example` | 部分覆盖，来源 `[0]` | 命中 `work-sites` 时可以 |
| 第 0 条拒绝 `extra.example`，第 1 条拒绝 `work-sites` | 完全覆盖，来源 `[0, 1]` | 不能 |
| 第 0 条无条件拒绝 | 完全覆盖，来源 `[0]` | 不能 |

## 源码与验证

| 对象 | 提交 |
| --- | --- |
| PR 最终提交及云端 Codex 审查 | `cdb9006f6c5b7de6b583e7cb608768d39f993b2d` |
| PR 的 Workspace checks 检出 | `23a2015006028113c5b48f65a9da5ec62b6d50c7` |
| 实际合入 `main` | `feee792afa652148ed6b03981cdad5d5769e4d86` |

- 修复前，三组有前序拒绝的输入均漏报覆盖。PR 最终提交在离线环境通过 15 项定向回归及 313 项 Compiler 常规测试。审查期间补入了精确域名与后缀并存、相同正则表达式和带附加条件的规则。
- 在实际合并提交上重新构建，Compiler 源码目录的 Git 树与 PR 一致，包入口的 SHA-256 也相同。类型检查和 15 项定向回归全部通过。独立使用包名导入公开接口，得到上表四组结果。该运行环境仅允许执行 Node.js，联网和启动其他程序的探针都返回 `EPERM`。
- PR 和合并后的 Workspace checks 各有 684 项通过，各跳过 2 项 Pipeline 测试。Native sing-box 作业按工作流跳过。云端审查覆盖 PR 最终提交，没有发现问题或未解决讨论。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46739524060) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46745948123) · [审查结果](https://github.com/wangyingang/sing-box-config-manager/pull/239#issuecomment-7324965263)
- #234 的 5 项验收全部勾选，工单以 `COMPLETED` 关闭。父工单 #186 保持开放。两项 DNS 修复共同生效时的验证见另一份归档。[父工单 #186](https://github.com/wangyingang/sing-box-config-manager/issues/186) · [组合复验](../pr-238/README.md)

## 验收证据

证据包的 `SHA256SUMS` 覆盖 48 个文件。`pr-head/` 收录任务 worktree 中的全部 25 个证据文件，`source-evidence.json` 记录原始文件摘要。`merged/` 保存合并提交的重放脚本和离线结果，`github/` 保存校验、工单、审查与 CI 原始记录。[下载证据包](evidence.tar.gz)

```sh
echo '658486360fdea88bc1b7b5782352df6412071942152ba5df14bcb778b51610fb  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
