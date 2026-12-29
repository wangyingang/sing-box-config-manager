# PR #264 Agent 工作流验收

[PR #264](https://github.com/wangyingang/sing-box-config-manager/pull/264) 明确了项目级验收与风险审查规则，新增 `verify-project`。分支提交 `fb2c9aa` 与合并提交 `2722302` 的文件树相同。合并前后交付校验均通过，无待关闭工单。

| 核验项 | 结果 | 证据包内文件 |
| --- | --- | --- |
| 变更范围 | 四份文件与定稿及三处补充一致，合并后复核文件树、文件摘要及 `git diff --check` | `files.json` |
| 文档与 Skill | 17 个相对链接、7 个路径引用、9 个 Shell 示例及 Skill 结构检查通过。Codex 在任务工作区发现并启用了唯一的项目级 `verify-project` | `verification.md` |
| 审查与交付 | [云端 Codex 审查](https://github.com/wangyingang/sing-box-config-manager/pull/264#issuecomment-8182561307) 覆盖 `fb2c9aa`，无发现 | `pr-state.json`、`after-merge.json` |
| CI | [PR](https://github.com/wangyingang/sing-box-config-manager/actions/runs/52501852987) 与[合并提交](https://github.com/wangyingang/sing-box-config-manager/actions/runs/52502560808) 均通过 Detect changes，按条件跳过 Workspace checks 和 Native sing-box | `pr-state.json`、`main-ci.json` |

三个代表性任务仅做场景推演。未测试跨会话自动选择 Skill 的表现，未运行完整本地集成验收或远端写入专项。

下载[验收证据](evidence.tar.gz)后，在本目录核对压缩包及包内五个文件。

```sh
printf '%s\n' '72013f6ba71c9dd8b250c86ac1044051bc616051b03d231eeb3ed6b344f843ae  evidence.tar.gz' | shasum -a 256 -c
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
