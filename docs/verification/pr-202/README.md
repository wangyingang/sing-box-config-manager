# PR #202 出站与必选出口验收

[PR #202](https://github.com/wangyingang/sing-box-config-manager/pull/202) 增加有序的用户出站、模板组成员追加以及同名必选出口的显式选择。macOS 独立版示例用一次选择将 `dns-ai.detour` 和固定 AI Route 指向 `jms-s1`。更换连接参数时可保留本地 tag 和已有引用。

| 对象 | 提交 |
| --- | --- |
| 离线验收、CI 和云端审查覆盖的 PR head | `c2f48c8f0e6b4e87cb28eccc49e67321b6b0225f` |
| 合入 main 的提交 | `0e38aefc2748834c572e4852d49ef8716ff432bc` |

合并提交与 PR head 的源码树一致。[#189](https://github.com/wangyingang/sing-box-config-manager/issues/189) 的五项验收条件已核对，工单以 `COMPLETED` 关闭。平台和 ECS 过滤后的必填行为随对应功能工单联合核对。

- 在禁网且隔离 sing-box 二进制的环境中，8 项出站接口测试通过。
- 最终本地常规检查 507 项全部通过，零失败、零跳过。两项 Pipeline 测试使用本机已有的 sing-box 1.14.4。归档保留了较早提交因未提供二进制而跳过两项测试的原始结果。
- GitHub 的 Detect changes 和 Workspace checks 通过。Native sing-box job 跳过，完整原生集成套件未运行。[CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46634325168)
- 云端 Codex 审查完成，无 findings、行内评论或待解决讨论。[审查摘要](https://github.com/wangyingang/sing-box-config-manager/pull/202#issuecomment-7309342673)

[下载验收证据](evidence.tar.gz)。归档包含离线日志、工作区验证及原始清单、合并前后的 PR 状态、CI 与审查快照，以及工单验收正文。包内 `SHA256SUMS` 覆盖 24 份文件。

```sh
echo '0be907c8986f3bc2ccb63aaaf0ac659152a876cd61d5c439c2dab053f5e9586f  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
