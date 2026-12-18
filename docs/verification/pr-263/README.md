# PR #263 技术沟通审阅规则验收

[PR #263](https://github.com/wangyingang/sing-box-config-manager/pull/263) 将 `AGENTS.md` 第 17 行的技能路径改为 `$HOME/.agents/skills/technical-clarity/SKILL.md`。审阅规则的触发条件保持不变。分支提交 `2c26016` 与合并提交 `d2c2518` 的 Git 文件树相同，无关联关闭工单。

| 核验项 | 结果 | 证据包内文件 |
| --- | --- | --- |
| 规则与引用 | 仅替换一行，`git diff --check` 通过。迁移后实际全局链接可读，技能正文与引用示例均与个人来源提交 `ec68cac` 逐字节一致 | `path-check.json` |
| 交付与审查 | 合并后交付校验通过。[Codex 审查](https://github.com/wangyingang/sing-box-config-manager/pull/263#issuecomment-7850244642) 覆盖 `2c26016`，无发现 | `after-merge.json`、`pr-state.json` |
| 持续集成 | [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/50365158907) 和[合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/50366297993) 的变更检测通过。两次运行均跳过 Workspace checks 和 Native sing-box | `pr-ci.json`、`main-ci.json` |

此次仅修改文档，未运行完整本地集成测试。路径验证针对已安装该技能的本机环境，不验证模型生成的回复。

[下载验收证据](evidence.tar.gz)。在本目录运行以下命令核验压缩包和包内五个文件。

```sh
printf '%s\n' '711afd77f1a5a4464d1cdbb08e6b1e65d0726cb6ab9caebd55c006f1f0585d6c  evidence.tar.gz' | shasum -a 256 -c
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
