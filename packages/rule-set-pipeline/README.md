# Rule Set Pipeline

Rule Set Pipeline 从[正式 YAML](config/rulesets.yml) 声明的上游取得公共规则，构建并验证匹配内容，再将 JSON 和 SRS 发布到稳定地址。例如，客户端订阅 `stable/github/domains.srs` 后，可通过同一地址获取更新。规则要交给哪个 DNS 服务器、流量走哪个出口，由客户端配置决定。

## 开始使用

在仓库根目录使用 Node.js 24 或更高版本和 pnpm 10.33.2 安装依赖。帮助命令可离线运行。查询实际交付时，先配置具有读取权限的 GitHub CLI 身份。

```sh
pnpm install --frozen-lockfile
pnpm rules --help
pnpm --silent rules status openai --json
```

| 命令 | 用途 |
| --- | --- |
| `pnpm rules status [id]` | 查看当前交付、auto/pinned 状态和可选版本 |
| `pnpm rules sync` | 按当前正式 YAML 同步新增、换源、删除和自动更新 |
| `pnpm rules pin <id> <version>` | 交付一个可选版本，暂停该集的自动更新 |
| `pnpm rules resume <id>` | 恢复自动更新，立即检查当前来源 |
| `pnpm rules cleanup` | 按保留期清理历史，保护当前交付和 pin 目标 |

四个写入命令均支持 `--dry-run`。生产更新和清理分别受 `RULE_UPDATE_ENABLED`、`RULE_CLEANUP_ENABLED` 控制，结果 `disabled` 表示本次未应用。原生构建与加载使用 sing-box 1.14.4，输出 Source Format v4。

## 按任务查阅

- [声明规则来源和发布路径](docs/rule-sources.md) · [YAML Schema](config/rulesets.schema.json)
- [运行命令、调用 Node API 与恢复失败操作](docs/operations.md) · [操作与状态字段](contracts/rules-operations.md)
- [设置定时同步、手工 Actions 和失败通知](docs/automation.md)
- [查找稳定地址、核对交付文件与客户端缓存](docs/subscriptions.md) · [产物与订阅契约](contracts/README.md)
- [运行本地和隔离验证](docs/validation.md) · [v4 首次切换记录](docs/verification/v4-cutover.md)
