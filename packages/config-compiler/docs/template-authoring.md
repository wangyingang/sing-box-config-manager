# Config Compiler 模板编写指南

一份模板是一份带注释的 sing-box 客户端配置（JSONC）。先用原生字段写出公共资源、默认行为和固定规则的顺序，再用 `// @…` 标出需要用户参与的位置。模板能确定的引用直接写 tag；需要用户作决定的引用才加标记。

本文的示例使用 1.14 版本线。自 #199 合入起，可以把模板原文传给 `inspectTemplate`，在提供节点之前查看开放项、必选出口和标记诊断。[模板读取接口](../README.md) · [#187 验收记录](../../../docs/verification/pr-199/README.md)

下文的业务展开、预览、有限推演和导出描述已确认的重构设计。五个平台取值的校验、按平台过滤规则和诊断预设不兼容各有实施工单。[重构 Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186) · [公开平台值 #188](https://github.com/wangyingang/sing-box-config-manager/issues/188) · [平台过滤 #191](https://github.com/wangyingang/sing-box-config-manager/issues/191)

## 从通用参考配置中保留什么

通用参考模板有明确的优先级。它用双栈 TUN 接管流量，拒绝业务目的 IPv6，同时保留代理节点自身使用 IPv6 建连的能力。本地解析、安全规则和 AI 专用分流各有固定位置；用户的业务排在模板为它开放的位置。未知域名先经代理 DNS 查询，有条件地进行 ECS 二次查询。其他模板可以选用不同的顺序、出口和解析策略。[历史参考配置](../../../docs/history/config-compiler-handoff-2026-11-30/config-common.jsonc)

| 参考配置中的内容 | 编写新模板时的处理 |
| --- | --- |
| `final`、`proxy`、`auto` | 保留公共组。例如让 `final` 固定在直连和代理之间选择，`proxy` 默认选 `auto`，只开放 `proxy`、`auto` 的成员列表。 |
| DMIT、JMS 的节点骨架和分组 | 真实节点、机场分组和本地 tag 由使用者提供。模板可要求用户明确选择 AI 出口，选中的节点即使叫别的名字也适用。 |
| `custom-direct-domains`、`custom-proxy-ips`、`ech-sensitive` 等集合 | 用标记开放填写，用引用该集合的原生规则定义动作。域名清单可以用于直连、代理，也可以只对某类 DNS 查询返回预定义响应。 |
| 业务插入区、ECS 网段占位 | 两个业务插入区分别使用 DNS 和 Route 标记。ECS 用一对规则标记，网段由 Compiler 在本次生成时写入。 |

## 一份模板从原文到结果

下面是一份缩小的教学模板。它固定 `model.example` 的分流优先级，允许用户给它选代理出口，再开放普通业务和内网域名清单。这里用本机代理入站，便于集中看清 DNS、Route 和出口之间的关系。完整的 TUN 与安全规则见上面的参考配置。

```jsonc
// @sing-box-version 1.14
{
  "inbounds": [
    { "type": "mixed", "tag": "local-in", "listen": "127.0.0.1", "listen_port": 2080 }
  ],
  "outbounds": [
    { "type": "direct", "tag": "direct" },
    {
      "type": "urltest", "tag": "auto",
      // @user-outbound-append-members
      "outbounds": []
    }
  ],
  "dns": {
    "servers": [
      { "type": "local", "tag": "dns-local" },
      { "type": "https", "tag": "dns-proxy", "server": "8.8.8.8", "detour": "auto" },
      {
        "type": "https", "tag": "dns-ai", "server": "8.8.8.8",
        // @require-outbound
        "detour": "model-egress"
      }
    ],
    "rules": [
      { "domain_suffix": ["model.example"], "action": "route", "server": "dns-ai" },
      // @user-dns-rules
      { "rule_set": "office-domains", "action": "route", "server": "dns-local" }
    ],
    "final": "dns-proxy"
  },
  "route": {
    "rules": [
      { "action": "sniff" },
      { "protocol": "dns", "action": "hijack-dns" },
      {
        "domain_suffix": ["model.example"], "action": "route",
        // @require-outbound
        "outbound": "model-egress"
      },
      // @user-route-rules
      { "rule_set": "office-domains", "action": "route", "outbound": "direct" }
    ],
    "rule_set": [
      {
        "type": "inline", "tag": "office-domains",
        "rules": [
          { "domain": ["printer.office.example"] },
          // @user-values domain
          { "domain_regex": ["a^"] }
        ]
      }
    ],
    "final": "auto"
  }
}
```

1. **读模板。** 只给这份 JSONC，就能看到 `auto` 可追加成员，`office-domains` 接受域名，两类业务各有一个插入位置。必选出口只有一个 `model-egress`，它列出两处引用。此时还可以没有节点。
2. **填一份配置。** 假设用户提供节点 `jms-s1`，把它加入 `auto`，再选它作为 `model-egress`。接着向 `office-domains` 填入后缀 `corp.example`，添加一项匹配 `github.com` 的业务，DNS 选 `dns-proxy`，Route 选 `jms-s1`。
3. **核对生成结果。** `auto.outbounds` 得到一个成员 `jms-s1`。DNS 服务器 `dns-ai` 的 `detour` 和固定 Route 规则的 `outbound` 都写入 `jms-s1`。两个数组中，GitHub 规则都排在模型服务规则之后、办公域名规则之前。办公域名清单保留作者写的打印机条目，另有用户填写的后缀。清空后缀只恢复那条恒不匹配的 `a^` 占位。

## 九个标记速查

| 标记写法 | 放在哪里 | 作者用它决定什么 |
| --- | --- | --- |
| `// @sing-box-version 1.14` | JSONC 文件头 | 必填。指定一条 `major.minor` 版本线。调用方提供实际完整版本及对应 Schema。 |
| `// @template-platforms macos-standalone` | JSONC 文件头 | 可选。限定整份模板适用的平台，省略表示通用。超出范围时可预览，须改平台或换模板才能导出。 |
| `// @platforms macos-standalone` | 要限定的整条模板 DNS 或 Route 规则前，或 `route.rule_set` 的某条声明前 | 标在规则上时，按平台保留或移除整条规则。标在规则集声明上时，用于校验引用的兼容性。 |
| `// @user-dns-rules` | `dns.rules` 数组内的插入位置 | 开放用户业务的 DNS 分流，可省略，最多一处。 |
| `// @user-route-rules` | `route.rules` 数组内的插入位置 | 开放用户业务的 Route 分流，可省略，最多一处。 |
| `// @user-outbound-append-members` | 模板 `selector` 或 `urltest` 组的 `outbounds` 字段上方 | 允许往这个组追加节点或组。先保留模板成员和默认选择，再按用户顺序追加并去重。 |
| `// @require-outbound` | 出口引用字段上方，例如 `detour`、`outbound` | 字段的字符串值给这次选择命名。同名的生效引用共用一次显式选择，可选代理节点或代理组。 |
| `// @user-values domain` 或 `// @user-values ip` | `route.rule_set` 中某个内联集合的 `rules` 数组内，紧挨待替换的占位规则 | 每个开放集合最多一处。集合 tag 关联用户输入，参数决定接受域名还是 IP。 |
| `// @with-ecs` | `dns.rules` 内，分别写在 ECS 二次 `evaluate` 和返回该响应的 `respond` 前 | 两条规则随本次 ECS 条件同时保留或移除。只向二次查询写入可信网段。 |

旧讨论中的 `@user-rules` 已拆为 DNS、Route 两个标记，`@user-members` 的正式名称是 `@user-outbound-append-members`。[标记位置与版本线](../../../docs/architecture/config-compiler-redesign-stage-2.md)

### 平台参数取值

`@template-platforms` 和 `@platforms` 共用下表的五个参数值。Windows、iOS 和 Android 各有一种目标客户端，直接写小写平台名。macOS 需按安装的发行版选值。

| 目标客户端 | 标记中填写的值 |
| --- | --- |
| Windows | `windows` |
| macOS 独立版 | `macos-standalone` |
| macOS App Store 版 | `macos-appstore` |
| iOS | `ios` |
| Android | `android` |

**限定整份模板。** 在文件头写 `// @template-platforms macos-standalone`，表示只有 macOS 独立版能用这份模板导出配置；选 macOS App Store 版时仍可预览。若要编写通用模板，省略这一行。

**只限定一条规则。** 在通用模板里，将 `// @platforms android` 写在含 `package_name` 的 Route 规则对象上方。目标为 Android 时保留整条规则；目标为 Windows 时过滤这一条，其余通用规则照常生效。

**声明多个平台。** 例如文件头写 `// @template-platforms windows, macos-standalone`，单条规则前写 `// @platforms windows macos-standalone`。两个标记都接受逗号或空白分隔，读取后列出这两个平台。#187 已验证列表的解析方式；将每个名称与上表五个值逐一核对、定位拼写错误属于 #188 的验收范围。[模板读取测试](../test/template-inspection.test.ts) · [平台值校验](https://github.com/wangyingang/sing-box-config-manager/issues/188)

## 如何选对开放方式

**让用户选出口，还是让用户给组加成员？** 如果流量始终交给模板里的 `auto`，直接写 `"outbound": "auto"`。如果出口必须由用户亲自指定，就在引用字段上方写 `@require-outbound`。哪怕只有一个候选，也要显式选择；如果该名字的所有引用都被条件过滤，本次可留空。若用户选的组有一条经其他组到达直连的路径，展示路径，由用户决定是否改选。组能否作为出口，与作者是否开放其成员列表，是两件独立的事。

顶层 `outbounds` 先保留模板出站，再按调用方顺序追加用户节点和自建组。最终配置的资源 tag 全局唯一。开放追加的组在模板阶段可以为空，导出前必须有成员；封闭的空组须由作者修正。

**让用户填清单，还是让用户编排业务？** 当作者已决定匹配后去哪儿，只需给内联集合加 `@user-values`。例如把教学示例中的 `office-domains` 统一改名为 `team-sites`，并同步修改引用，仍会用本地 DNS 和直连出口。Compiler 按实际 tag 关联内容，动作来自引用此 tag 的规则。未开放填写的模板集合也可以供业务引用。

- `domain` 类型接受精确域名 `domain`、后缀 `domain_suffix` 和正则 `domain_regex`，默认按后缀处理。相同清单可以供 DNS 和 Route 共用。
- `ip` 类型接受单个目标 IP 或 CIDR。例如给 `custom-proxy-ips` 的占位规则加 `// @user-values ip`，再用 Route 规则引用它并指定 `proxy`。DNS **请求**分流只能引用纯域名集合；模板针对已有 DNS **响应地址**匹配 IP 集是另一种用途。
- 当用户还要决定动作和先后顺序，就开放相应业务插入位置。每项已启用业务产生一条 Route，可另加一条 DNS。两类分流各选自己的条件和动作，每类至少一个条件，多个条件任一命中即可。用户只排一次业务顺序。作者留在插入点前的固定规则始终排在用户业务之前。模板缺少所需插入点时，预览指出该业务的问题。

**让模板按平台过滤，还是让用户选择预设？** 桌面模板可以用 `@template-platforms` 限定整体适用范围。通用模板也可以只给一条含 `process_name` 的规则加 `@platforms`，把该规则放在支持进程匹配的平台上。Android 按包名匹配同理。用户手动选用的平台预设代表用户意图，切换平台后如不兼容，应在原位置提示。用户可以主动停用整项业务，保留出口和排序。

**给公共规则集选下载客户端。** 模板固定规则用到的集合须在 `route.rule_set` 显式声明。对同一稳定 SRS 地址，多个 DNS、Route 业务共用一份声明和本地 tag。下载用的 `http_client` 只在这份声明上指定一次。模板显式指定时沿用作者的设置；否则可为该声明选用本配置的客户端，未选则用 `route.default_http_client`。两者都没有时，先补选或新建客户端。最终只保留能证明被引用的规则集。例如历史验收场景的 20 份候选声明里，使用了 14 份，`github` 即使被 DNS 和 Route 同时引用也只声明一次。

## ECS 的两条标记怎样配合

以下是参考模板在常规 DNS 分流之后处理未知查询的规则序列。它假定 `dns-proxy` 和用于匹配响应地址的 `china-ips` 已声明。首次查询、返回首次响应及最终回退都保留，只给中间两条规则加标记。

```jsonc
[
  {
    "action": "evaluate", "server": "dns-proxy", "tag": "first",
    "remove_client_subnet": true, "disable_optimistic_cache": true
  },
  // @with-ecs
  {
    "query_type": "A", "match_response": "first", "response_rcode": "NOERROR",
    "rule_set": "china-ips", "action": "evaluate", "server": "dns-proxy",
    "tag": "ecs", "disable_optimistic_cache": true
  },
  // @with-ecs
  {
    "match_response": "ecs", "response_rcode": "NOERROR",
    "rule_set": "china-ips", "action": "respond"
  },
  { "match_response": "first", "action": "respond" },
  { "action": "predefined", "rcode": "SERVFAIL" }
]
```

- **生成时**，只有用户启用 ECS，且本次调用传入可信的中国公网 IPv4 `/24`，才保留两条标记规则，并在二次查询上生成 `client_subnet`。关闭 ECS 或收到 `null` 时一起移除。模板中不要手写固定网段或网段字符串占位符。
- **处理查询时**，即使配置里保留了这两条规则，也要先取得首次响应。只有 A 查询的首次响应为 `NOERROR` 且命中 `china-ips`，才进行二次查询。二次响应符合模板条件才返回它，否则回到可用的首次响应（包括 `NXDOMAIN`），都没有可用响应才返回 `SERVFAIL`。`first` 和 `ecs` 是模板作者取的名字，可连同引用一起改名。
- `remove_client_subnet` 控制是否移除请求自带的 ECS。上例的首次查询是作者明确要求移除。关闭 ECS 只禁止配置主动添加网段；用户业务选用 DNS 服务器时，也只有明确选择移除才生成 `remove_client_subnet: true`。

## 从作者自查到用户导出

| 时机 | 可以从结果中核对什么 |
| --- | --- |
| 保存和发布模板 | 草稿可保留错误。先独立读取模板，确认标记位置、必选出口及所有引用，再检查各适用平台实际保留的规则。重复字段会指出同一对象中的两处行号。已知字段不兼容、固定规则缺少声明等错误须修正；Schema 接受但平台适用性未知的字段由作者核实。 |
| 选择版本 | 一份模板固定一条版本线。作者上传的完整版本 Schema 供本人试用。公开发布时需主动选择跟随公共目录中该线的正式补丁。跨版本线时复制出新模板，让用户自行切换。 |
| 预览和检查一份配置 | 按最终顺序查看每条规则的条件、动作和来源。局部错误留在原位置。按需检查时，DNS、Route 各自作有限推演。例如，模板 AI 规则已完整覆盖用户的“语音走 JMS”时，报告是哪条规则覆盖了业务、哪个出口无法由此选中；仅调整用户业务之间的次序不能越过前面的模板规则。 |
| 导出或更新正式模板 | 业务校验和目标 Schema 校验通过即可导出无注释 JSON，推演可选。缺少生效的必选出口、DNS 请求误用 IP 集、可证明的 DNS 循环等错误须先修正；规则受覆盖允许导出。配置管理系统还会检查覆盖发布的影响。如果会使原本正常的生效订阅无法生成，作者需修正草稿或另发独立模板。 |

推演只使用已有输入。对于只有声明的远程集合，可以分别解释命中和未命中的去向；设备上的真实命中、DNS 应答和代理组实际选择仍取决于运行时。Compiler 无需下载 SRS、查询 DNS 或调用原生 `sing-box check`。可用同一组输入对照[七个已确认场景](../../../docs/architecture/config-compiler-redesign-stage-3.md)；有关草稿、正式发布及订阅影响的操作边界见[配置管理说明](../../../docs/architecture/config-management-redesign-web-needs.md)。
