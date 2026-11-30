# PR #185 生产切换验收

[PR #185](https://github.com/wangyingang/sing-box-config-manager/pull/185) 将 `china-ip` 更名为 `china-ips`，合并提交 `0909a6dc76f51af24c1537bfa6950c087a993f5a`。2026-11-30 生产交付提交 `9d9d9872d76308323d1397f5e4cf7169138a4e24`；上游提交 `af583ecc626d2e5c3e763247677320314e8717ff`。

新地址 `stable/china-ips/ips.json`（260674 字节，SHA-256 `f8c9c7d252e9aa60ed476250f6e2dc31ce36e80d0df8367a3703be716b36ddf4`）和 `ips.srs`（36514 字节，SHA-256 `cbddc9bfce383d62e78112061c3a9dbda062d529e1a89a2729f1c593ccfe6a17`）返回 HTTP 200，回读字节与交付记录一致。旧 `china-ip/ips.json` 和 `ips.srs` 返回 HTTP 404。生产客户端是否更新引用未验证。

合并触发的规则工作流因更新门禁关闭未执行同步。手动完整 sync 删除旧集后还更新了 `openai` 的候选和交付记录；中止完整同步后以单集 resume 完成新集。比较切换前后稳定 Git 树，`openai` 的 JSON/SRS 字节未变，其他 14 集的稳定文件和交付记录未变。中断时处理的 `anthropic` 保持原交付，状态及 journal 未显示待处理交付或新增已登记候选。全局更新门禁保持关闭。

[下载生产证据](production-evidence.tar.gz)。归档包含前后状态与 Git 树、规则文件、单集操作回执、journal、工作流回执和 `openai` 前后交付记录。独立 HTTP 状态码记录在上文，归档不含原始 curl 响应日志。

```sh
echo '6fb7c07286e16c6965a810141002f34fd12d0225b98d65c4d85966e999c7afbd  production-evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf production-evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
