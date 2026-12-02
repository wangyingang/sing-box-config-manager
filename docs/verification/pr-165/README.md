# PR #165 验收归档

Rule Set Pipeline 使用 YAML 指定的文件名构建规则产物，并在候选复验时检查规则类型。受测提交 `3a3c955` 与合并至 `main` 的 `5441124` 文件树一致。[PR #165](https://github.com/wangyingang/sing-box-config-manager/pull/165) 已合并，[工单 #163](https://github.com/wangyingang/sing-box-config-manager/issues/163) 已以 completed 关闭。

| 受测提交 | 历史验收结果 | 包内记录 |
| --- | --- | --- |
| `66b79a2` | 常规检查 444 项、原生集成 327 项、固定 Release 3 项均通过 | `worktree/issue-163/` |
| `3a3c955` | 常规检查 445 项、sing-box 1.14.4 原生集成 327 项均通过。固定 Release 首次运行有 2 项失败，因此该次完整运行记录为失败 | `worktree/issue-163-final/` |
| `3a3c955` | 同一提交单独重跑固定 Release，3 项全部通过 | `worktree/issue-163-release-retry/` |

归档保留两次完整运行的原始日志与清单、Release 重试、工单验收正文和合并记录。`after-merge.json` 记录清理任务分支前对 PR 与工单状态的复核。[当时的 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/44891636448) · [云端复审](https://github.com/wangyingang/sing-box-config-manager/pull/165#issuecomment-7060804217)

[下载验收证据](evidence.tar.gz)。在本目录运行以下命令可校验压缩包及清单中的 33 份文件。

```sh
printf '%s\n' '100765b8d0f231580c65d399c3e997381c701578dba2483643bf435b8048ffc1  evidence.tar.gz' | shasum -a 256 -c
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
