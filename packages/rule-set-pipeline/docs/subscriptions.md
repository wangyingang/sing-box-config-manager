# 公共规则集的稳定地址

Pipeline 的交付记录通过 `subscription.formats` 提供当前版本的两个稳定地址，记录路径为 `<publishPath>/_delivery/<artifact>.json`。每次交付前核对候选、稳定地址和实际规则字节。

例如，客户端可以直接使用 [china-ips 的稳定 SRS 地址](https://raw.githubusercontent.com/wangyingang/sing-box-rule-artifacts/main/stable/china-ips/ips.srs)。管理员在 Pipeline 中切换到另一个合格版本后，客户端在下一次成功更新时就能使用该版本。公共目录由配置管理系统提供，目录把稳定 SRS 地址与可用的匹配用途交给 Compiler；Compiler 从最终规则找出实际用到的集合并校验用途。Pipeline 交付匹配内容，配置决定出口、DNS 服务器和顺序。[跨模块职责](../../../docs/adr/0006-follow-active-rule-subscriptions.md)

2026-11-30 的生产回读确认了 `china-ips/ips.srs` 已交付，旧 `china-ip/ips.srs` 返回 404。仍引用旧路径的客户端需改用新地址。[更名验收](../../../docs/verification/pr-185/README.md)

## 客户端更新失败与缓存恢复

已经成功加载 A 的 sing-box，在后续下载或加载 B 失败时继续使用原内存规则。仓库的受控测试实际注入断开连接、HTTP 503、截断 SRS 和非法 SRS，通过新的 Route／DNS 请求证明 A 仍有效；解除故障后，再证明 B 生效。这四类注入不代表已经动态验证所有故障。

跨进程恢复是另一件事。只有有效规则已成功写入持久缓存，新进程才可能在离线时恢复它。受控测试在成功持久化 B 后，关闭客户端和规则服务，再用相同配置与缓存路径启动新进程，并通过新请求证明 B 恢复。首次启动无有效缓存、缓存损坏或无法写入缓存时，不具有跨重启旧规则保证。

原生客户端不额外校验 Artifact Manifest 摘要，合法但错误的内容不能依靠客户端摘要检查阻止。合法空 SRS 可以被接受。发布端拒绝原本非空、但所有规则均因无法转换而被跳过的输入。缓存写入失败不会回滚已经生效的内存规则，因此“运行中已经更新”不表示“重启后一定恢复”。缓存写入失败的边界来自固定版本源码核对，现有验收未注入真实磁盘写入失败。

更新周期和缓存由实际客户端配置决定，本项目不统一强制设置。受控测试中的临时 CA、`1s` 周期及持久缓存仅是测试条件。具体执行方式及原生边界见 [#21 验收记录](verification/issue-21.md)。

## 发布后只读核对订阅文件

在仓库根目录运行以下两条命令。如果已有生产 Actions 的 `status` 运行归档，可直接使用其中的 `rule-result.json`，从第二条开始。

```bash
pnpm --silent rules status --json > rule-result.json
pnpm --silent rules:verify-delivery --status rule-result.json \
  --retired https://raw.githubusercontent.com/wangyingang/sing-box-rule-artifacts/main/stable/china-ip/route.json \
  --retired https://raw.githubusercontent.com/wangyingang/sing-box-rule-artifacts/main/stable/china-ip/route.srs \
  > delivery-readback.json
```

每个 `--retired` 指定一个预期已退役的生产订阅 URL。核对当前文件时可以省略此参数。命令以状态记录中的生产提交为基线，实际 GET 固定候选、固定交付和公开稳定地址，核对文件长度与 SHA-256，并检查退役地址返回 HTTP 404。标准输出是可归档的 JSON，退出码 0 表示核对通过。执行使用只读 GitHub 访问，生产更新和清理门禁可以保持关闭。
