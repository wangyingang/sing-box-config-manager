# PR #226 DNS 业务覆盖验收

模板先拒绝 `ok.example` 时，推演报告指出模板原文位置、受影响业务、完全覆盖和无法由该业务选中的服务器。给业务加上另一个未覆盖的精确域名后，报告改为部分覆盖，未覆盖域名仍可按该业务选择服务器。两种输入均通过业务校验和 1.14.4 Schema 校验，导出成功。三项验收均通过，工单已以 `COMPLETED` 关闭。 [工单 #215](https://github.com/wangyingang/sing-box-config-manager/issues/215) · [PR #226](https://github.com/wangyingang/sing-box-config-manager/pull/226)

| 对象 | 提交 |
| --- | --- |
| 最终 PR head 和本地验收 | `97bce80ed73bc68bb8e8d9c5e5965f020bd79298` |
| PR CI 检出的合并测试提交 | `6fee4a4d77a5dedea4d819a1439206001f3a3d3f` |
| 合入 `main` 的提交与合并后 CI | `50276801f4292a1cbbd93f7aedae40eadd117a07` |

这三份提交的 Git 树一致。源码身份记录在 `records/git-commit-trees.txt`。

- 禁网且禁止执行 sing-box 的 DNS、Route 和规则集公开接口测试共 49 项通过。命令和结果分别见 `records/offline-command.txt` 与 `records/offline-final.log`。
- 最终本地 `verify.mjs --check-only` 通过，工具 167 项、Compiler 245 项、Pipeline 206 项，合计 618 项，无跳过。两项 Pipeline 用例使用 1.14.4 规则集 CLI。历史记录保留了首次因跳过两项 Pipeline 测试而被验证工具标为失败的运行。
- PR CI 和合并后 Workspace CI 均通过，各有 616 项通过、2 项 Pipeline 测试跳过。完整 Native sing-box 套件按工作流条件跳过。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46689031359) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46689559449)
- 第二轮云端审查覆盖 `a8c775c`，指出前序拒绝与后续带查询类型条件的规则使用同一组域名时，可能误报服务器可达。修复 `97bce80` 保留原有域名列表比较，并加入回归测试。讨论已解决，此修复由本地检查和 CI 验证。 [审查讨论](https://github.com/wangyingang/sing-box-config-manager/pull/226#discussion_r4757160943)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖本地日志、CI 日志、审查记录、工单验收清单及合并前后校验。

```sh
echo '02ec4e9712693ec025d521b4e0713d4e284ba31a49a6269486f30695f145689e  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
