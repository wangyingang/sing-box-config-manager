# PR #227 DNS 规则集错误分支验收

两个公共规则集使用同一本地 tag 时，每项可能命中的业务会在原位置报告冲突。目录 ID 缺失时保留可能命中与未命中两条路径，并使用已经确定的域名和查询类型条件。两组草稿都可预览，导出受阻。修正选择后，指定 DNS 服务器和拒绝查询的动作恢复。三项验收通过，工单以 `COMPLETED` 关闭。 [工单 #214](https://github.com/wangyingang/sing-box-config-manager/issues/214) · [PR #227](https://github.com/wangyingang/sing-box-config-manager/pull/227)

| 对象 | 提交 |
| --- | --- |
| PR head、本地验收与云端 Codex 审查 | `f28039d6a7ac8f7a89474487f553420d45d6fae7` |
| PR CI 检出的合并测试提交 | `5dae6c34daab5955724e5a2214e438f4c8fbb33f` |
| 合入 `main` 的提交与合并后 CI | `76d3b8a1284df883d2e64110e759f68309248e93` |

三份提交的 Git 树一致。归档中的 `records/git-commit-trees.txt` 记录源码身份。

- 禁止网络访问和执行 sing-box 时，DNS 推演、Route 推演和规则集共 42 项公开接口测试通过。新增用例覆盖同名冲突、目录 ID 缺失、修正后的动作、三方冲突诊断，以及可独立判定的域名和查询类型。命令及结果见 `records/offline-command.txt` 和 `task-verification/issue-214-offline-final.log`。
- 最终本地 `pnpm check` 退出码为 0，609 项通过，零失败。两项 Rule Set Pipeline 用例因未提供 `SING_BOX_TEST_BINARY` 跳过。证据工具要求零跳过，因此将这次 `check-only` 运行标为失败。原始摘要和文件完整性结果均已归档。中间运行包含为复现审查问题新增的失败用例。
- PR 与合并后 CI 的 Detect changes 和 Workspace checks 均通过。各有 609 项测试通过、2 项 Pipeline 测试跳过。完整 Native sing-box 套件按工作流条件跳过。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46684955754) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46686219968)
- 本地规范与规格审查发现的问题已修复并加回归。云端 Codex 审查覆盖最终 PR head，无发现项、行内评论或待解决讨论。 [云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/227#issuecomment-7316747396)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 32 份文件，包括本地日志、CI 日志、审查快照、工单验收清单与合并前后校验。

```sh
echo 'a1679f9293e323f115df6714c25ef7f5f092e10ffe49b19da50aa2696a2ff1c2  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
