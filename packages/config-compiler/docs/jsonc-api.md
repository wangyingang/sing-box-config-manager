# 读取、预览与导出 JSONC 配置

配置管理系统可以先读取模板，让用户填写开放项。生成时再传入完整的业务选择、当前节点参数、目标平台和目标 Schema。核心包可在 Node 或浏览器中使用，所有输入都在内存中处理。

## 读取 JSONC 模板开放项

`inspectTemplate(source)` 接收原生 sing-box JSONC 字符串，可以在收集用户节点、出口选择和业务之前调用。

- `platforms` 为 `null` 时，模板适用于任意目标平台。两个平台标记都接受以空白或逗号分隔的公开平台 ID，拼写错误会定位到相应标记行。
- `proxyGroups` 列出模板的 `selector`、`urltest` 及成员追加权限。`inlineRuleSets` 列出开放填写的内联集合和 `domain` 或 `ip` 用途。
- `dnsRules` 和 `routeRules` 为 `null` 时，该规则数组未开放业务插入。开放时，`index` 是标记前已有的模板规则数。
- `requiredOutbounds` 按字段值归并待填项。每处引用有字段位置及适用平台。位于 Route 规则或规则集声明内的引用继承该对象的 `@platforms`，并与文件头的适用平台取交集。`null` 表示没有平台限制，空数组表示该引用在声明范围内不会生效。
- `platformRestrictions` 列出规则和规则集上的平台声明，`ecsRules` 给出成对标记的 DNS 规则位置。

标记采用独占一行的 `//` 注释。位置包含 JSON Pointer 和从 1 开始的行列，重复字段或标记的诊断还包含首次位置 `first`。读取只需要 JSONC 原文，可离线执行。标记的放置方式与完整模板见[模板编写指南](template-authoring.md)。

## 预览并导出 JSONC 模板

包导出的 `TARGET_PLATFORMS` 提供 `windows`、`macos-standalone`、`macos-appstore`、`ios` 和 `android`。调用方可用 `TargetPlatform` 标记选择值，也可把 `inspectTemplate` 返回的平台值直接交给 `expandTemplate`。

完成[模块构建](../README.md#安装与检查)后，在 `packages/config-compiler/` 下将以下示例保存为 `example.mjs`，执行 `node example.mjs`。它使用仓库里的 1.14.4 Schema，在模板预留的位置加入“GitHub 走 jms-s1”这条规则。

```js
import schemaDocument from './schemas/sing-box-1.14.4.json' with { type: 'json' };
import { inspectTemplate, expandTemplate } from '@sing-box-config-manager/config-compiler';

const jsonc = `// @sing-box-version 1.14
{
  "route": {
    "rules": [
      // @user-route-rules
    ],
    // @require-outbound
    "final": "default-proxy"
  }
}`;
const result = inspectTemplate(jsonc);
if (result.ok) {
  console.log(result.value.versionLine); // "1.14"
  console.log(result.value.routeRules?.index); // 0
  console.log(result.value.requiredOutbounds[0].name); // "default-proxy"
}

const expansion = expandTemplate({
  template: jsonc,
  platform: 'windows',
  settings: { logLevel: 'info' },
  target: { version: '1.14.4', schema: schemaDocument },
  userOutbounds: [
    { type: 'socks', tag: 'jms-s1', server: '192.0.2.7', server_port: 1080 },
  ],
  outboundSelections: { 'default-proxy': 'jms-s1' },
  businesses: [{
    id: 'github',
    route: { domains: [{ value: 'github.com' }], action: { type: 'route', outbound: 'jms-s1' } },
  }],
});
const { route } = expansion.preview;
console.log(route[0].action); // { action: 'route', outbound: 'jms-s1' }
const exported = expansion.exportConfig();
if (exported.ok) {
  console.log(exported.value.version, exported.value.json);
} else {
  console.log(exported.diagnostics);
}
```

- `target` 由调用方提供完整版本号和对应的、引用齐全的 JSON Schema（Draft 2020-12）对象。Compiler 校对模板的 major.minor 版本线，可使用预发布版本，校验在内存中完成。
- `preview.dns` 和 `preview.route` 按展开顺序提供规则的匹配条件、动作和来源。目标 Schema 中的 sing-box 动作定义也用于识别模板规则的动作参数。一次展开可直接导出。修改输入后重新调用 `expandTemplate`。
- `settings.logLevel` 有值时只覆盖 `log.level`。省略该值时跟随模板默认值。配置中的设备证书路径保留原样。
- 校验错误阻止导出。Schema 诊断的 `path` 指向候选 JSON，存在原文对应位置时同时提供行列。
- `inspectTemplate` 检查每个适用平台会保留的模板规则，定位不兼容字段和平台。适用性未知的字段会收到提示。`expandTemplate` 检查当前平台保留的规则。目标 Schema 接受但适用性未知的字段原样保留并提示。目标平台超出 `@template-platforms` 时仍可预览，导出会报告错误。

配置选择发生变化时，重新调用 `expandTemplate()`。同一份展开结果可以多次读取预览、按需推演或导出。[填写节点和业务](business-rules.md) · [读懂推演结果](rule-analysis.md)
