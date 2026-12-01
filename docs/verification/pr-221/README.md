# PR #221 导出 JSON 与目标 Schema 验收

Config Compiler 在展开时生成 JSON 文本，解析后用调用方提供的目标 Schema 校验，成功导出时返回原文。无效的 SOCKS `server_port` 保留在预览中，诊断指向具体节点的端口字段并阻止导出。 [Issue #212](https://github.com/wangyingang/sing-box-config-manager/issues/212) · [PR #221](https://github.com/wangyingang/sing-box-config-manager/pull/221)

| 对象 | 提交 |
| --- | --- |
| 最终 PR head、本地验收及云端复审 | `c6181d4bbdaeaa6ee15cf8c1d69a4295d18765df` |
| GitHub 工作区检查检出的合并测试提交 | `a7f26af8e6dbcaebc6b79d838bc3c892bd9ad405` |
| 合入 main 的提交 | `d65d6f0c84a5cdea03985ba28c2afab8f27109ea` |

这三份提交的 Git 树一致。工单两项验收通过，已以 `COMPLETED` 关闭。

- 禁网并屏蔽 sing-box 时，21 项公开接口测试通过。回归覆盖 `NaN`、无穷值、错误类型、小数和越界端口。合法端口 `1080` 的导出 JSON 经解析后，由 Ajv 用同一份 1.14.4 Schema 独立校验通过。
- 本地工作区检查 605 项通过，零失败、零跳过。PR 的 Detect changes 和 Workspace checks 通过，603 项测试通过，两项需要本地 sing-box 的 Pipeline 测试跳过。完整 Native sing-box 套件按工作流条件跳过。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46680041328)
- 本地规格审查发现小数和越界端口只定位到节点，`c6181d4` 补齐了字段级诊断和回归。两轮云端 Codex 审查分别覆盖 `5a910cc` 和 `c6181d4`，均无发现。最终提交无行内评论或待解决讨论。 [最终复审](https://github.com/wangyingang/sing-box-config-manager/pull/221#issuecomment-7316084860)
- `d65d6f0` 的合并后 CI 被后续 `main` 推送取消。包含本次合并的 `8f16a8c` 随后通过 Detect changes 和 Workspace checks，604 项测试通过，两项 Pipeline 测试跳过。该次 CI 同样按工作流条件跳过完整原生套件。 [被取消的 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46681272283) · [后续 main CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46681291205)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 43 份文件。本地验证摘要见 `check-c6181d4/summary.json`，离线结果见 `offline-c6181d4.log`。归档还包含 Git 树身份、CI、审查记录、工单验收清单和合并前后校验。

```sh
echo 'd8b724f5a0bd545dfc9a350ebefd8f7b654a0929cca032e3c6ed70c4ee54383f  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
