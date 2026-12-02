# PR #259 DNS 嵌套后缀覆盖验收

PR 提交 `3bcc075` 与合并提交 `da4976b` 的源码树一致。验收在合并提交重新构建的公开包上完成，#258 以 `completed` 关闭。[PR #259](https://github.com/wangyingang/sing-box-config-manager/pull/259) · [工单 #258](https://github.com/wangyingang/sing-box-config-manager/issues/258)

| 第 0 条的条件 | US 子域名的结果 | EU 子域名的结果 | 第 1 条对业务 `voice` 的覆盖 |
| --- | --- | --- | --- |
| 后缀比业务窄 | 未知 | 拒绝 | 部分 |
| 后缀比业务宽 | 未知 | 未知 | 无 |
| 窄后缀，移除 `speculative` | 拒绝 | 拒绝 | 完全 |
| 后缀与业务不相交 | 拒绝 | 拒绝 | 完全 |
| 后缀与业务相同 | 未知 | 未知 | 无 |

在基线 `b638cad` 上，前两组均误报第 1 条完全覆盖。合并后在禁止网络和非 Node 命令的环境重放 #258 五组及 #252、#254、#256 各四组输入，17/17 通过，输出与 PR head 的同组结果逐字节一致。五组均可直接导出，推演前后的 JSON 和完整版本 `1.14.4` 一致。[公开包回归](../../../packages/config-compiler/test/package/dns-unsupported-coverage.test.mjs)

合并提交的公开包 DNS 测试 39/39、针对 #186 的既有检查 25/25 均通过。另验证了有可信 ECS 网段和网段为空时的两组订阅输入。PR head 的 Compiler 源码测试 335/335 通过。根目录保存 PR 提交和修复前的运行记录，`main/` 保存合并后重放的结果。首次在本地 main 构建遇到缺失依赖，随后从离线缓存按锁文件补齐，构建和类型检查通过。[父 Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186)

PR 和合并提交的 Detect changes、Workspace checks 均通过。Native sing-box 按工作流跳过。云端审查覆盖 `3bcc075`，无发现项。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46842453999) · [合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46844353448) · [云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/259#issuecomment-7339625706)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 44 份文件。在本目录运行下列命令可校验归档。

```sh
printf '%s\n' 'f4e8c8084d3100a940df8e5b2d4bcc0eb094e028e323a345e649a3f62a973b2b  evidence.tar.gz' | shasum -a 256 -c
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
