# Config Compiler 重构访谈 · 第三阶段结论

2026-12-01，三个阶段的设计访谈结束。本文记录七个使用场景的结论，以及它们与重构前实现 `a47bbdb` 的差异。场景对照了 2026-11-30 的[设计交接文档](../history/config-compiler-handoff-2026-11-30/config-compiler-design-handoff-2026-11-30.md)和[最终参考配置](../history/config-compiler-handoff-2026-11-30/config-common.jsonc)。核对范围是规则、引用、顺序和已确认的产品行为；设备和网络表现另列在文末。

## 重构要交付什么

用户选一份模板，添加自己的节点与组，安排业务分流，查看每条最终规则从何而来，并能生成客户端直接使用的标准 JSON。模板作者决定固定规则的顺序和用户可编辑的位置。用户把自己的业务排一次序，每项启用的业务生成一条 Route 规则，配置了 DNS 分流时再生成一条 DNS 规则。具体标记、输入和诊断见[第二阶段决定](config-compiler-redesign-stage-2.md)，业务意图的出处见[第一阶段核心需求](config-compiler-redesign-stage-1.md)。

| 谁负责 | 交付结果 |
| --- | --- |
| 配置管理系统 | 取得模板原文、实际版本的 Schema、本用户最新有效节点参数、本地 tag 和分组、按序业务、正式预设、规则集目录及本次可信网段。管理登录、草稿、模板发布和稳定的订阅地址。[Web App 初始需求](config-management-redesign-web-needs.md) |
| Config Compiler | 独立读取 JSONC 模板；组合原生配置并按来源定位规则；以同一份内存结果支持预览、按需推演和导出。业务校验和目标 Schema 校验通过即可导出。规则推演只使用已有输入，编译和推演都无需调用 sing-box。 |
| Rule Set Pipeline | 继续生产规则文件并提供稳定的 SRS 地址。配置侧根据用途编排引用，决定哪些声明进入最终配置。 |

旧 Recipe 的结构、节点修订和模板修订均不作为新接口的兼容前提。每份配置仍须知道自己选择的模板、版本线和本地设置，每次生成仍须知道实际使用的 Schema 完整版本。

## 七个场景的结果

1. **第一次为 GitHub 编排分流。** 以 macOS standalone 为例，用户把 `jms-s1` 加入 `auto`，并明确选它作为 AI 出口。这一次选择同时填入 `dns-ai.detour` 和模板 AI Route 的 `outbound`。用户业务选用域名规则集 `github`，DNS 指向 `dns-proxy`，Route 指向 `jms-s1`。两条业务规则分别插在模板 AI 规则之后。只有为这项 DNS 业务明确勾选移除请求自带的 ECS，才写入 `remove_client_subnet: true`。在这组输入下，按引用计算，参考文件的 20 份规则集声明应保留 14 份，移除 `apple`、`docker`、`google`、`microsoft`、`onedrive`、`youtube`。DNS 和 Route 共用一份 `github` 声明。
2. **设备刷新自己的订阅。** 开通订阅只提供下载地址。订阅域名保持模板和用户已有的分流；部署方希望默认直连，可由模板作者加入固定域名，个人也可明确填写。设备经代理刷新时，令牌有效且配置通过校验即可取得 JSON。若无法核实可信网段，本次省略 ECS 二次查询。手动下载采用相同的生成规则，须逐次校验登录身份和配置权限。
3. **切到某个代理组成员才形成 DNS 循环。** `dns-ai` 通过某个 `selector` 发送查询。成员 A 可用 IP 直接建立连接，成员 B 建连前要用 `dns-ai` 解析自己的域名。依赖路径为“解析 B → 查询 dns-ai → 经 B 发送 → 再次需要解析 B”。即使 A 是默认成员，这份配置仍须阻止导出。预览指出触发条件、成员 B 和完整路径。这个结论来自配置中的明确引用，无需实际切换节点。
4. **两项业务使用同一公共规则集。** `http_client` 只在远程规则集声明 `route.rule_set` 中设置。模板已指定则沿用，未指定可为该声明选择本配置的客户端，未选则使用 `route.default_http_client`。两处都没有才要求补选。业务在 `route.rules` 或 `dns.rules` 中只选择规则集和各自的动作。即使某项业务是首个引用者，下载设置也属于按需生成的那一份规则集声明。
5. **同一地址从 1.14 切到 1.15。** 用户先确认共用该订阅的设备均已升级，再在原配置中明确更新订阅。切换失败时原先的生效配置继续服务；成功后同一地址和令牌交付 1.15 配置。若漏升一台设备，由用户升级该设备的 sing-box，再刷新原地址。此场景无需一键回退或保存切换前的设置历史。
6. **“语音走 JMS”排在用户业务第一位，仍然不会生效。** 用户规则只匹配 `chatgpt-voice` 并指定 `jms-s1`。它前面的模板 AI Route 已包含同一集合。凡能走到 AI 规则且匹配该集合的连接，都已由 AI 规则处理。更早的安全规则还可能先拒绝公网 UDP/443 等连接。报告应指出模板 AI 规则完全覆盖了这项业务、业务出口 `jms-s1` 无法由此选中，以及调整用户业务顺序无效。证明这个覆盖关系无需下载 SRS；它也不能证明所有实际语音流量都走 AI 出口。用户仍可导出。
7. **同一设备两次刷新，只有一次取得可信网段。** ECS 已启用且本次有可信中国公网 IPv4 的 `/24` 时，保留二次 `evaluate` 及对应的 `respond`，只向二次查询写入该网段。未知 A 查询首次响应为 `NOERROR` 且命中 `china-ips` 时才发起二次查询。二次结果符合模板条件就采用，否则回退至可用的首次响应。本次无可信网段时成对移除 ECS 规则，返回可用的首次响应（包括 `NXDOMAIN`），无可用响应才返回 `SERVFAIL`。`china-ips` 仍被 Route 引用，因此保留声明。两次刷新共用原地址、令牌与用户设置。`first`、`ecs` 是这份参考模板所取的响应名。

贯穿场景的判断标准是用户能否从预览中找到问题并知道它的后果。规则被覆盖时说明哪条规则覆盖了哪项业务，允许导出。有错误的规则保留在原位置；推演命中时解释错误。缺少出口、DNS 请求误用 IP 集、已知的平台不兼容和可证明的 DNS 依赖循环，都须修正后才能导出。

## 如何使用原交接包

- **沿用的模板意图。** 参考模板保留双栈 TUN、业务 IPv6 拒绝、LAN 与安全规则的优先级、AI 专用分流，以及未知域名先经代理 DNS 查询的顺序。ECH 的局部 HTTPS 空响应与业务出口分别配置。这些策略只随采用它们的模板生效。
- **已被取代的做法。** 参考文件中的节点骨架及 DMIT/JMS 组由用户实际资源替代，ECS 的字符串占位改为成对的 `@with-ecs`，资源 tag 从各类内部唯一收紧到配置内全局唯一。第一阶段的单一 `@user-rules` 也已由独立的 DNS、Route 插入标记取代。最终可用标记以第二阶段记录为准。
- **未采纳的建议。** 交接包曾提出默认追加 `gfw`、`stream`，为本地 API 增加 secret，以及更名示例 Hysteria2 节点。访谈未将这些建议纳入通用模板要求。场景四使用 `stream` 举例，前提是用户主动从目录选用。ChatGPT Voice 的可达性仍待实测，模板安全规则继续保留其优先级。

## 与重构前实现的关系

| 仓库依据 | 收束后的决定 |
| --- | --- |
| [ADR 0001](../adr/0001-shared-node-revisions.md)、[Recipe 解析](../../packages/config-compiler/src/recipe.ts) | 旧解析按 ID 和修订号精确查找模板、节点。新接口接收当前正式模板和本用户最新有效的节点参数，每份配置保留自己的 tag、组及业务引用。 |
| [ADR 0002](../adr/0002-admin-managed-configurations.md) | 普通用户有独立账号和资源，管理员能代管。保留应用层负责鉴权的边界，内部手动下载与设备令牌下载分别授权。 |
| [ADR 0003](../adr/0003-profile-bound-recipes.md)、[ADR 0004](../adr/0004-recipe-controls-preset-order.md) | 用户可在 Settings 切换目标平台。旧 Recipe 分开维护 DNS 和 Route 步骤，新设计从同一业务顺序生成两套规则，并遵守模板各自开放的插入位置。 |
| [ADR 0005](../adr/0005-structurally-valid-drafts.md)、[发布代码](../../packages/config-compiler/src/publication.ts)、[发布测试](../../packages/config-compiler/test/publication.test.ts) | 保留草稿与交付的区别。旧发布路径对两种 ECS 结果调用 native check，设备交付依赖已编译快照。新设计按生效业务设置和本次实际输入生成，用业务和目标 Schema 校验决定能否导出。 |
| [旧编译入口](../../packages/config-compiler/src/compiler.ts)、[ECS 实现](../../packages/config-compiler/src/ecs.ts)、[DNS 测试](../../packages/config-compiler/test/dns-recipe.test.ts) | 旧入口固定 1.14.4。旧 ECS 分支在无网段时仍保留查询并设置 `remove_client_subnet`。新设计由模板选版本线、调用方提供实际 Schema，并按本次可信 `/24` 决定是否保留整对规则。 |
| [ADR 0006](../adr/0006-follow-active-rule-subscriptions.md) | 沿用规则文件的稳定地址和配置侧用途校验。用户业务出口、DNS 服务器、规则集下载方式均由配置侧管理。 |

上述场景中属于 Compiler 的行为已随 [Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186) 完成验收。公开包的读取、展开、有限推演与导出见[回归记录](../verification/pr-261/README.md)。稳定订阅地址、令牌鉴权及版本切换仍是[配置管理系统的需求](config-management-redesign-web-needs.md)。

## 仍需运行证据的事项

- **DNS 与 ECS。** 用可控应答观察首次查询、二次查询失败或超时、`NXDOMAIN`、TTL 和不同前缀下的缓存行为，以及查询实际携带的 ECS。静态顺序能说明应走哪条分支，真实响应和缓存命中须实际观测。
- **客户端、TUN 与 ECH。** 在目标平台观察 DNS 接管、IPv6 业务拒绝与代理节点自身的 IPv6 拨号；对 ECH 个案核对同一连接的域名、嗅探结果和实际出口。ChatGPT Voice 与前置安全规则的互动仍待观测，未决定增加例外。
- **规则加载与设备交付。** 首次启动时的远程 SRS 下载与加载、Dashboard 和选择器在实际客户端的行为，以及设备收到订阅刷新错误后的表现，均有赖于客户端和网络。服务端的已定行为是返回明确的 HTTP 错误并保留地址。

本次访谈核对了最终参考文件中的声明、引用、规则相对顺序和 ECS 分支，并对照了当时的源码与测试。此次核对范围不含实际客户端或网络验证。这些验证不构成 Compiler 的运行时依赖。Web App 的其余 Settings、页面与存储设计留到 Web App 阶段。
