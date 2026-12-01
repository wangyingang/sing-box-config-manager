# PR #205 ECS 二次查询验收

[PR #205](https://github.com/wangyingang/sing-box-config-manager/pull/205) 根据用户开关和本次可信 IPv4 `/24` 展开 `@with-ecs` 规则。用户为 DNS 服务器动作选择移除请求自带 ECS 的设置独立生效。[#196](https://github.com/wangyingang/sing-box-config-manager/issues/196) 的四项验收已核对，工单以 `COMPLETED` 关闭。

| 对象 | 提交 |
| --- | --- |
| 523 项本地常规检查及第二轮云端审查 | `c23a0b77964e278e97b9950054894275d4fabb44` |
| 冲突处理后 PR head，32 项离线复验及 CI | `6f43a2637ccb81d28e87d6425259f3cb9e8acb22` |
| Squash 合入 `main` | `afe3a2ba37a479418592671c908cf40cdc8f3865` |

- #204 已 squash 合并后，#205 合入最新 `main` 解决三处冲突。相对于各自基线，前后 ECS 补丁逐字节一致。最终 PR head 与合并提交的 Git 树也一致。
- 同一模板在启用且有网段、启用但无网段、关闭 ECS 时通过预览和导出比较。GitHub DNS 分别验证勾选、省略和 `false`。另核对平台过滤、固定网段、必选出口和悬空响应引用。
- 在禁网且无法访问本机 sing-box 的进程中，最终 head 的 32 项公开接口测试全部通过。已审查提交的 523 项常规测试零失败、零跳过，包含类型检查、构建和工作区 smoke。两项 Pipeline 测试使用本机 sing-box 1.14.4。
- 最终 head 的 `Detect changes` 与 `Workspace checks` 通过。`Native sing-box` 按工作流条件跳过。完整原生集成套件未运行。DNS 分支推演由 #198 验收。[CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46643205443)
- 两轮云端 Codex 审查均无 findings。第二轮覆盖 `c23a0b7`。合入 `main` 的冲突处理经补丁等价核验，沿用该轮审查。[云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/205#issuecomment-7309846865)

[下载验收证据](evidence.tar.gz)。归档保留原始常规检查和离线复验日志、CI 与云端审查快照、补丁及源码树核对、合并前后校验和工单验收记录。包内 `SHA256SUMS` 覆盖 35 份文件。

```sh
echo 'e5d3f7ac11ad112a8428978a50e60aea63403749ed6249c55586fccfdbfc3561  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
