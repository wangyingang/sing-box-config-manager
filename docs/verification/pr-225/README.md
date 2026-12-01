# PR #225 远程规则集别名验收

两个固定 Route 引用同一稳定 SRS 地址且下载设置相同时，导出保留一份远程声明。两条规则共用原有 tag，规则顺序、动作与下载设置保持原意。相同输入生成相同 JSON。同一 tag 指向不同 URL 且两份均被引用时，导出仍会报告冲突来源。工单三项验收通过，以 `COMPLETED` 关闭。 [工单 #218](https://github.com/wangyingang/sing-box-config-manager/issues/218) · [PR #225](https://github.com/wangyingang/sing-box-config-manager/pull/225)

| 对象 | 提交 |
| --- | --- |
| PR head 与最终本地验收 | `5fb1bb578f5a7eb9ed588e9ded785c8588674e42` |
| PR CI 检出的合并测试提交 | `8cd1cca8be91099fd56cdbf7a6e8f41ce94f5664` |
| 合入 `main` 的提交与合并后 CI | `a2daa7cf728a3df5e139609e855de1740acde0bc` |

三份提交的 Git 树均为 `4acedef71b5eeb6b32e0073f1b70d5c9ff9f55bb`。合并前解决了与 PR #227 在规则集引用解析中的冲突，离线回归同时覆盖别名导出和 DNS 冲突推演。

- 禁止网络访问和执行 sing-box 时，104 项公开接口测试通过。环境探针、隔离策略和测试输出见 `offline-preflight.log`、`offline.sb` 和 `offline-merge-ready.log`。
- 本地 `pnpm check` 退出 0，632 项通过、0 项失败、2 项依赖 sing-box 的 Pipeline 测试跳过。严格证据入口把有跳过项的 `check-only` 运行标记为不完整。原始摘要见 `workspace-check-merge-ready/summary.json`。
- PR 与合并后 CI 的 Detect changes 和 Workspace checks 都通过，各有 632 项通过、2 项 Pipeline 测试跳过。完整 Native sing-box 套件按工作流条件跳过。 [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46705701671) · [合并后 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46706169915)
- 云端首轮审查提出的大小写变体悬空引用已修复，讨论已关闭。第二轮覆盖 `689ea930cfc25df37f68430cc21971febda53f02`，无发现。其后的声明透传、`INITIAL_PATH` 修正和合并冲突处理均经过本地回归和最终 CI，云端审查覆盖到第二轮提交。 [首轮审查](https://github.com/wangyingang/sing-box-config-manager/pull/225#discussion_r4756882549) · [云端复审](https://github.com/wangyingang/sing-box-config-manager/pull/225#issuecomment-7316834106)

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 84 份文件，包含本地与 CI 日志、审查记录、工单验收清单和合并前后校验。

```sh
echo 'ad23c6b796d58ed949af6f60bcc4c192e8ffddc8d181e53e86682bf3d2c9d9e1  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
