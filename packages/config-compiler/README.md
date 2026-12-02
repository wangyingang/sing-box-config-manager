# Config Compiler

Config Compiler 根据 JSONC 模板、当前配置的代理节点和业务分流，生成 sing-box 客户端 JSON。例如，用户希望 GitHub 走节点 `jms-s1`，配置管理系统传入该节点的连接参数、本地 tag 和 GitHub 业务。Compiler 把业务规则插入模板开放的位置，预览会显示它匹配哪些域名、走哪个出口，以及它在整张规则表中的位置。

## 安装与检查

本包供 pnpm 工作区内的应用使用，依赖项可写 `"@sing-box-config-manager/config-compiler": "workspace:*"`。使用 Node.js 24 或以上版本，在仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm --filter @sing-box-config-manager/config-compiler build
pnpm --filter @sing-box-config-manager/config-compiler test:public
```

## 如何调用

1. 用 `inspectTemplate(jsonc)` 列出可追加成员的组、需要用户选择的出口和业务插入位置。此时只需模板原文。
2. 用 `expandTemplate(input)` 传入模板、目标平台、完整版本号及对应 Schema，并加上用户选好的节点与业务。返回值的 `preview` 按最终顺序列出 DNS 和 Route 规则，`diagnostics` 标明需要修正的位置。
3. 需要解释规则时，调用同一结果的 `analyzeDns()` 或 `analyzeRoute()`。通过业务和 Schema 校验后，可直接调用 `exportConfig()` 取得 JSON 和完整版本号。输入变化后重新展开。

配置管理系统负责获取节点参数和 Schema，以及把导出的文件交给设备。Compiler 在内存中完成上述操作，可以离线使用。[读取、预览与导出的完整示例](docs/jsonc-api.md)

## 按任务查阅

| 你要做什么 | 文档 |
| --- | --- |
| 编写模板，决定哪些位置向用户开放 | [模板示例与九个标记](docs/template-authoring.md) |
| 接入节点、DNS 服务器、用户业务、平台预设或规则集 | [展开输入示例](docs/business-rules.md) |
| 判断前序规则是否覆盖某项业务，了解推演能确定的结果 | [DNS 与 Route 推演结果](docs/rule-analysis.md) |
| 维护早期调用方或核查迁移证据 | [旧接口](docs/legacy-recipe.md) · [旧发布工具](docs/legacy-publication.md) · [样本迁移记录](docs/verification/recipe-migration.md) |
