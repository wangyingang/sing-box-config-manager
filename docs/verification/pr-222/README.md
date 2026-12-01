# PR #222 已知规则集字段别名验收

目标 Schema 允许 DNS 规则中的 `RULE_SET: "work"` 时，导出保留字段原拼写和 `work` 声明。仓库 1.14.4 Schema 给出带位置的诊断并阻止导出。允许未知字段时，值为 `work` 的未知字段原样保留，未被引用的声明被裁掉。工单两项验收均通过，状态为 `COMPLETED`。 [工单 #219](https://github.com/wangyingang/sing-box-config-manager/issues/219) · [PR #222](https://github.com/wangyingang/sing-box-config-manager/pull/222)

| 验证对象 | 提交 |
| --- | --- |
| 云端 Codex 复审 | `7a04edf876ecc48ab736fbd01afa0ae3adcc2e0e` |
| 最终 PR head、本地工作区检查和离线验收 | `a884dc38741d05ebb0464da0b9388c2ff9dd6ed7` |
| PR CI 检出的合并测试提交 | `6f8fa0c9d738fe2352e03de260f7f651ea4e1fc4` |
| 实际合并提交和合并后 CI | `a3f8ab64af7361a9488a2d0d5580b9865ead5a5b` |

- 最终 PR head、PR CI 检出的合并测试提交和实际合并提交均使用 Git 树 `ce49bdb666238e99c11ce29c346a771c039958e7`。
- 禁止网络访问和执行 sing-box 时，63 项规则集、DNS 推演和 Route 推演测试通过。最终工作区检查有 638 项通过，无失败或跳过。两项常规 Pipeline 测试仅用 sing-box 1.14.4 执行规则编译与匹配。
- PR 和合并后 CI 的 Detect changes 和 Workspace checks 均通过。两次各有 636 项通过、0 项失败、2 项依赖 sing-box 的 Pipeline 用例跳过。完整 Native sing-box 套件按工作流条件跳过。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46708280617) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46708749880)
- 两轮云端审查均无发现。复审后解决了与 #218 在规则集引用解析中的冲突，沿用 `main` 的声明处理并保留 Unicode 字段匹配。冲突修复由最终离线回归和 CI 覆盖。 [云端复审](https://github.com/wangyingang/sing-box-config-manager/pull/222#issuecomment-7316727986)
- 保留首次工作区运行的原始记录。该次 `pnpm check` 成功退出，有两项用例跳过，因此严格证据入口将这次运行标为失败。第二次运行的 610 项测试通过，合并准备阶段重新验证最终提交。

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 32 份文件，包括本地与 CI 日志、审查记录、工单验收清单和合并前后校验。

```sh
printf '%s\n' '35add796e6b57ca91566c3632d1fe44728ab9e2929ed778bc48305776f238107  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
