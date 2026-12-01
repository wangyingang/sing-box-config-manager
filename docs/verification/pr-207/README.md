# PR #207 DNS 响应推演验收

[PR #207](https://github.com/wangyingang/sing-box-config-manager/pull/207) 为 Config Compiler 增加按需 DNS 推演。调用方可以逐条读取分支，查看响应来源、提前返回跳过的规则、回退或不确定性。[#198](https://github.com/wangyingang/sing-box-config-manager/issues/198) 的四项验收已核对，工单以 `COMPLETED` 关闭。

| 对象 | 提交 |
| --- | --- |
| 550 项本地常规检查、21 项离线定向测试及第二轮云端审查 | `b60ae70604dad305258bd5b0b28f29e9bed2304d` |
| 冲突处理后的 PR head，54 项离线复验及 PR CI | `22d8cabf4746d0485a230ff4242b830b8360ba94` |
| Squash 合入 `main` | `e63924f04c1808e16d17d6d99ec8ce8f32c09ee2` |

- 参考模板覆盖有可信网段、无可信网段和关闭 ECS。验证二次查询的触发和采用条件、首次响应回退（含 `NXDOMAIN`）、没有可用响应时返回 `SERVFAIL`。给响应改名后，推演仍指向正确的查询。移除两条 ECS 规则后，Route 继续引用 `china-ips`，导出保留其声明。
- 命中错误业务时保留原规则和诊断。遇到不支持的动作时指出不确定性的起点，未命中的分支继续。DNS 推演按需调用，与 Route 和导出分开。
- 最终 PR head 的 54 项复验在禁止联网且禁止执行 sing-box 的进程中通过，零失败、零跳过，包含 DNS、ECS、规则集声明、内联规则集和平台规则测试。已审查提交的 550 项本地常规检查零失败、零跳过，包含类型检查、构建和工作区 smoke。两项已有 Pipeline 测试使用本机 sing-box 1.14.4。
- 两轮云端 Codex 审查均无 findings，第二轮覆盖 `b60ae70`。合入最新 `main` 时保留双方的 Compiler 导出。相对于各自的基线，DNS 推演补丁的文件和改动行一致。最终 PR head 和 squash 提交的源码树一致。[云端复审](https://github.com/wangyingang/sing-box-config-manager/pull/207#issuecomment-7311764559)
- 最终 PR CI 的 Detect changes 和 Workspace checks 通过。Native sing-box 按工作流条件跳过。完整原生集成套件未运行。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46668346950)
- 合并提交的 Detect changes 和 Workspace checks 通过。Native sing-box 按工作流条件跳过。[合并 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46668789968)

[下载验收证据](evidence.tar.gz)。证据包保存原始验证日志、CI 和云端审查快照、补丁与源码树核验、前后交付校验及工单验收记录。包内 `SHA256SUMS` 覆盖 33 份文件。

```sh
echo '03c6b25f26fbcb7dd9903a0c4e0681107f420aaa7a9f2491007f7a9746b6add8  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
