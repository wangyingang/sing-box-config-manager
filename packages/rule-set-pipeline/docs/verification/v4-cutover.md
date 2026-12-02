# 从空产物状态启用新验证策略

历史切换有两步。工单 #164 验证两个 IP 规则集改用 `ips` 文件名，#174 在独立的空目标验证配置 v4 的首次同步。当时的空状态重建允许弃用开发期候选、pin 和在途操作，重建期间各集在首次成功交付后才恢复可用。生产分支、门禁和设备迁移需单独授权。[#164 隔离验收](../../../../docs/verification/issue-164/README.md) · [#174 验收](https://github.com/wangyingang/sing-box-config-manager/issues/174)

首次同步按正式 YAML 建立状态并构建各集。验收使用 `status --json` 核对当前交付和可选候选，再按候选和交付 commit 回读 JSON、SRS 的字节数和 SHA-256。无回收对象的首次清理预期返回 `unchanged`。日常排查和只读核对见[运维说明](../operations.md)与[订阅文件回读](../subscriptions.md#发布后只读核对订阅文件)。

## 两个 IP 集的订阅文件改名

#164 将当时 `china-ip` 和 `chatgpt-voice` 的稳定基名从 `route` 改为 `ips`。旧的 `route.json`、`route.srs` 退出使用，14 个域名集的稳定地址沿用。#185 随后将规则集 `china-ip` 的目录更名为 `china-ips`。两次改名影响不同路径，当前示例以[正式 YAML](../../config/rulesets.yml)为准。生产新旧路径的实际回读见 [#185 记录](../../../../docs/verification/pr-185/README.md)。
