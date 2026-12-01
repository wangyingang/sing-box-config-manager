# PR #236 DNS 规则字段拼写验收

在 `macos-standalone` 上，通过公开入口 `expandTemplate()` 展开两份使用 sing-box 1.14.4 版本号的模板。每份输入都带一份只接受相应字段拼写的内存 Schema。同一次展开先调用 `exportConfig()`，再检查 `preview.dns` 和 `analyzeDns().branches()`。[工单 #232](https://github.com/wangyingang/sing-box-config-manager/issues/232) · [PR #236](https://github.com/wangyingang/sing-box-config-manager/pull/236)

| 模板和 Schema | 导出 | 预览与推演 |
| --- | --- | --- |
| 模板与 Schema 均使用 `dns.rules` | 保留 `rules` 和原规则 | 唯一规则来自 `/dns/rules/0`。精确命中 `docs.example` 时第 0 条拒绝，未命中时走默认分支。 |
| 模板与 Schema 均使用 `dns.RULES` | 保留 `RULES` 和原规则 | 唯一规则来自 `/dns/RULES/0`，匹配条件、动作和两个分支与小写输入一致。 |
| 模板使用 `dns.RULES`，Schema 只接受小写 | `SCHEMA_INVALID` 阻止导出 | 错误保留了输入中的字段位置。 |

## 源码与验证

| 对象 | Git 提交 |
| --- | --- |
| PR 最终提交 | `8b534115b67223736380709b0346136d579e0950` |
| 云端 Codex 复审 | `1d4af0324ad1e17a352446fd246f7e31d1e8edf7` |
| 实际合入 `main` 的提交 | `095508e8303aa026a1a40766af39c0a138f2d3d6` |

- PR 最终提交与实际合并提交的 Git 树均为 `5189630f422d088402a2db2330995e5df72d079f`。从合并提交重新构建，包入口 `dist/index.js` 的 SHA-256 与 PR 版本一致。公开包测试只允许执行 Node.js，网络和额外进程探针均返回 `EPERM`。
- 两个提交各通过 12 项定向回归、286 项 Compiler 常规测试及类型检查。定向回归还覆盖固定 ECS 网段、缺失的规则集声明及同一输入包含两种字段拼写时的顺序。源测试允许执行 Node.js 和 esbuild，禁止联网及执行原生 sing-box。
- PR 和合并后的 Workspace checks 均为 657 项通过，2 项 Pipeline 测试跳过。Native sing-box 作业按工作流跳过。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46731720953) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46736235942)
- 两轮云端 Codex 审查均未报告发现。复审后，`8b53411` 修正了两种拼写同时存在时的规则集引用检查。该提交已通过离线回归和 CI，未经云端复审。[复审回执](https://github.com/wangyingang/sing-box-config-manager/pull/236#issuecomment-7323607417)
- #232 的四项验收均已勾选，工单已以 `COMPLETED` 关闭。父工单 #186 保持开放。两项修复合入后的组合复验记录见 PR #237 的归档。[父工单 #186](https://github.com/wangyingang/sing-box-config-manager/issues/186) · [组合复验](../pr-237/README.md)

## 证据包

[下载验收证据](evidence.tar.gz)。`SHA256SUMS` 逐项覆盖 69 份文件。`pr-head/` 和 `agent-run/` 分别保留任务工作区和独立运行目录中的原文件，`source-evidence.json` 记录两者的逐文件校验。`merged/` 保存实际合并提交的重放脚本、工具版本、构建和离线测试日志，`github/` 保存合并前后校验、工单、云端审查和 CI 快照。

```sh
echo 'c558203e1cc41e6b73fef6e82dca41f01527493c1d2cb61fbefc5e9bb31b9907  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
