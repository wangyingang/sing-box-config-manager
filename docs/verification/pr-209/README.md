# PR #209 规则集声明生成与裁剪验收

Config Compiler 根据生效的 DNS、Route 和 TUN 引用决定保留的规则集。同一稳定 SRS 地址复用模板本地 tag 与下载设置。两个实际引用的声明若占用同一 tag，诊断会列出引用来源。[PR #209](https://github.com/wangyingang/sing-box-config-manager/pull/209)

| 对象 | 提交 |
| --- | --- |
| 离线验收、本地常规检查及云端审查覆盖的 PR head | `bcacfb0431f719dca5f4b944662abaa4a9743e5d` |
| 合入 main 的提交 | `36fe4413f36894355a6e73f4164b223acb732bcd` |

合并提交和 PR head 的源码树一致。[Issue #193](https://github.com/wangyingang/sing-box-config-manager/issues/193) 的四项验收均通过，工单以 `COMPLETED` 关闭。

- 禁网且禁止执行 sing-box 的环境中，12 项公开接口测试通过。GitHub 场景从 20 份候选保留 14 份，`github` 只声明一次。移除 ECS 二次查询后，Route 仍保留 `china-ips`。
- 本地常规检查共 548 项通过，零失败、零跳过。两项 Pipeline 用例使用已安装的 sing-box 1.14.4，其 Schema SHA-256 与仓库记录一致。
- GitHub 的 Detect changes 和 Workspace checks 通过。Native sing-box 作业按 PR 工作流条件跳过，完整原生集成套件未运行。归档保留 Workspace checks 实际检出的合并测试提交 `411784d0d93f3172b7d3c1f293ee40c27df2c619` 的日志。[CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46650233116)
- 云端 Codex 审查完成，无 findings、行内评论或待解决讨论。用户选择每份声明的 HTTP 客户端由 #194 验收。[审查记录](https://github.com/wangyingang/sing-box-config-manager/pull/209#issuecomment-7311736792)

[下载验收证据](evidence.tar.gz)。归档包含本地测试、离线日志、CI 和审查、合并前后核验，以及工单验收正文。包内 `SHA256SUMS` 覆盖 29 份文件。

```sh
echo '6ad0e87f8ddfb98e50ba6a4ab37bb722a8a3522d8d037c6902b41d76ecc1822f  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
