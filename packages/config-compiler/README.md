# Config Compiler

假设用户想让 GitHub 走节点 `jms-s1`。配置管理系统负责取得这个节点最新的连接参数。接下来，它可以通过 `@sing-box-config-manager/config-compiler` 完成三步。

1. 用户选模板时，调用 `inspectTemplate()`，只传入 JSONC 原文。结果会列出哪些代理组允许添加成员，以及哪些出口需要用户选择。[读取模板示例](#读取-jsonc-模板开放项)
2. 用户选好节点、排好业务顺序后，调用 `expandTemplate()`。传入模板、节点参数和本地 tag、业务策略、目标平台，以及 sing-box 的完整版本号和对应的 Schema。从 `preview` 可以看到 GitHub 规则排在什么位置，使用哪个出口。[预览与导出示例](#预览并导出-jsonc-模板)
3. 如果想知道前面有没有规则先接管 GitHub 流量，调用 `analyzeRoute()`。要检查 DNS 查询会交给哪台服务器，调用 `analyzeDns()`。这两项检查都可选。业务校验和 Schema 校验通过后，调用 `exportConfig()` 即可取回 JSON 和实际使用的版本号。

维护旧版 Recipe 时，参阅[从配置选择到完整配置](#从配置选择到完整配置)。旧发布工具通过 Node 的 `/publisher` 调用 `sing-box check` 并写入本地文件，见[配置发布及失败后的状态](#配置发布及失败后的状态)。

构建 Compiler 后，在仓库根目录运行 `pnpm --filter @sing-box-config-manager/config-compiler test:public`，即可离线验证上述公开接口。

## 读取 JSONC 模板开放项

`inspectTemplate(source)` 接收原生 sing-box JSONC 字符串，可以在收集用户节点、出口选择和业务之前调用。

```ts
import { inspectTemplate } from '@sing-box-config-manager/config-compiler';

const result = inspectTemplate(`// @sing-box-version 1.15
{
  "route": {
    "rules": [
      // @user-route-rules
    ],
    // @require-outbound
    "final": "default-proxy"
  }
}`);
if (result.ok) {
  console.log(result.value.versionLine); // "1.15"
  console.log(result.value.routeRules?.index); // 0
  console.log(result.value.requiredOutbounds[0].name); // "default-proxy"
}
```

- `platforms` 为 `null` 时，模板适用于任意目标平台。两个平台标记都接受以空白或逗号分隔的公开平台 ID，拼写错误会定位到相应标记行。
- `proxyGroups` 列出模板的 `selector`、`urltest` 及成员追加权限。`inlineRuleSets` 列出开放填写的内联集合和 `domain` 或 `ip` 用途。
- `dnsRules` 和 `routeRules` 为 `null` 时，该规则数组未开放业务插入。开放时，`index` 是标记前已有的模板规则数。
- `requiredOutbounds` 按字段值归并待填项。每处引用有字段位置及适用平台。位于 Route 规则或规则集声明内的引用继承该对象的 `@platforms`，并与文件头的适用平台取交集。`null` 表示没有平台限制，空数组表示该引用在声明范围内不会生效。
- `platformRestrictions` 列出规则和规则集上的平台声明，`ecsRules` 给出成对标记的 DNS 规则位置。

标记采用独占一行的 `//` 注释。位置包含 JSON Pointer 和从 1 开始的行列，重复字段或标记的诊断还包含首次位置 `first`。读取只需要 JSONC 原文，可离线执行。标记位置和语义见[模板作者开放什么](../../docs/architecture/config-compiler-redesign-stage-2.md#模板作者开放什么)。

## 预览并导出 JSONC 模板

包导出的 `TARGET_PLATFORMS` 提供 `windows`、`macos-standalone`、`macos-appstore`、`ios` 和 `android`。调用方可用 `TargetPlatform` 标记选择值，也可把 `inspectTemplate` 返回的平台值直接交给 `expandTemplate`。

```ts
import { expandTemplate } from '@sing-box-config-manager/config-compiler';

const expansion = expandTemplate({
  template: jsonc,
  platform: 'windows',
  settings: { logLevel: 'info' },
  target: { version: '1.14.4', schema: schemaDocument },
});
const { dns, route } = expansion.preview;
const result = expansion.exportConfig();
// result.ok 时读取 result.value.json 和 result.value.version。
```

- `target` 由调用方提供完整版本号和对应的、引用齐全的 JSON Schema（Draft 2020-12）对象。Compiler 校对模板的 major.minor 版本线，可使用预发布版本，校验在内存中完成。
- `preview.dns` 和 `preview.route` 按展开顺序提供规则的匹配条件、动作和来源。目标 Schema 中的 sing-box 动作定义也用于识别模板规则的动作参数。一次展开可直接导出。修改输入后重新调用 `expandTemplate`。
- `settings.logLevel` 有值时只覆盖 `log.level`。省略该值时跟随模板默认值。配置中的设备证书路径保留原样。
- 校验错误阻止导出。Schema 诊断的 `path` 指向候选 JSON，存在原文对应位置时同时提供行列。
- `inspectTemplate` 检查每个适用平台会保留的模板规则，定位不兼容字段和平台。适用性未知的字段会收到提示。`expandTemplate` 检查当前平台保留的规则。目标 Schema 接受但适用性未知的字段原样保留并提示。目标平台超出 `@template-platforms` 时仍可预览，导出会报告错误。

### 检查 Route 分流

调用 `expansion.analyzeRoute()` 检查同一次展开的 Route 顺序。报告可用时，`entry` 指向首条可分析规则，规则索引从 0 开始。每项 `rules` 保留预览中的条件、动作和来源。`onMatch` 说明命中时的动作或错误，`onMiss` 指向下一条可能命中的规则或 `fallback`。`onMatch` 为 `null` 表示依据当前可比较的条件，前序规则已经排除了该命中。`fallback` 给出显式或隐式的默认出站，无法从展开结果定位时为 `null`。

- 出站分支提供本地 tag 和类型。`selector` 和 `urltest` 的实际成员由客户端决定。`hijack-dns` 把该分支交给 DNS 接管，`reject` 拒绝连接。
- `unavailableRuleSets` 列出该规则使用的远程和本地集合中缺少内容的 tag。报告根据提供的规则条件和集合引用比较匹配关系，实际集合成员仍待客户端运行时判断。
- 命中错误规则时返回原位置及诊断。命中 `unsupported` 动作时，该分支在此停止，其余分支按未命中继续。若该动作可改变后续匹配所用的信息，后续规则和覆盖结论只描述流量继续按顺序检查时的结果。
- `coverage` 指出可证明的完全或部分覆盖。`by` 指向前序规则，`business` 标识受影响的业务，`outbound` 给出业务选择的出站。对于完全被固定模板规则覆盖的业务，`reorderingCanHelp` 为 `false`。其余情况由调用方根据报告判断。

推演使用内存数据。覆盖、直连、未使用的出站及推演能力有限都允许导出，导出资格由展开时的业务和目标 Schema 校验决定。

### 加入出站和填写必选出口

对 [macOS 独立版的示例模板](docs/template-authoring.md#一份模板从原文到结果)，可以传入以下出站输入：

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

### 加入 DNS 服务器并检查依赖

`expandTemplate` 的 `userDnsServers` 接受带本地 tag 的完整 DNS 服务器定义。Compiler 按给定顺序追加到 `dns.servers`，保留模板已有的服务器顺序、`dns.final` 和 DNS 规则。模板未指定服务器时，追加用户定义会显式保留 sing-box 原有的本地 DNS 默认值。规则可按 tag 复用同一服务器。即使没有规则引用，服务器也会保留在 `preview.dnsServers` 和通过校验的导出配置中。

Compiler 使用展开后的服务器解析引用、出站和组成员检查 DNS 依赖。即使默认成员 A 使用 IP 建连，只要选择 B 时会形成循环，`diagnostics` 就会返回 `DNS_DEPENDENCY_CYCLE`，列出触发的组成员、依赖路径和相应字段位置，并阻止导出。修正引用后可重新展开并直接导出。检查在内存中完成，无需发起查询或运行 sing-box。
### 按业务顺序插入 DNS 和 Route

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

### 选择平台预设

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

### 填写并引用内联规则集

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

### 选择公共规则集

调用方在 `expandTemplate.publicRuleSets` 传入目录。每项提供唯一 `id`、候选本地 `tag`、稳定 SRS `url` 和 `usage`（`domain`、`ip` 或 `mixed`）。可用 `platforms` 限定适用平台。同一地址的目录条目应提供一致的匹配用途。业务用 `dns.publicRuleSets` 或 `route.publicRuleSets` 选择目录 ID：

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

### 为公共规则集选择下载客户端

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

### 按本次请求生成 ECS 二次查询

- 在 `expandTemplate` 的 `settings.ecsEnabled` 传入用户的开关，在 `trustedEcsSubnet` 传入本次已核验的中国公网 IPv4 `/24` 网络地址。查不到可信网段时传 `null`。调用方负责核验请求来源、地址是否为公网及其归属。
- ECS 已启用、网段可用且两条 `@with-ecs` 规则均适用于目标平台时，预览和导出保留整对规则。Compiler 只在二次 `evaluate` 上写入 `client_subnet`，同时移除该规则上与之冲突的 `remove_client_subnet: true`。
- ECS 关闭、网段缺失或配对规则不适用于目标平台时，预览和导出省略整对规则。保留模板的首次查询、响应和回退，也保留其余规则原有的 `remove_client_subnet` 选择。
- DNS 业务指定服务器时，可在 `businesses[].dns.action` 设置 `removeClientSubnet: true` 移除请求自带的 ECS。省略或设为 `false` 时，预览和导出省略 `remove_client_subnet`。这个选择独立于本次是否生成 ECS 二次查询。
- `inspectTemplate` 会报告固定 ECS 网段的字段路径和行列。用户出站和新增 DNS 服务器也不能通过域名解析设置提供固定网段。移除二次查询后，其他保留规则若仍引用已移除的响应，Compiler 会在引用位置报告错误并阻止导出。标记和查询顺序参见[模板作者指南](docs/template-authoring.md#ecs-的两条标记怎样配合)。

### 按需推演 DNS 规则

调用 `expansion.analyzeDns()` 检查本次展开后的 DNS 规则。无需传入查询样本。报告中的 `rules` 按最终 DNS 顺序排列，并保留模板位置或业务来源。

```ts
const report = expansion.analyzeDns();
if (report.status === 'analyzed') {
  for (const { steps, outcome } of report.branches()) {
    if (outcome.kind !== 'respond') continue;
    const respond = report.rules[outcome.rule];
    const evaluate = report.rules[outcome.query.rule];
    const skipped = report.rules.slice(outcome.skipsFrom);
    console.log({ steps, respond, evaluate, skipped });
  }
}
```

- `steps` 记录分支的假设，包括原生条件是否匹配、哪条 `evaluate` 得到了可用响应。响应条件会指向对应查询的规则、服务器和 tag。是否匹配取决于请求、响应和规则集内容，检查不会发起 DNS 查询或下载规则集。
- `outcome.query` 指出 `respond` 返回哪次查询的响应。索引从 0 开始，`skipsFrom` 指向终结动作后第一个跳过的位置。模板只检查响应存在时，`NXDOMAIN` 等 RCODE 也可返回。
- `coverage` 报告可证明的完全或部分覆盖。精确域名可逐个判断。相同的域名后缀、正则表达式原文或规则集 tag 也可用来证明覆盖。例如，业务匹配一个规则集或一个额外域名，前序规则只拒绝该域名时会报告部分覆盖。若另一条前序规则也拒绝该规则集，则报告完全覆盖。`by` 列出起作用的前序终结规则在 `rules` 中的索引，`business` 标识受影响的业务，`server` 是业务选择的 DNS 服务器 tag，拒绝查询时为 `null`。完全覆盖时该业务无法选中此服务器。部分覆盖时可从分支查看其余匹配条件的去向。覆盖提示允许配置通过校验后导出。
- 命中错误规则时，`invalid-rule` 提供原诊断。命中推演尚未支持的动作或并行选项时，`unsupported` 标明能推演到的最后一条规则。两种情况下，未命中分支继续检查。目录 ID 缺失时，匹配步骤以 `unresolvedRuleSets: true` 标记无法完整展开的条件。同名规则集发生冲突时，两项引用仍可分别命中。没有有效模板预览时，`status: 'unavailable'` 提供展开诊断。
- 每次调用 `branches()` 都从第一条分支开始，调用方可逐条读取。分支较多时，可暂停迭代并在之后继续。DNS 推演独立于 Route 和导出校验。

## 从配置选择到完整配置

**Base Template（基础模板）** 提供公共资源、平台 DNS 差异和策略预设。**节点修订（NodeRevision）** 保存某个代理服务器的一版连接信息；Recipe 引用该修订，并为它分配出站 tag，即配置内引用该出站的标识；这个引用称为 **Node Binding（节点绑定）**。

**Policy Preset（策略预设）** 是模板保存的一组有序规则。Recipe 选择预设及其位置，Compiler 在该位置展开规则。管理者可整体添加、移除、移动或重复引用预设；修改内部规则需要新模板修订。**Inline Rule（内联规则）** 直接写在 Recipe 步骤中；**Inline Rule Set（内联规则集）** 只保存匹配条件，由规则引用，本身不带处理动作。

模板资源在前，Recipe 资源在后；DNS server 的顺序为模板公共项、当前 Profile 的平台项、Recipe 项。同一命名空间的重复 tag 会报错，不按 tag 合并对象。DNS 与 Route 是两个独立步骤数组，不自动排序、去重、补回已删除的预设或删除失效引用。

项目已决定使用 TypeScript Composer，也就是用 TypeScript 代码直接表达对象选择和策略顺序的配置组合器。这样可以减少围绕文件排序和数组追加的预处理；官方 `sing-box merge` 继续用于旧配置迁移对照。代价是项目需要维护支持范围、引用检查和客户端能力表，不承诺成为通用 sing-box 配置编辑器。决定及依据见 [配置组合机制的设计结论（D06）](docs/architecture/sing-box-merge-analysis.md#d06-结论)。

新增模板或节点修订不会改变已有 Recipe。让某份配置采用新修订，需要显式升级引用、创建新 Recipe 修订并重新发布。这避免公共资源更新静默改变已有配置，决策背景见 [ADR 0001](../../docs/adr/0001-shared-node-revisions.md)。

### 固定修订 Recipe 入口

核心包导出 `RecipeDocument`、`TemplateDocument`、`NodeRevision` 和
`RecipeCompileInput`。`resolveRecipe(input)` 返回 `Result<CompileInput>`；
`compileRecipe(input)` 继续调用现有 Compiler，返回 `Result<CompiledConfig>`。
两者接受未知输入并先严格校验结构，Profile 只能来自 Recipe。下面保留不含系统规则绑定的 v1 最小示例；v2 订阅示例见 [subscription-fixtures.ts](test/subscription-fixtures.ts)：

```ts
import { compileRecipe, type RecipeCompileInput } from '@sing-box-config-manager/config-compiler';

const input: RecipeCompileInput = {
  recipe: {
    schemaVersion: 1, id: 'alice', revision: '1', profile: 'macos-standalone',
    templateRef: { id: 'base', revision: '1' },
    resources: { outbounds: [{ kind: 'node', tag: 'proxy', nodeRef: { id: 'shared', revision: '1' } }] },
    dnsSteps: [], routeSteps: [],
  },
  dependencies: {
    templates: [{ schemaVersion: 1, id: 'base', revision: '1', targetVersion: '1.14.4',
      defaults: {}, resources: {}, platformDnsServers: {} }],
    nodes: [{ schemaVersion: 1, id: 'shared', revision: '1', connection: {
      type: 'shadowsocks', server: '192.0.2.1', server_port: 443,
      method: 'aes-256-gcm', password: 'synthetic-example',
    } }],
  },
  params: { ecs: null },
};
const result = compileRecipe(input);
```

依赖按 `id` 和 `revision` 精确匹配，缺失或重复返回结构化诊断，不选择最新版。
解析结果独立拥有资源，宿主负责修订不可变性、持久化和授权。
`recipeSchema`、`templateSchema`、`nodeRevisionSchema` 提供 `parse(value, path)`
结构检查入口，失败抛出带 `path` 的错误；公开类型从同一结构定义推导。

当前结构化入口支持节点绑定、Direct／Selector／URLTest 出站、mixed／TUN 入站、local／UDP／HTTPS resolver、
日志／DNS／Route 的有限默认值及四个既有 Recipe settings。
节点连接支持 VLESS（含 REALITY、uTLS、WebSocket）、Hysteria2（含内嵌证书）和
Shadowsocks。所有对象拒绝未声明字段，不接受文件路径、任意 options 或 JSON patch。
DNS／Route 的字段范围见后文；系统规则绑定按 [v2 订阅](#稳定规则订阅recipetemplate-v2) 或 [v1 固定产物](#固定规则产物) 区分。

Template 支持 `experimental.cache_file.enabled/store_dns`、
`route.default_http_client`、`resources.services` 的 API service 与 dashboard，
以及 HTTP client 的 `version`。各层均为封闭字段，Recipe 不获得通用 JSON 或 service 覆盖入口。

## 草稿与编译的边界

保存草稿允许分步编辑，但保存成功不代表配置可交付。例如，移除一个预设后，后续规则可能仍引用它定义的 DNS 响应；结构完整的草稿可以保存并带有诊断，正式编译会失败。系统不会自动恢复预设或删除依赖规则。这个边界已由 [ADR 0005](../../docs/adr/0005-structurally-valid-drafts.md) 确认。

`compileRecipe` 检查依赖、资源引用、规则用途、DNS 响应顺序、固定 Schema 和 Profile 能力。有错误时只返回诊断，不返回成功配置；正式下载必须使用编译成功结果。DNS 响应检查证明定义在引用之前，不证明每次请求都一定经过定义该响应的条件分支。

`inspectRecipeComposition` 只供预览和迁移审计，可能返回带错误候选。旧 Android 样本含桌面进程匹配条件，可保留候选用于对照，但正式编译和发布仍拒绝它，不会为通过检查而删掉原有条件。当前 Profile 能力表仅覆盖已确认的进程匹配、应用包名匹配和 DHCP DNS 限制，不等于所有客户端特性都已运行验证；详细矩阵见 [Client Profile 能力表](docs/architecture/config-composition-design.md#client-profile)。

### 草稿与编辑判定

`validateRecipeDraft(unknown)` 仅验证 Recipe 结构，返回 `Result<RecipeDocument>`。
成功值拥有独立数据副本；缺少必填字段、错误类型或未开放字段返回 `STRUCTURE_INVALID`。
缺失固定依赖、悬空出站引用等语义问题不属于结构错误。结构检查成功本身也不代表获准保存，还需下面的编辑判定和宿主授权。

`decideRecipeEdit(unknown)` 接受 `RecipeEditInput`，返回 `EditDecision<RecipeDocument>`：

```ts
const decision = decideRecipeEdit({
  previous: trustedPrevious, // 由宿主按候选 ID 加载；全新 ID 才能使用 null
  candidate: candidateRecipe,
  dependencies: fixedDependencies,
  params: { ecs: null },
  nodes: [{ id: 'shared', archived: true }], // 宿主提供当前归档状态
});
if (decision.allowed) {
  // decision.value 是独立的可保存草稿；diagnostics 仍可能含 error。
  // 宿主负责授权、持久化及并发一致性。
}
```

`reasons` 是阻止保存的结构或编辑约束，`diagnostics` 是调用正式编译获得的语义诊断。
`allowed: true` 不代表可以下载或发布；语义错误仍会使 `compileRecipe` 失败。
结构不完整时直接拒绝，无法执行后续语义诊断。编辑输入也拒绝额外 Profile 覆盖字段。

同一 Recipe ID 的 Profile 固定；修改内容必须使用新 revision，原样重试允许。
换 Profile 需要全新 ID，并重新校验。复制时可以提供源 Recipe 作为 `previous`，
但不同 ID 不继承已有绑定资格；宿主必须确认目标 ID 确实尚不存在。
同一身份的归档绑定按 `tag + nodeRef.id + nodeRef.revision` 保留，允许正常编辑、
重排或移除。新增、重复添加、改 tag、升级归档修订以及复制到新 Recipe 都是新增绑定，
返回 `NODE_ARCHIVED`。候选绑定缺少唯一宿主节点状态时返回 `NODE_STATE_INVALID`，
即使固定修订缺失也不能绕过归档检查。编译和发布不读取归档状态，已有固定绑定继续可用。归档不撤销设备已经下载的配置。

`decideNodeRevisionDeletion(unknown)` 接受 `NodeRevisionDeletionInput`：
`{ nodeRef: { id, revision }, references: { recipeRevisions, publications } }`。
两个引用标志均为显式 boolean，由宿主针对该固定修订查询；任何一个为 true 都拒绝删除。
成功值是独立的节点修订引用。本函数不扫描引用、不执行删除、不保证事务完整性。
这些纯判定不执行身份认证；宿主不能直接信任来自编辑请求的先前状态或引用标志。

## 配置发布及失败后的状态

编译成功只说明配置通过 Compiler 的检查。发布还要求可信执行器对启用 ECS（DNS 查询携带的客户端网段）和关闭 ECS 两种输出分别执行真实 `sing-box check`。Node 执行器核对 binary 为 1.14.4、Schema 摘要与仓库记录一致，再在权限受限的隔离临时目录中运行检查，每个子命令超时为 30 秒，最后清理目录。

检查不会启动客户端，不能证明代理可连接、远程规则已下载或设备实际运行正常。原生 check 也不覆盖全部引用和平台限制，因此仍需 Compiler 的检查；相关反例见 [merge 审计](docs/architecture/sing-box-merge-analysis.md#调用链与边界)。

两个变体通过后，生成 **Publication（配置发布快照）**。快照保存关闭 ECS 的完整配置和校验证据，不把校验样本网段作为 ECS 地址写入持久快照。输入在异步检查前固定，检查器取得独立副本，调用方或检查器后续修改不会改变待发布内容。

本地 `publishRecipe` 先写入权限为 0600 的 `releases/<digest>.json`，再用同目录临时文件 rename 切换 `current.json`。编译或原生检查失败返回失败结果，不进入指针切换；文件 I/O 失败可能抛出异常。在指针切换前失败时旧指针保留，但可能留下未激活的 release 文件。旧 release 保留，可信本地调用方可重新选择仍通过当前快照校验的旧版本。

该适配器提供单机文件系统中的原子可见性，不承诺断电持久性、多发布者冲突控制或线上数据库事务。调用方需同时处理失败结果和 I/O 异常。发布快照和 checker 必须来自可信路径，摘要不替代鉴权，也不能把客户端上传的“已校验快照”直接交给 `commitPublication`。

### Recipe 发布入口

```ts
import { compileRecipe, inspectRecipeComposition, prepareRecipePublication,
  renderSubscription } from '@sing-box-config-manager/config-compiler';
import { publishRecipe } from '@sing-box-config-manager/config-compiler/publisher';

// fixedInput 是可信宿主加载的 Recipe、固定 Template/NodeRevision，
// Recipe v2 的稳定绑定使用 Rule Subscription v2，Recipe v1 的固定绑定使用 Artifact Manifest v2。
const compiled = compileRecipe(fixedInput);
const prepared = await prepareRecipePublication(fixedInput, trustedNativeChecker);
const published = await publishRecipe(fixedInput, {
  binary: '/absolute/path/to/sing-box', directory: '/private/publications/example',
});
if (published.ok) {
  const subscription = await renderSubscription(published.value, { ecs: null });
}
```

`prepareRecipePublication` 先执行严格 Recipe 编译，再复用 `preparePublication`；
`publishRecipe` 复用既有本地发布适配器。启用与关闭 ECS 两种输出都必须通过真实 check。
ECS 校验参数和订阅时允许的修改见 [ECS 与订阅渲染](#ecs-与订阅渲染)。

发布快照包含已解析编译输入的 `inputHash`，Recipe 发布另有可选字段 `body.recipeSource`。
其 `inputHash` 包含完整 Recipe（含步骤 ID）、选中的固定模板、节点、Manifest 或订阅契约及生成参数；
同时保存 Recipe、模板、节点修订、所选固定产物摘要或订阅契约，供宿主审计与修订保留。
这些记录参与最终发布 ID。未引用的节点最新版或模板候选不改变发布；
检查期间的调用方修改不影响快照。`compile(input)` 和 `preparePublication(input, check)` 继续接受 `CompileInput`，既有发布快照格式仍兼容。
记录中的摘要提供完整性绑定，不提供授权或远程内容证明。

## 稳定规则订阅（Recipe／Template v2）

系统规则用于描述“哪些域名或地址属于这个集合”，匹配后如何处理由 DNS 或 Route 策略决定。当前 v2 选择稳定订阅入口，跟随 Pipeline 已激活的规则版本。Pipeline 激活新规则后，客户端按 sing-box 原生远程规则机制更新，无需修改 Recipe 或重新发布配置。

这是 [ADR 0006](../../docs/adr/0006-follow-active-rule-subscriptions.md) 已确认的行为：配置快照固定规则订阅契约，不固定客户端以后加载的规则字节。规则发布、激活和客户端恢复的边界见 [Pipeline README](../rule-set-pipeline/README.md)；配置发布成功不证明客户端已加载某个规则版本。

[工单 #17](https://github.com/wangyingang/sing-box-config-manager/issues/17) 新增显式
`schemaVersion: 2`。Recipe 与所选 Template 必须同版；系统规则绑定只选择
`subscriptionRef: { systemRuleSetId, usage }` 或 `{ systemRuleSetId, usages }`，
保留本地 `tag` 与可选 `httpClient`。多个用途共用一个 tag 时，必须引用同一个 sing-box 二进制规则文件（SRS）入口。
不接受固定规则产物版本、任意 URL、摘要、格式或能力覆盖。

可信宿主在 `dependencies.subscriptions` 中提供 Rule Subscription v2。宿主为每个可用用途声明稳定地址和所需客户端能力。Pipeline 交付记录中的 `subscription.schemaVersion: 3` 提供 JSON 和 SRS 地址，用途声明由宿主补充。[Compiler 订阅输入](contracts/rule-subscription-v2.md) · [Pipeline 交付记录](../rule-set-pipeline/contracts/README.md)
导出 `RuleSubscription`、`ruleSubscriptionSchema`；已解析 `CompileInput`
与编译输出使用独立 `subscriptions` 字段，稳定入口不转换成带伪造摘要的 `RuleArtifact`。
Compiler 仍为纯函数，默认生成 binary SRS 远程配置，保留用途、响应上下文、
资源引用和固定 Profile 检查。不会下载规则、调用 Pipeline 或统一注入更新周期／缓存。

`compileRecipe`、`resolveRecipe`、草稿／编辑入口、`prepareRecipePublication` 和
Node 端 `publishRecipe` 同时支持 Recipe／Template v1 和 v2。发布继续执行两种 ECS 原生配置检查；
快照的 `compiled.subscriptions` 和 `recipeSource.subscriptions` 固定契约，
现有 `checks` 保存配置校验摘要。它们不承诺以后稳定入口的内容摘要。
未引用的契约不会进入发布身份；异步检查期间的外部修改不会改变快照。

旧 `schemaVersion: 1` 继续使用下述固定 Manifest 绑定，保留原验收含义；
v2 不接受该绑定。迁移需要新 Recipe／Template 修订、显式改绑和重新发布。
节点、模板和 Client Profile 的固定引用规则不变。

在三集示例中，宿主为 `openai`、`anthropic` 和 `google-deepmind` 声明 Route 和 DNS Query。
双栈客户端测试为 `china-ips` 声明 Route 和 DNS Response。需要在两个位置使用同一个 `china-ips` tag 时，
绑定可写为 `subscriptionRef: { systemRuleSetId: 'china-ips', usages: ['route', 'dns-response'] }`。
两种用途共用稳定 SRS，DNS 响应匹配仍须引用已经执行 `evaluate` 的响应。
在这份声明下，绑定 `china-ips` 的 `dns-query` 会导致编译失败。参见 [三集可编译示例](examples/three-rule-subscriptions-v2.json)
和 [双栈客户端集成测试](../rule-set-pipeline/test/integration/rules-cidr-client.test.ts)。
单集订阅的初次交付范围见 [#17 验证记录](docs/verification/issue-17.md)。

### 固定规则产物

`dependencies.manifests` 接受可信宿主提供的 Artifact Manifest v2，供 Recipe／Template v1 按修订绑定固定产物。当前 Pipeline 候选使用 Manifest v3。[Compiler 固定产物输入](../rule-set-pipeline/contracts/artifact-manifest-v2.md) · [Pipeline 候选清单](../rule-set-pipeline/contracts/README.md)
核心入口导出 `ArtifactManifest` 和 `artifactManifestSchema`。依赖可省略。JSON 条目需要正整数 `termCount`，SRS 条目只提供格式、地址、字节元数据和能力。
Recipe 和 Template 的 `resources.ruleSets` 支持
`{ kind: 'curated', tag, artifactRef: { id, revision, usage }, httpClient? }`。
用途仅开放 `route`、`dns-query`、`dns-response`，在每个实际消费位置检查，
包括预设及逻辑子规则。用户不能提交 URL、路径、摘要或能力声明。

解析检查精确修订、用途可用性、非空投影、已知格式／能力及 Recipe 固定 Profile，
将清单转换为 `CompileInput` 使用的 `RuleArtifact` 和绑定。多个本地 tag／用途可以共享一份物理产物。
DNS 响应用途要求当前匹配对象引用此前已 evaluate 的响应；
具名和无 tag 响应分别验证，不能将目标 IP 投影改作 source IP。
消费位置错误携带稳定 step、预设及最终输出位置诊断。

此入口是纯内存适配器，不读取 Pipeline 或远程文件。
Manifest 地址、摘要和能力声明的真实性由可信接入方验证，
合成样本和真实 binary check 均不能替代远程内容验收。

同一规则集本地 tag 若需用于多个消费位置，可显式使用
`artifactRef: { id, revision, usages: ['route', 'dns-query'] }`；
`usage` 单用途写法继续有效，两者不能混用。`usages` 必须非空、无重复，
每个声明仍须属于固定 Manifest 的用途投影，每个消费位置分别检查。

## ECS 与订阅渲染

ECS 是 DNS 查询中携带的客户端网段信息。模板通过 `ecsResponseTags` 声明允许注入的顶层 `evaluate` 响应。Recipe 和结构化 Template 均不接受 `client_subnet`，也不接受客户端给出的任意 JSON 修改路径；动态参数只来自 `params.ecs`：

- `{ address, prefix }`：公网单播 IPv4 和显式的 0–32 前缀长度。Compiler 计算网络地址，设置声明位置的 `client_subnet`，移除 `remove_client_subnet`。
- `null`：清除声明位置旧的 `client_subnet`，设置 `remove_client_subnet=true`，避免沿用查询携带的 ECS。

没有默认掩码，样本的 `/24` 不是产品默认值。Compiler 不探测访问者 IP；不可靠地址应由可信入口转换为 null，直接传入错误地址会返回诊断。未来 HTTP 入口如何取得可信地址属于应用层工作，不能使用生成服务器 IP 代替访问者地址，也不能仅凭请求来源自动证明未经过代理。

模板声明 ECS 时，发布调用方必须提供显式校验样本地址和前缀，不能用 null 跳过启用 ECS 的检查；编译和订阅渲染可传 null。校验样本不必是实际订阅者地址，ECS 地址不保存到 Recipe。删除声明所需的 `evaluate` 后，即使参数为 null 也会报错，不自动关闭这一约束。

`renderSubscription` 从可信发布快照生成配置，先核对摘要及 Compiler、Schema、能力表版本，再仅修改声明的 ECS 字段并执行静态校验。它不读取最新草稿、不重新解析节点或模板、不调用 binary。快照或版本不匹配时失败，需要修复或重新发布，不自动改为编译最新草稿。

两种 ECS 输出保留相同规则与顺序。关闭 ECS 后仍可能再次查询同一上游，这是保持既有步骤和受限订阅修改范围的选择。未来配置订阅 HTTP 响应需要保持 `private, no-store`，本地快照存储不能视为公共配置 CDN；该 HTTP 服务尚未部署。

## Recipe Route 策略

Recipe `resources.outbounds` 按声明顺序支持固定 Node Binding，以及显式的
`direct`、`selector`、`urltest` 对象。Compiler 校验 Selector 的默认成员和组引用。
`resources.ruleSets` 按版本支持 v2 订阅绑定或 v1 固定 curated binding，两版均支持 `{ kind: 'inline', definition: { type: 'inline', tag, rules } }`；
其中 Headless Rule 只描述匹配条件，不允许动作或出站引用。

Template 可提供固定 `routePresets: Record<string, RouteRule[]>`。Recipe 的
`routeSteps` 是有序的 `{ id, preset }` 或 `{ id, rule }`，两者互斥，ID 必须唯一。
引用可自由添加、移除、移动和重复；内部规则随 Template revision 固定。
支持 route（含省略 action 的出站规则）、resolve、sniff、hijack-dns、reject，
以及递归 and／or 匹配。数组顺序不排序或去重，也不恢复已移除的预设。

`compileRecipe` 的 Route 语义诊断将 `path` 指向 Recipe step，附加 `source`
中的 `stepId`、`stepIndex`、`outputRuleIndex`、`outputPath`；预设规则还包含
`preset` 和 `presetRuleIndex`。`compile(input)` 的 Route 语义诊断使用编译输出中的规则路径。
四项 settings 均为明确字段：logLevel、tunMtu、dnsFinal、routeFinal。
dnsFinal 是 DNS server tag；tunMtu 要求 Template 中有且仅有一个 TUN 入站。

## Recipe DNS 策略

Template 可提供 `dnsPresets` 和 `ecsResponseTags`。Recipe 的 `dnsSteps` 与
`routeSteps` 分别有序，均使用 `{ id, preset }` 或 `{ id, rule }`，ID 在各自列表中唯一。
DNS 同样支持预设原位展开、独立重复和稳定步骤诊断映射。
支持 route（可省略 action）、evaluate、respond、reject、predefined，以及递归
and／or、查询类型、响应码、具名响应、域名、地址、进程／应用和 Rule Set 匹配。
具名响应必须由此前的 evaluate 定义；重复定义、先引用后定义和逻辑条件内的
缺失响应均阻止编译。删除或移动预设不会修复响应依赖。

Template 和 Recipe 的 `resources.dnsServers` 支持 local／UDP／HTTPS；
HTTPS 保留样本使用的 TLS、Host headers、detour 和 domain_resolver。
local 支持 prefer_go、neighbor_domain。`resources.httpClients` 支持 tag、detour、
domain_resolver；resolver 可以是 tag 或 `{ server, strategy? }`。
这些对象均有封闭字段契约，Compiler 校验其中的资源引用。平台 DHCP resolver 只能由
Template 的 `platformDnsServers` 提供；Android 选择 local，若配置 DHCP 或
不支持的进程／应用条件则明确拒绝。资源顺序为模板公共项、平台项、Recipe 项。

动态 ECS 的字段与失败行为见 [ECS 与订阅渲染](#ecs-与订阅渲染)。

`test/dns-fixtures.ts` 将既有 first／ecs DNS 策略映射到新入口，使用显式合成的
Inline Rule Set 依赖；这组 DNS 测试本身不代表已迁移远程产物内容或完成五份样本的全量迁移；完整迁移验收见 [历史记录](#五份样本迁移与-recipe-发布)。
原生集成覆盖桌面 DHCP／Android local 选择，以及发布和订阅的两种 ECS 输出。

## 已解析编译输入接口

编译和发布入口接收已解析编译输入 `CompileInput`。使用 Recipe 入口时，适配器先解析固定依赖，再生成 `CompileInput`。HTTP 请求由宿主解析。

```ts
import { compile, inspectComposition, preparePublication, renderSubscription } from '@sing-box-config-manager/config-compiler';
import { createSingBoxChecker, publish } from '@sing-box-config-manager/config-compiler/publisher';
```

核心入口 `.` 对应浏览器兼容的 `dist/index.js`，不读取数据库、文件、网络或调用 binary。`/publisher` 对应 `dist/publisher.js`，仅供 Node 环境使用，不能放入浏览器或普通 Worker bundle。

两个入口同时导出 TypeScript 声明。包只在工作区使用，未发布到 npm；其他模块通过 `workspace:*` 声明依赖，不直接引用这里的源码路径。

| API | 行为 |
| --- | --- |
| `compile(input)` | 返回符合 Schema、引用及 Profile 约束的配置，或结构化错误 |
| `inspectComposition(input)` | 预览及迁移审计；候选可能含错误，不能直接交付 |
| `preparePublication(input, check)` | 校验启用／关闭 ECS 两种配置并固定快照；checker 由可信宿主提供 |
| `renderSubscription(publication, params)` | 从可信发布快照生成配置，只调整声明的 ECS 参数 |
| `createSingBoxChecker(binary)` | Node 适配器，使用指定 1.14.4 binary 做真实 check |
| `publish(input, options)` | 本地校验及指针切换；失败边界与上文 `publishRecipe` 相同 |

已解析编译输入类型见 `src/types.ts`，脱敏样本的输入映射见 `test/fixtures.ts`。Compiler 通过宿主提供的元数据消费系统规则，与 Rule Set Pipeline 包没有运行时依赖。

## 本模块命令

先在仓库根目录完成 `pnpm install --frozen-lockfile`。进入本目录后：

```sh
pnpm check
SING_BOX_TEST_BINARY=/absolute/path/to/sing-box pnpm test:integration
```

也可从仓库根使用 `pnpm --filter @sing-box-config-manager/config-compiler <命令>`。本模块的 check 包含类型检查、常规测试和构建；跨包 smoke check 由根 `pnpm check` 执行。

Recipe 入口的固定 Schema 校验代码在构建或测试前生成。JSONC 入口在内存中解释调用方提供的 Schema。两个入口运行时均无需 `new Function`。构建脚本以模块路径定位文件，也可以从根目录直接调用：

```sh
node packages/config-compiler/scripts/build-validator.mjs
node packages/config-compiler/scripts/build.mjs
```

第二条只生成 bundle；完整构建和类型声明使用 `pnpm build`。

刷新脱敏 fixtures 需要显式指定两个旧仓库及 binary。在本模块目录执行：

```sh
python3 scripts/import-legacy-fixtures.py \
  --config-repo /absolute/path/to/sing-box-config \
  --rule-repo /absolute/path/to/sing-box-geosite \
  --sing-box /absolute/path/to/sing-box
```

这是有意更新样本的操作；日常测试不读取旧仓库。

## 兼容性与历史证据

五份旧配置候选保持生成语义并通过原生 check。旧 Android 样本仍含不支持的进程规则，正式 compile/发布会拒绝它；不为通过测试而静默删除规则。设备运行和线上订阅尚未验收。

- [1.14.4 merge 源码审计](docs/architecture/sing-box-merge-analysis.md)
- [配置组合、ECS 与发布契约（D06）](docs/architecture/config-composition-design.md)
- [2026-11-02 原始验收与后续配置数据契约计划](docs/architecture/d06-validation.md)
- [固定 Schema 来源与许可证](schemas/README.md)

### 五份样本迁移与 Recipe 发布

以下保留 2026-11-03 的迁移范围与验收结果，不代表当前测试总数或后续 Pipeline 的交付状态。

`test/fixtures/migrated/` 保存五份可独立加载的静态 `RecipeCompileInput`；
同名 `.mapping.json` 逐项记录原 fragment、固定节点和产物绑定。
每个脱敏节点按样本与本地 tag 显式分配 ID，不根据相同连接内容推断共享身份。
共享节点行为另由合成测试验证。迁移对照使用原有的固定预期输出和受限规范化规则，
数组顺序不排序、不去重；user-d 继续使用独立模板和策略。

`inspectRecipeComposition` 仅供审计／预览：保持结构、依赖和用途检查，
将 Profile 能力问题延后到现有 `inspectComposition`，返回带诊断候选。
旧 Android 样本可沿新入口完整对照，但 `compileRecipe`、
`prepareRecipePublication` 和 `publishRecipe` 均继续拒绝其进程规则。
独立合法 Android 测试使用 local resolver 与合成 package 策略，并检查两种 ECS 输出。
不能通过删除旧样本条件把它标记为已迁移可交付配置。

验收覆盖完整策略下语义错误草稿可保存但不可发布、归档旧绑定可重新发布、
本地发布失败保留旧指针、发布快照隔离，以及公开类型和浏览器 bundle。
迁移样本沿用旧 manifest 的 URL、摘要与能力。Manifest v2 样本的 `byteLength` 和 JSON `termCount` 使用合成占位值 `1`。真实 check 不下载这些规则文件，未验证远端字节与统计。
该次 Compiler 样本迁移未验收真实设备运行、代理连通性、在线配置订阅／激活事务，
也未验收 Pipeline 的采集、转换、产物生产和发布。Pipeline 后续已交付的能力见
[当前模块说明](../rule-set-pipeline/README.md)；不能把这份历史记录理解为 Pipeline 仍未实现。
配置管理数据库、Web 页面和在线配置订阅服务仍未实现。

本次迁移验收结果（2026-11-03）：

| 样本 | 新契约生成结果与原预期输出对照 | 真实 1.14.4 两种 ECS check | 正式发布 |
| --- | --- | --- | --- |
| user-a-tun | 通过 | 通过 | 通过 |
| user-b-tun | 通过 | 通过 | 通过 |
| user-b-android-tun | 审计候选通过 | 审计候选通过 | 按 Profile 拒绝进程规则 |
| user-c-tun | 通过 | 通过 | 通过 |
| user-d-tun | 独立策略通过 | 通过 | 通过 |

当次 `pnpm check`：81 项常规测试通过，类型检查、构建、公开声明及浏览器 smoke 通过。
显式指定真实 binary 的 `pnpm test:integration`：26 项通过，0 跳过，
包含既有回归及独立合法 Android 场景。binary 报告 1.14.4，
Revision `c005f35300ce76427dc285481ec5695f5b179cd2`，darwin/arm64；
checker 同时核对固定 Schema 摘要。上述“正式发布”是临时目录内的本地适配器验收，
不表示线上发布或设备运行验收。
