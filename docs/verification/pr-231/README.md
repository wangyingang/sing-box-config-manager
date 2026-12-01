# PR #231 DNS 错误草稿验收

在 `macos-standalone` 上向 Config Compiler 传入仓库完整的 sing-box 1.14.4 Schema。每组输入重新调用 `expandTemplate()`，通过公开接口检查预览、推演、覆盖报告和导出。#230 的三项验收通过，工单已以 `COMPLETED` 关闭。[工单 #230](https://github.com/wangyingang/sing-box-config-manager/issues/230) · [PR #231](https://github.com/wangyingang/sing-box-config-manager/pull/231)

| 场景 | 推演与覆盖 | 导出 |
| --- | --- | --- |
| 第 0 条引用 `missing` | 命中在第 0 条停止并报告 `REFERENCE_MISSING`，字段为 `/dns/rules/0/server`。未命中走 `dns-default`。三条规则仍可预览，覆盖报告省略不可达的第 1 条拒绝规则。 | 失败 |
| 第 0 条改用 `dns-default` | 命中由第 0 条转发到 `dns-default`。该规则完全覆盖 `voice`，业务无法选中 `chosen`。 | 成功 |
| 删除第 0 条 | 拒绝规则移到第 0 位并完全覆盖 `voice`，业务无法选中 `chosen`。 | 成功 |

## 验证记录

| 验证对象 | 提交 |
| --- | --- |
| PR head、本地最终验收和云端复审 | `0c1cc9fe3863d8930a9def642aa2f1dbaf5ef5c1` |
| PR CI 检出的合并测试提交 | `4745cb414727de3e409469a58350c21c90e97dad` |
| 实际合入 `main` 的提交 | `d58d02bac9cb4994e08744b0c353d7550131823c` |

三份提交的 Git 树相同，均为 `6b678f5b84a1fd258c0be50abcc813c45c263bab`。

- PR head 的 7 项定向回归和 275 项 Compiler 常规测试均离线通过，Compiler TypeScript 检查通过。修复前的日志保留了误报复现，新增的逻辑规则用例覆盖 AND、OR 和恒真条件。
- 实际合并提交上，#230 的三组回归和 Compiler 的 275 项常规测试均离线通过，零跳过。测试环境禁止联网，仅允许执行 Node.js 和 esbuild。另用相同已解析输入和可信 ECS 网段重复导出，得到相同 JSON 和版本，并验证输出规则未插入订阅分流。这是对 #186 的关联复核，#186 按要求保持开放。[父 Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186)
- PR 和合并后的 Workspace checks 均通过，各有 646 项通过、2 项 Pipeline 用例跳过。Native sing-box 检查按工作流跳过。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46719934669) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46721551301)
- 云端 Codex 复审覆盖最终 PR head，未报告发现，行内评论和未解决讨论均为零。[复审结果](https://github.com/wangyingang/sing-box-config-manager/pull/231#issuecomment-7321808498)

## 证据包

[下载验收证据](evidence.tar.gz)。包内的 `SHA256SUMS` 覆盖 31 份文件，包括复现和通过日志、沙盒运行方式、CI 与审查记录、合并校验以及工单状态。

```sh
echo '7266db1eb0d7ec91bb3decb5851c82eaa628ae10c20b99d4ebff81b6a0ea5246  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
