# PR #208 内联规则集验收

Config Compiler 按 tag 填写模板开放的内联集合，并允许多项 DNS 和 Route 业务引用模板或用户自建集合。清空时恢复占位，换模板后未应用的值按原路径诊断。内联集合与公共目录共用引用解析和声明裁剪。 [Issue #192](https://github.com/wangyingang/sing-box-config-manager/issues/192) · [PR #208](https://github.com/wangyingang/sing-box-config-manager/pull/208)

| 对象 | 提交 |
| --- | --- |
| 最终验收 PR head | `adf921b26ec9a96cd88b9b36b882cf28347a5d96` |
| GitHub Workspace checks 检出的合并测试提交 | `08a308b3795da223437895cd703c8af4e81a3015` |
| 合入 main 的提交 | `6923956b97ea66fbf0fe9cd5a8767e9dcba2aeef` |

合并提交与验收 PR head 的 Git 树一致。工单以 `COMPLETED` 关闭。

- 在禁止联网及执行 sing-box 的环境中，#192 和 #193 各 12 项公开接口测试通过。合并冲突解决后的回归覆盖内联与公共集合在同一业务中组合、固定规则的声明来源、未引用声明裁剪，以及相同声明填值后去重。
- 本地常规检查 560 项通过，零失败、零跳过。两项常规 Pipeline 测试使用已安装的 sing-box 1.14.4。GitHub Detect changes 和 Workspace checks 通过，Native sing-box 作业按工作流条件跳过，完整原生集成套件未运行。 [CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46664336277)
- 云端两轮审查分别覆盖 `5b4dde4` 和 `d765537`。原生匹配值和集合平台限制的两条讨论均已解决。平台修复与 #193 冲突处理在第二轮后完成，最终 head 以本地审查、离线回归和 CI 验证。 [云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/208#issuecomment-7311699087)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 68 份文件。最终提交的测试证据见包内 `check-adf921b/summary.json` 和 `offline-adf921b.log`。归档另保留 CI 日志、审查及合并前后核验。

```sh
echo '6c8fae09257b01591f1692b064d71817a052ee33dcd0b869e1b2a3ac6e68bbe6  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
