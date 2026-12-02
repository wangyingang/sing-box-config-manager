# 填写节点、业务和规则集

以下片段展示 `expandTemplate()` 的输入。`jsonc` 是已选模板原文，`schemaDocument` 是调用方取得的目标版本 Schema。一份配置内的节点、代理组、DNS 服务器和规则集通过本地 tag 相互引用。读取模板及查看展开结果的方法见 [JSONC 调用接口](jsonc-api.md)。

## 加入出站和填写必选出口

使用 [模板编写指南中的示例](template-authoring.md#一份模板从原文到结果) 并选择 macOS 独立版时，可以这样提供出站。

```ts
const expansion = expandTemplate({
  template: jsonc,
  platform: 'macos-standalone',
  target: { version: '1.14.4', schema: schemaDocument },
  userOutbounds: [
    { type: 'socks', tag: 'jms-s1', server: '192.0.2.7', server_port: 1080 },
  ],
  outboundMemberAppends: { auto: ['jms-s1'] },
  outboundSelections: { 'model-egress': 'jms-s1' },
});
```

- `userOutbounds` 接受带本地 tag 的当前节点参数和完整代理组，按数组顺序追加到模板出站之后。节点参数更新后，沿用本地 tag 即可保留原组成员和出口选择。
- `outboundMemberAppends` 以模板组 tag 为键，按给定顺序追加成员并去重，保留模板成员顺序和默认选择。
- `outboundSelections` 以 `@require-outbound` 的名字为键。同名的生效引用共用一次显式选择。可从 `preview.requiredOutbounds` 查看选择及各处原文位置，尚未选择时 `selectedTag` 为 `null`。选择后，在 Route 规则预览中可看到实际出口 tag。
- `preview.outbounds` 提供展开后的有序出站定义，包含输入的连接参数。`preview.defaultOutbound` 提供 `route.final` 或首个配置出站的实际 tag，两者都未设置时为 `null`。组可通往直连时，诊断显示一条具体路径，其他校验通过后仍可导出。

## 加入 DNS 服务器并检查依赖

`expandTemplate` 的 `userDnsServers` 接受带本地 tag 的完整 DNS 服务器定义。Compiler 按给定顺序追加到 `dns.servers`，保留模板已有的服务器顺序、`dns.final` 和 DNS 规则。模板未指定服务器时，追加用户定义会显式保留 sing-box 原有的本地 DNS 默认值。规则可按 tag 复用同一服务器。即使没有规则引用，服务器也会保留在 `preview.dnsServers` 和通过校验的导出配置中。

Compiler 使用展开后的服务器解析引用、出站和组成员检查 DNS 依赖。即使默认成员 A 使用 IP 建连，只要选择 B 时会形成循环，`diagnostics` 就会返回 `DNS_DEPENDENCY_CYCLE`，列出触发的组成员、依赖路径和相应字段位置，并阻止导出。修正引用后可重新展开并直接导出。检查在内存中完成，无需发起查询或运行 sing-box。

## 按业务顺序插入 DNS 和 Route

模板可以分别在 `dns.rules` 和 `route.rules` 中标记 `@user-dns-rules` 和 `@user-route-rules`。通过 `expandTemplate` 的 `businesses` 传入有序的 `TemplateBusiness[]`。例如，模板提供 `dns-proxy`，本次出站包含 `jms-s1` 时，可以传入：

```ts
import type { TemplateBusiness } from '@sing-box-config-manager/config-compiler';

const businesses: TemplateBusiness[] = [{
  id: 'github',
  dns: {
    domains: [{ value: 'github.com' }],
    action: { type: 'route', server: 'dns-proxy' },
  },
  route: {
    domains: [{ value: 'github.com' }],
    action: { type: 'route', outbound: 'jms-s1' },
  },
}];
```

- 每项业务提供一个 `route`，可选填 `dns`。将 `enabled` 设为 `false` 会跳过整项业务。两侧分别填写至少一个匹配条件。评估到达该业务规则时，任一条件命中即可应用该侧动作。域名的 `match` 支持 `domain`、`domain_suffix`（默认）和使用 RE2 语法的 `domain_regex`。Route 的 `destinationIPs` 接受 IPv4、IPv6 和 CIDR。
- Route 的 `outbound` 选择实际节点、代理组或模板直连出站的 tag。DNS 的 `server` 选择实际 DNS 服务器的 tag。两侧都可用 `{ type: 'reject' }`。
- 业务规则的 `source` 提供 `id`、输入 `path` 和存在时的模板标记位置 `insertion`。错误诊断通过 `business` 提供同一来源。没有插入标记时，对应业务显示在该侧固定规则之后并阻止导出。其余错误业务保留在标记处，修正输入后可重新展开并直接导出。

## 选择平台预设

可用 `route.preset` 传入平台预设的当前内容。例如，给 Android 应用选择一个已有的代理出站：

```ts
const business: TemplateBusiness = {
  id: 'chat',
  route: {
    preset: {
      name: '聊天应用',
      platforms: ['android'],
      conditions: { package_name: ['example.chat'] },
    },
    action: { type: 'route', outbound: 'jms-s1' },
  },
};
```

一份预设提供一套原生应用匹配条件，支持 `process_name`、`process_path`、`process_path_regex`、`package_name` 和 `package_name_regex`。预设条件保留 sing-box 原有的组合语义，与集合、自填 Route 域名和目标 IP 按任一命中组合。DNS 条件仍独立填写。

切换到不支持预设的平台后，该业务保留在预览原位置。诊断提供业务、预设名称及目标平台，导出失败。调用方可传入 `enabled: false`，跳过该业务的 DNS 和 Route 规则。切回适用平台后，调用方可以使用原有条件、出口和顺序显式恢复。

## 填写并引用内联规则集

在 `inlineRuleSetValues` 中按模板集合 tag 填写开放项。如果模板为 `office-domains` 标注了 `@user-values domain`，可以传入以下输入。带 `@user-values ip` 的集合使用 `destinationIPs`，接受单个 IPv4、IPv6 或 CIDR。

```ts
const expansion = expandTemplate({
  template: jsonc,
  platform: 'macos-standalone',
  target: { version: '1.14.4', schema: schemaDocument },
  inlineRuleSetValues: {
    'office-domains': { domains: [{ value: 'team.example' }] },
  },
  userInlineRuleSets: [
    { type: 'inline', tag: 'work-sites', rules: [{ domain_suffix: ['work.example'] }] },
  ],
  businesses: [{
    id: 'work',
    dns: { ruleSets: ['office-domains', 'work-sites'], action: { type: 'route', server: 'dns-local' } },
    route: { ruleSets: ['work-sites'], action: { type: 'route', outbound: 'direct' } },
  }],
});
```

- 编译只替换标记所在的占位规则。清空输入后恢复占位，其他固定条目保留。换模板后，仍有内容但当前模板未开放的 tag 会阻止导出，诊断指向原填写项。把内容移入合适的集合，或明确删除后重新展开。
- 业务的 `dns.ruleSets` 和 `route.ruleSets` 都按 tag 引用内联集合，包含模板的固定集合和用户自建集合。集合、自填域名及 Route 目标 IP 任一匹配即可应用业务动作。请求 DNS 只能引用纯域名集合。集合加入 IP 后，DNS 业务在原插入位置仍可预览，诊断列出业务和集合。
- 用户自建集合的原生正则及 IP 匹配项会在导出前校验。无效值的诊断指向 `userInlineRuleSets` 中的对应字段，包括逻辑子规则内的值。
- 业务引用带 `@platforms` 声明的模板集合时，目标平台必须在声明范围内。跨平台打开草稿时，预览仍显示这项业务，诊断指出集合与目标平台。
- `preview.inlineRuleSets` 提供展开后仍被引用的内联集合定义。多个业务仍引用同一 tag，修改定义一次即可更新所有引用。上面的动作要求模板已有 `dns-local` DNS 服务器及 `direct` 直连出站。

## 选择公共规则集

调用方通过 `expandTemplate()` 的 `publicRuleSets` 参数传入目录。每项提供唯一 `id`、候选本地 `tag`、稳定 SRS `url` 和 `usage`（`domain`、`ip` 或 `mixed`）。可用 `platforms` 限定适用平台。同一地址的目录条目应提供一致的匹配用途。业务用 `dns.publicRuleSets` 或 `route.publicRuleSets` 选择目录 ID：

```ts
import type { TemplateBusiness, TemplatePublicRuleSet } from '@sing-box-config-manager/config-compiler';

const publicRuleSets: TemplatePublicRuleSet[] = [{
  id: 'catalog-github',
  tag: 'github',
  url: 'https://rules.example/stable/github.srs',
  usage: 'domain',
}];

const businesses: TemplateBusiness[] = [{
  id: 'github',
  dns: { publicRuleSets: ['catalog-github'], action: { type: 'route', server: 'dns-proxy' } },
  route: { publicRuleSets: ['catalog-github'], action: { type: 'route', outbound: 'jms-s1' } },
}];
```

- 模板固定规则按本地 tag 引用 `route.rule_set` 中显式声明的集合。对于从目录选用的同一稳定 SRS 地址，Compiler 复用模板本地 tag 和已有下载设置。模板没有声明时，按首个生效选择的 tag 生成一份远程声明。
- DNS 请求分流可以组合多个纯域名规则集和自填域名，任一项命中即可采用该业务的 DNS 动作。Route 支持 IP 集和混合集。模板 DNS 规则含 `match_response` 时，也可使用 IP 集匹配响应地址。
- 模板用不同本地 tag 声明同一稳定 SRS 地址时，如果下载设置相同，且两份声明都适用于当前目标平台，Compiler 会合并它们，保留其中一个原有 tag，并让各规则引用保留下来的声明，不改变规则顺序和动作。
- Compiler 根据生效规则和 TUN 的 `route_address_set`、`route_exclude_address_set` 引用决定保留的声明。不同声明占用同一 tag 且都被引用时，诊断列出保留两份声明的规则或业务，并阻止导出。

## 为公共规则集选择下载客户端

调用方为每个稳定 SRS 地址保存一次选择，再传给 `expandTemplate`。多条 DNS、Route 业务可以共用该声明：

```ts
const expansion = expandTemplate({
  template: jsonc,
  platform: 'macos-standalone',
  target: { version: '1.14.4', schema: schemaDocument },
  publicRuleSets,
  businesses,
  userHttpClients: [{ tag: 'downloads' }],
  ruleSetHttpClientSelections: { 'https://rules.example/stable/github.srs': 'downloads' },
});
```

- 模板已指定声明的 `http_client` 时沿用模板设置。若旧选择与模板指定的客户端冲突，预览仍可查看，诊断指出声明和两项选择。用户确认采用模板设置后，调用方移除对应地址的选择并重新展开。其他校验通过后即可导出。
- 模板未指定时，使用调用方为该地址选择的客户端。没有该选择时，声明继承模板的 `route.default_http_client`。两者均缺失时，诊断提示选择已有客户端或先创建一个。
- `userHttpClients` 接受带本地 tag 的完整 sing-box 客户端定义，按输入顺序追加到顶层 `http_clients`。即使当前没有声明引用，Compiler 也会校验并保留这些定义。

## 按本次请求生成 ECS 二次查询

- 在 `expandTemplate` 的 `settings.ecsEnabled` 传入用户的开关，在 `trustedEcsSubnet` 传入本次已核验的中国公网 IPv4 `/24` 网络地址。查不到可信网段时传 `null`。调用方负责核验请求来源、地址是否为公网及其归属。
- ECS 已启用、网段可用且两条 `@with-ecs` 规则均适用于目标平台时，预览和导出保留整对规则。Compiler 只在二次 `evaluate` 上写入 `client_subnet`，同时移除该规则上与之冲突的 `remove_client_subnet: true`。
- ECS 关闭、网段缺失或配对规则不适用于目标平台时，预览和导出省略整对规则。保留模板的首次查询、响应和回退，也保留其余规则原有的 `remove_client_subnet` 选择。
- DNS 业务指定服务器时，可在 `businesses[].dns.action` 设置 `removeClientSubnet: true` 移除请求自带的 ECS。省略或设为 `false` 时，预览和导出省略 `remove_client_subnet`。这个选择独立于本次是否生成 ECS 二次查询。
- `inspectTemplate` 会报告固定 ECS 网段的字段路径和行列。用户出站和新增 DNS 服务器也不能通过域名解析设置提供固定网段。移除二次查询后，其他保留规则若仍引用已移除的响应，Compiler 会在引用位置报告错误并阻止导出。标记和查询顺序参见[模板作者指南](template-authoring.md#ecs-的两条标记怎样配合)。
