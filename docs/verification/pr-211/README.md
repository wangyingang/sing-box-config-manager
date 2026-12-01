# PR #211 远程规则集下载客户端验收

调用方按稳定 SRS 地址为一份声明保存一次 HTTP 客户端选择。多项业务共用声明和本地 tag，各自保留 DNS、Route 动作。模板显式指定客户端时沿用模板。旧选择冲突时保留预览并阻止导出。 [Issue #194](https://github.com/wangyingang/sing-box-config-manager/issues/194) · [PR #211](https://github.com/wangyingang/sing-box-config-manager/pull/211)

| 对象 | 提交 |
| --- | --- |
| 最终验收及第二轮云端审查 | `4579a63a1660e4cc576a6077a5bad1254b0f103f` |
| GitHub Workspace checks 检出的合并测试提交 | `b8bd251f3c1b1bcfb623505e763b90d398eec9da` |
| 合入 main 的提交 | `d0d966cb113882130e2bbf3174503f35ea516938` |

三份提交的 Git 树一致。工单以 `COMPLETED` 关闭。

- 禁止联网并禁止读取或执行 sing-box 时，67 项公开接口测试通过。覆盖四种下载选择、冲突及恢复、未引用客户端的校验、引用与 tag 诊断，以及平台过滤和 DNS 推演回归。GitHub 场景保留 14 份声明，`github` 只出现一次。
- 本地常规检查 592 项通过，零失败、零跳过。两项常规 Pipeline 测试使用已安装的 sing-box 1.14.4。GitHub Detect changes 和 Workspace checks 通过，共 590 项通过，两项 Pipeline 测试跳过。完整 Native sing-box 套件按 PR 工作流条件跳过。 [CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46670472222)
- 云端首轮审查覆盖 `50d27db`，第二轮覆盖 `4579a63`。两轮均无 findings，最终提交无行内评论或待解决讨论。 [最终审查](https://github.com/wangyingang/sing-box-config-manager/pull/211#issuecomment-7314747728)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 37 份文件。最终测试证据见 `check-4579a63/summary.json` 和 `offline-4579a63.log`。包内另含 CI 日志、审查原文和合并前后核验。

```sh
echo 'c6e1d0706f3d970f4fb1b6db59bbc8cc673cea43ffea700d4665abd6169ba248  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
