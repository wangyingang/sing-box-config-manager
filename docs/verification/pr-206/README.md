# PR #206 平台规则与业务预设验收

同一通用模板在 Android 保留指定的 DNS 和 Route 规则，在 Windows 过滤整条规则。必选出口只在其引用仍生效时需要选择。业务切换到不兼容的平台后仍在原位置显示，诊断指出业务、预设和平台。显式停用会跳过该业务的 DNS 和 Route。[Issue #191](https://github.com/wangyingang/sing-box-config-manager/issues/191) · [PR #206](https://github.com/wangyingang/sing-box-config-manager/pull/206)

| 对象 | 提交 |
| --- | --- |
| 最终验收及云端复审覆盖的 PR head | `9a7abcc09cbdb2a64c715c9353c9e4154f8b75cb` |
| GitHub Workspace checks 实际检出的合并测试提交 | `a159a75fb7247283630e66d59d9b947759e41e60` |
| 合入 main 的提交 | `322a86b1e066a1773f539d1ad73f0206a57280c0` |

三者的 Git 树一致。#191 的六项验收均通过，工单以 `COMPLETED` 关闭。

- 禁网且禁止执行 sing-box 的环境中，33 项公开接口测试通过。覆盖 #191 的 9 项用例和 #192、#193 的规则集回归。合并冲突解决后，新增用例核对同一业务中的平台预设、规则集与手填条件，以及停用后的声明裁剪。
- 本地常规检查共 569 项通过，零失败、零跳过。两项常规 Pipeline 用例使用本机 sing-box 1.14.4。GitHub Detect changes 和 Workspace checks 通过，Native sing-box 作业按工作流条件跳过。完整原生集成套件未运行。[CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46666459379)
- 云端 Codex 分别审查了 `bc788ea` 和 `9a7abcc`。两轮均无 findings、行内评论或未解决讨论。[云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/206#issuecomment-7311625008)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 38 份文件。最终提交的验证摘要和离线日志见 `check-9a7abcc/summary.json` 和 `offline-9a7abcc.log`。归档还包含 CI 日志、审查记录、工单验收正文和合并前后核验。

```sh
echo '21cf1429e2977793a152d36b24356d10060c212880f3d1890894b1b1c7681783  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
