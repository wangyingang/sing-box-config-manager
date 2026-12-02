# PR #262 文档验收

[PR #262](https://github.com/wangyingang/sing-box-config-manager/pull/262) 将项目和模块 README 改为使用入口，并按已交付功能更新了领域文档。PR 提交 `b401a4d` 和合并提交 `1e25227` 的 Git 文件树相同。本次合并没有待关闭的工单。

| 核验项 | 结果 | 证据包内文件 |
| --- | --- | --- |
| 文档链接 | 扫描 162 份 Markdown，600 处仓库内链接、其中 49 处章节锚点均有效 | `doc-links.json`、`link-tools/check-links.mjs`、两个模块的链接迁移表 |
| Compiler 与 Web 工作区 | 构建成功。305 个公开包用例通过、零跳过。Web 调用方的包导入、公开类型和浏览器打包通过 | `build.log`、`workspace-smoke.log` |
| Pipeline 与历史归档 | CLI、配置和交付回读定向测试 31 项通过、零跳过。Spec #14 旧归档完整性测试 1 项通过 | `pipeline-doc-tests.tap`、`evidence-tests.log` |
| 代码审查与交付 | Codex 审查覆盖 `b401a4d`，无发现。合并前后交付检查均通过 | `pr-state.json`、`before-merge.log`、`after-merge.json`、`merge-ci.json` |

[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46918752380) 和[合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46920164060) 均通过变更检测。两次运行的 Workspace checks 和 Native sing-box 均按纯文档规则跳过。[审查记录](https://github.com/wangyingang/sing-box-config-manager/pull/262#issuecomment-7350909984)

[下载验收证据](evidence.tar.gz)。在本目录执行以下命令可验证压缩包及包内清单。日志中的本机工作区绝对路径已统一写为 `<worktree>`。

```sh
printf '%s\n' '139e5dcac453ed8c7bd22309ca0a27b3c984635bef0b30ff3a0a821c1bffe33d  evidence.tar.gz' | shasum -a 256 -c
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
