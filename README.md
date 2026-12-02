# sing-box-config-manager

这个仓库提供两种可以独立使用的工具：从 JSONC 模板生成 sing-box 客户端配置，以及为客户端维护通过稳定地址下载的公共规则集。配置中可以引用这些规则集；设备按自己的更新周期下载规则。

| 我想做什么 | 从哪里开始 |
| --- | --- |
| 选择代理节点、编排 DNS 和 Route 分流、预览并导出客户端 JSON | [Config Compiler](packages/config-compiler/README.md) |
| 新增或更新公共规则集，查看客户端使用的 JSON 和 SRS 地址 | [Rule Set Pipeline](packages/rule-set-pipeline/README.md) |
| 了解多人编辑、机场订阅导入和设备配置订阅的设计 | [配置管理 Web App](apps/web/README.md)。目前是工作区骨架，登录、页面与订阅服务尚未实现。 |

## 安装和使用

在仓库根目录使用 Node.js 24 或更高版本、pnpm 10.33.2 安装依赖：

```sh
pnpm install --frozen-lockfile
pnpm build
```

要在应用中生成一份配置，可按[读取模板、预览与导出示例](packages/config-compiler/docs/jsonc-api.md)调用 Compiler。维护规则集时，从仓库根目录运行 `pnpm rules --help` 查看 CLI 用法。远端查询需要 GitHub 读取权限，生产写入另需启用对应的开关。

## 开发和验证

- `pnpm check` 运行工作区常规检查。
- 构建后运行 `pnpm --filter @sing-box-config-manager/config-compiler test:public`，可离线验证 Compiler 公开接口。
- 运行原生集成测试、生成验收证据或了解 CI 跳过条件，见[开发验证指南](docs/development/verification.md)。
- 查询项目术语、模块边界和设计取舍，见[领域术语索引](GLOSSARY-MAP.md)和[架构决策](docs/adr/)。
