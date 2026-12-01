# PR #203 DNS 服务器与依赖循环验收

[PR #203](https://github.com/wangyingang/sing-box-config-manager/pull/203) 支持在配置中添加 DNS 服务器，并在预览中指出哪种代理组成员选择会造成循环。[#195](https://github.com/wangyingang/sing-box-config-manager/issues/195) 的三项验收条件已核对，工单以 `COMPLETED` 关闭。

| 对象 | 提交 |
| --- | --- |
| 云端首轮审查 | `9dc7de5b6ebca58d7bde221404d93a10a2286955` |
| 云端第二轮审查 | `8d150205fcbb4cc5278b41cb3cd881649d9301cd` |
| 最终离线验收、常规检查和 CI | `73511bfb239a79bd538ed32f77313573d4697006` |
| Squash 合入 `main` | `af15ca5a0347b0fb6f2e2f33408170f4891f8a72` |

- 两项业务显式复用新增 DNS 服务器。未引用的定义仍校验并保留。模板 DNS 默认值和回退顺序继续生效。默认 A 使用 IP 时，选择 B 仍会形成可定位的 DNS 循环并阻止导出，修改 B 的解析器后可导出。
- 整合 #190 和 #196 后，在禁网且禁止执行 sing-box 的环境中通过 64 项公开接口测试，其中 13 项覆盖新增 DNS 行为。工作区常规验证通过 536 项，零失败、零跳过。两项 Pipeline 测试使用本机 sing-box 1.14.4。
- CI 的 Detect changes 和 Workspace checks 通过。Native sing-box 按工作流跳过，完整原生集成套件未运行。合并提交与最终 PR head 的 Git 树一致。[CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46646495911)
- 两轮云端审查指出的三条问题均已修复，三个线程均已标记解决。后续修复、无环搜索优化及合并冲突整合通过本地复核与对应 CI。云端审查覆盖至 `8d15020`。[审查摘要](https://github.com/wangyingang/sing-box-config-manager/pull/203#issuecomment-7309788613)

[下载验收证据](evidence.tar.gz)。归档保留禁网测试、本地常规验证、无环搜索探针、CI 和审查快照、合并前后核对以及工单验收正文。包内 `SHA256SUMS` 覆盖 62 份文件。

```sh
echo '42384380fc7920f00259299bd3dd189b80ca248c82c348f78f522ccd91296697  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
