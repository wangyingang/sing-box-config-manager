# PR #210 Route 分支与业务覆盖验收

Config Compiler 通过 `expandTemplate().analyzeRoute()` 解释现有草稿的 Route 分支。在场景 6 中，安全规则可能先拒绝连接。对于继续检查的流量，固定 AI 规则已覆盖 `chatgpt-voice`，用户业务无法选中 `jms-s1`，在用户区调序也无法改变结果。通过业务和 Schema 校验的配置仍可导出。 [Issue #197](https://github.com/wangyingang/sing-box-config-manager/issues/197) · [PR #210](https://github.com/wangyingang/sing-box-config-manager/pull/210)

| 对象 | 提交 |
| --- | --- |
| 最终云端复审 | `1549b56bd966a1a036a25e92d68b84286f88ee9c` |
| 解决冲突后验收的 PR head | `422c2b5e4364ad40b3263907fbc5393d38fc19f7` |
| GitHub 工作区检查检出的合并测试提交 | `c20ffcfbb18ef5c77b724022e46713c141a902af` |
| 合入 main 的提交 | `033bafb11802b23199b35609e1a645285d626e48` |

最后三份提交的 Git 树一致。工单四项验收通过，以 `COMPLETED` 关闭。

- 禁网并屏蔽本机 sing-box 时，55 项公开接口测试通过，包含 11 项 Route 专项及 DNS 推演、下载客户端、规则集和平台过滤的回归。
- 本地常规检查 603 项通过，零失败、零跳过。两项常规 Pipeline 测试使用已安装的 sing-box 1.14.4。PR 的 Detect changes 和 Workspace checks 通过，601 项测试通过，两项 Pipeline 用例按环境跳过。完整 Native sing-box 套件按工作流条件跳过。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46672189648)
- 云端首轮指出互斥精确域名误报部分覆盖。`1549b56` 修复并通过复审。随后 `422c2b5` 处理与 `main` 的两处接入冲突。Route 推演模块及专项测试保持相同，接入改动由本地核对、离线回归和 CI 覆盖。 [首轮意见](https://github.com/wangyingang/sing-box-config-manager/pull/210#discussion_r4755507636) · [复审](https://github.com/wangyingang/sing-box-config-manager/pull/210#issuecomment-7313931885)

`main` 合并提交的 Detect changes 和 Workspace checks 也通过，原生集成任务按工作流条件跳过。 [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46672736569)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 38 份文件。最终本地检查见 `check-422c2b5/summary.json`，离线结果见 `offline-422c2b5.log`。归档同时包含 Git 树、CI、审查记录和工单验收清单。

```sh
echo '1c80afbaac6f75ba2a64b15617d4b46f1d6709680c3cbb33cb7bc243c47374c9  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
