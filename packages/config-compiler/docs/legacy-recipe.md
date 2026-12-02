# 维护固定修订的 Recipe 输入

本页供仍调用 `resolveRecipe()`、`compileRecipe()` 和旧编辑接口的程序查阅。这里的“模板”指有固定修订的结构化 `TemplateDocument`。新配置使用 [JSONC 模板接口](jsonc-api.md)，由调用方提供本次使用的节点参数和 Schema。

## 从配置选择到完整配置

**Base Template（基础模板）** 提供公共资源、平台 DNS 差异和策略预设。**节点修订（NodeRevision）** 保存某个代理服务器的一版连接信息；Recipe 引用该修订，并为它分配出站 tag，即配置内引用该出站的标识；这个引用称为 **Node Binding（节点绑定）**。

**Policy Preset（策略预设）** 是模板保存的一组有序规则。Recipe 选择预设及其位置，Compiler 在该位置展开规则。管理者可整体添加、移除、移动或重复引用预设；修改内部规则需要新模板修订。**Inline Rule（内联规则）** 直接写在 Recipe 步骤中；**Inline Rule Set（内联规则集）** 只保存匹配条件，由规则引用，本身不带处理动作。

模板资源在前，Recipe 资源在后；DNS server 的顺序为模板公共项、当前 Profile 的平台项、Recipe 项。同一命名空间的重复 tag 会报错，不按 tag 合并对象。DNS 与 Route 是两个独立步骤数组，不自动排序、去重、补回已删除的预设或删除失效引用。

旧接口使用 TypeScript 组合对象和有序步骤。使用 `sing-box merge` 做迁移对照的原因见 [D06 设计结论](architecture/sing-box-merge-analysis.md#d06-结论)。

新增模板或节点修订不会改变已有 Recipe。让某份配置采用新修订，需要显式升级引用、创建新 Recipe 修订并重新发布。这避免公共资源更新静默改变已有配置，决策背景见 [ADR 0001](../../../docs/adr/0001-shared-node-revisions.md)。

### 固定修订 Recipe 入口

核心包导出 `RecipeDocument`、`TemplateDocument`、`NodeRevision` 和
`RecipeCompileInput`。`resolveRecipe(input)` 返回 `Result<CompileInput>`；
`compileRecipe(input)` 继续调用现有 Compiler，返回 `Result<CompiledConfig>`。
两者接受未知输入并先严格校验结构，Profile 只能来自 Recipe。下面保留不含系统规则绑定的 v1 最小示例；v2 订阅示例见 [subscription-fixtures.ts](../test/subscription-fixtures.ts)：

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

保存草稿允许分步编辑，但保存成功不代表配置可交付。例如，移除一个预设后，后续规则可能仍引用它定义的 DNS 响应；结构完整的草稿可以保存并带有诊断，正式编译会失败。系统不会自动恢复预设或删除依赖规则。草稿与交付校验的决定及后续调整见 [ADR 0005](../../../docs/adr/0005-structurally-valid-drafts.md)。

`compileRecipe` 检查依赖、资源引用、规则用途、DNS 响应顺序、固定 Schema 和 Profile 能力。有错误时只返回诊断，不返回成功配置；正式下载必须使用编译成功结果。DNS 响应检查证明定义在引用之前，不证明每次请求都一定经过定义该响应的条件分支。

`inspectRecipeComposition` 只供预览和迁移审计，可能返回带错误候选。旧 Android 样本含桌面进程匹配条件，可保留候选用于对照，但正式编译和发布仍拒绝它，不会为通过检查而删掉原有条件。当前 Profile 能力表仅覆盖已确认的进程匹配、应用包名匹配和 DHCP DNS 限制，不等于所有客户端特性都已运行验证；详细矩阵见 [Client Profile 能力表](architecture/config-composition-design.md#client-profile)。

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

## 稳定规则订阅（Recipe／Template v2）

系统规则用于描述“哪些域名或地址属于这个集合”，匹配后如何处理由 DNS 或 Route 策略决定。当前 v2 选择稳定订阅入口，跟随 Pipeline 已激活的规则版本。Pipeline 激活新规则后，客户端按 sing-box 原生远程规则机制更新，无需修改 Recipe 或重新发布配置。

这是 [ADR 0006](../../../docs/adr/0006-follow-active-rule-subscriptions.md) 已确认的行为：配置快照固定规则订阅契约，不固定客户端以后加载的规则字节。规则发布、激活和客户端恢复的边界见 [Pipeline README](../../rule-set-pipeline/README.md)；配置发布成功不证明客户端已加载某个规则版本。

[工单 #17](https://github.com/wangyingang/sing-box-config-manager/issues/17) 新增显式
`schemaVersion: 2`。Recipe 与所选 Template 必须同版；系统规则绑定只选择
`subscriptionRef: { systemRuleSetId, usage }` 或 `{ systemRuleSetId, usages }`，
保留本地 `tag` 与可选 `httpClient`。多个用途共用一个 tag 时，必须引用同一个 sing-box 二进制规则文件（SRS）入口。
不接受固定规则产物版本、任意 URL、摘要、格式或能力覆盖。

可信宿主在 `dependencies.subscriptions` 中提供 Rule Subscription v2。宿主为每个可用用途声明稳定地址和所需客户端能力。Pipeline 交付记录中的 `subscription.schemaVersion: 3` 提供 JSON 和 SRS 地址，用途声明由宿主补充。[Compiler 订阅输入](../contracts/rule-subscription-v2.md) · [Pipeline 交付记录](../../rule-set-pipeline/contracts/README.md)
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
在这份声明下，绑定 `china-ips` 的 `dns-query` 会导致编译失败。参见 [三集可编译示例](../examples/three-rule-subscriptions-v2.json)
和 [双栈客户端集成测试](../../rule-set-pipeline/test/integration/rules-cidr-client.test.ts)。
单集订阅的初次交付范围见 [#17 验证记录](verification/issue-17.md)。

### 固定规则产物

`dependencies.manifests` 接受可信宿主提供的 Artifact Manifest v2，供 Recipe／Template v1 按修订绑定固定产物。当前 Pipeline 候选使用 Manifest v3。[Compiler 固定产物输入](../../rule-set-pipeline/contracts/artifact-manifest-v2.md) · [Pipeline 候选清单](../../rule-set-pipeline/contracts/README.md)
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

动态 ECS 的字段与失败行为见 [ECS 与订阅渲染](legacy-publication.md#ecs-与订阅渲染)。

`test/dns-fixtures.ts` 将既有 first／ecs DNS 策略映射到新入口，使用显式合成的
Inline Rule Set 依赖；这组 DNS 测试本身不代表已迁移远程产物内容或完成五份样本的全量迁移；完整迁移验收见 [历史记录](verification/recipe-migration.md#五份样本迁移与-recipe-发布)。
原生集成覆盖桌面 DHCP／Android local 选择，以及发布和订阅的两种 ECS 输出。

需要从旧编译结果发布本地快照时，见[固定修订的发布接口](legacy-publication.md)。五份迁移样本的预期结果见[原始验收记录](verification/recipe-migration.md)。
