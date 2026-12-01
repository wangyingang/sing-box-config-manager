# Config Compiler 重构设计交接：sing-box 通用客户端参考配置

- 讨论范围：2026-11-30 14:49 起，至当日最后一次配置审阅（会话中的时间口径）。
- 目标项目：`wangyingang/sing-box-config-manager`，重点为 Config Compiler 模块；Rule Set Pipeline 仅作为规则集资源的提供方。
- 目标核心：sing-box 1.14+，讨论中具体源码语义以 v1.14.3 为准。
- 最终参考配置：[config-common.jsonc](config-common.jsonc)（用户最后上传并经审阅的版本），随本文一并交接。
- 状态：配置设计讨论已结束；参考配置已形成并通过静态审阅；尚未完成真实核心和网络行为验证。

## 0. 给接手 Agent 的说明

本文记录的是已经达成共识的 **客户端配置业务意图、预期行为与原生配置表达**，以及形成这些决定的过程。它是 Config Compiler 重构设计的初始依据，不是已经确定的 Compiler 实现 Spec，也不是直接要求修改代码的任务单。

接手时应先读取目标仓库现有实现、术语、ADR、测试和工作流，核对当前 Config Compiler 的实际能力，再据此提出重构方案。若本文与现有 ADR 冲突，应列出冲突及拟修订内容，不能直接假定既有决策已废弃。不要未经讨论引入 DSL、通用规则推理器、复杂的规则集交叉消歧系统，或把下述逻辑分类强制实现成独立模块。

**权威顺序**：用户最后确认的设计决策 > 被确认决策对应的最终参考 JSONC > 更早配置与讨论中的建议。若参考文件与意图有偏差，报告差异并澄清，不要静默改变业务策略。对于本文标为“待验证”或“未采纳”的事项，不得按已确定要求实施。

## 1. 来源与演进过程

### 1.1 讨论的初始目标

用户在 14:49 提供了 `config.jsonc`：这是一个资源声明草稿，而非合法可运行配置。已经声明 DNS Servers、节点/代理组、远程 Rule Sets 等公共资源，路由主体尚未补齐。要求结合 `riverscn/singbox-confgen` 的 DNS 设计及 sing-box 官方防 DNS 泄露示例完善草稿：取消独立 DHCP DNS；提炼可复用的本地域名规则集；采用 IPv6 Pre-match；保留国内直连的可用性；通过订阅服务取得可信的客户端中国公网 IP 并设置 ECS，而非硬编码。随后用户要求在复杂、顺序敏感和容易误解之处写中文注释。

### 1.2 配置版本演进

| 阶段 | 文件 | DNS Rules | Route Rules | Rule Sets | 关键变化 |
|---|---|---:|---:|---:|---|
| 初始草稿 | `config.jsonc` | 2 | 0 | 14 | 公共资源、节点占位、少量 DNS 规则 |
| 差异化 IPv6 版 | `config-refined.jsonc` | 24 | 15 | 15 | LAN/国内/海外分类的 IPv6 DNS 与 Route 控制；LocalNames、双 evaluate、动态 ECS |
| IPv4-only 基准 | `config-ipv4-only.jsonc` | 13 | 12 | 15 | 全面抑制业务 IPv6，保留双栈 TUN 和 IPv6 节点拨号；减少策略耦合 |
| 统一讨论后生成版 | `config-common.jsonc` | 13 | 15 | 20 | 固定动作型占位、用户业务扩展区、ECH 局部兼容、ECS 优化修订、统一命名 |
| 用户最后修订版 | [config-common.jsonc](config-common.jsonc) | 13 | 15 | 20 | `china-ips` 发布 URL 同步；注释停用旧 Clash API |

以上规则数按 JSONC 实际解析后的顶层数组计算，不含注释。五个版本均保留 18 个 outbound 资源。最终文件 753 行（按实际行数统计）。

### 1.3 讨论如何收敛

1. **IPv6 简化**：原设计试图区分 LAN、国内 IPv6 可达性、代理及 AI 流量。DNS 阶段、Pre-match 阶段、Sniff 后路由可获得的匹配信息不同，复杂性难以仅靠合并 JSON 规则消除。用户提出全面抑制业务 IPv6 的替代方案，形成后续讨论基准。
2. **讨论与实施分离**：用户要求在明确说“修改讨论结束”之前只讨论，所有认可意见累计记录；未获认可的建议不实施。其后逐项讨论单/双 evaluate、缓存、ECH、通用配置定位、用户扩展机制、命名及规则顺序。
3. **单/双 evaluate 比较**：单 evaluate + terminal route 更短，但 ECS 查询失败或返回不符合国内 IP 条件的结果时不能回退首次响应；选择双 evaluate，并利用 1.14 的 ECS-aware Cache Key 保留正常缓存。
4. **HTTPS/SVCB 与 ECH**：原全局过滤不再是 IPv4-only 必需措施。历史 ECH 误分流案例证明不能完全忽视兼容性；收敛为用户按证据启用的局部 HTTPS RR 抑制，使用 NOERROR 空响应。
5. **通用配置定位**：除 AI 外不预定义具体应用的分流动作，公共规则集仍可供用户引用。用户不希望只靠注释手工插入常用策略，因此引入固定动作型 Placeholder。
6. **用户扩展机制演进**：最初考虑合并 `custom-direct`、`custom-proxy` 的域名和 IP；因域名需同时用于 DNS 与 Route，最终重新拆分。自定义动作型不再预置单个 `custom-dns-domains`、`custom-route`，而以业务意图组织可选 DNS + 必选 Route，并可新建专用 Selector。
7. **未知查询简化**：删除原非 A 查询的独立分流规则，将 `query_type: A` 放到第二个 evaluate 上，统一首次解析和失败处理，同时避免 HTTPS RR 中的地址提示触发 ECS。
8. **命名统一**：系统预定义资源统一 kebab-case，用户自定义资源自由命名；`china-ip` 更名为 `china-ips`，所有资源引用同步。用户之后也修改了 Pipeline 逻辑 ID 和产物路径。
9. **定稿与末次审阅**：用户明确“修改讨论结束”，统一生成 `config-common.jsonc`；随后决定不使用 `clash_mode`，停用旧 `clash_api` 并保留原生 API Service / Dashboard。用户提交[最终参考配置](config-common.jsonc)，末次审阅确认未改变核心策略。

## 2. 总体业务模型与边界

| 概念 | 最终意图 |
|---|---|
| 公共资源（Resource） | 提供 DNS Servers、Outbounds、Rule Sets、HTTP Clients 等可引用资源；资源声明不等于分流动作 |
| 通用策略（Common Policy） | LAN、IPv6、安全、DNS 防泄露/ECS、AI、国内外分类、Bootstrap 等默认行为 |
| 固定动作型策略（Preset Policy） | 预先确定匹配位置及执行目标，用户填写 Rule Set 内容即启用 |
| 自定义动作型策略（Custom Business Policy） | 围绕具体业务，由用户自行定义匹配条件和执行目标；可有专用运行时 Selector |

以上是逻辑概念，不是强制的代码模块或持久化模型。DNS、Routing、Security、IPv6、LAN、Bootstrap、Protocol Compatibility 等分类有助于组织 Preset 和注释，但不意味着必须分别创建一个策略引擎。尽量以原生 sing-box 规则表达明确的业务意图，避免把参考配置机械硬编码成唯一实现。

通用策略仅保留 AI 专用应用分流。Apple、Microsoft、GitHub、Docker、Google、OneDrive、YouTube 等具体应用如何解析、走哪个出口由用户决定。资源可以声明而不使用。采用 TUN + DNS Hijacking + Real IP，不引入 FakeIP，不为每条 TUN 流量无条件执行 `resolve`。

## 3. 公共资源与命名规范

### 3.1 命名

系统预定义资源 Tag 使用 kebab-case（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）；用户自定义 Tag 推荐但不强制使用此风格，尤其业务 Selector 的名字可能是界面显示名称。各资源命名空间内部唯一，引用必须准确匹配，禁止循环引用。确定后保持 Tag 稳定，以支持 Selector 选择恢复、DNS 缓存、外部 API 引用等。

重命名不能只改定义；同步 `rule_set`、`server`、`outbound`、`detour`、`outbounds`、`default`、`final`、`domain_resolver`、`http_client` 等相关引用。原生配置字段名称（如 `client_subnet`）不在命名重构范围内。

### 3.2 DNS Servers

| Tag | Type | 实际服务及出口 |
|---|---|---|
| `dns-local` | local | 系统默认 hosts、mDNS、系统及平台本地解析能力 |
| `dns-cn` | https | 223.5.5.5，TLS 名称/Host `dns.alidns.com`，直连 |
| `dns-proxy` | https | 8.8.8.8，TLS 名称/Host `dns.google`，detour `proxy` |
| `dns-ai` | https | 同为 Google DoH，detour `dmit-vps` |

DoH 使用 IP 字面地址避免 DNS Server 自身的 Bootstrap 依赖；当前均保留 443 与 `/dns-query` 明示字段。1.14.3 的 HTTPS Transport 会启用 TLS，无须额外声明 `tls.enabled`。

### 3.3 Outbounds：参考资源结构，不是产品固定节点清单

| Tag | Type | 候选及默认行为 |
|---|---|---|
| `direct` | direct | 直连 |
| `final` | selector | `direct`, `proxy`；默认 `proxy` |
| `proxy` | selector | `auto`, `dmit-vps`, `justmysocks`；默认 `auto` |
| `auto` | urltest | `dmit-vps-auto`, `justmysocks-auto` |
| `justmysocks` | selector | `justmysocks-auto`, `jms-s1` 至 `jms-s5`, `jms-s801`；默认 `justmysocks-auto` |
| `justmysocks-auto` | urltest | `jms-s1` 至 `jms-s5` |
| `dmit-vps` | selector | `dmit-vps-auto` 及下列四个 DMIT 节点；默认 `dmit-vps-auto` |
| `dmit-vps-auto` | urltest | `dmit-vps-reality`, `dmit-vps-reality-ipv6`, `dmit-vps-reality-hy2`, `dmit-vps-cf-backup` |

其余 10 个 outbound 是上述实际代理节点的占位；参考 JSONC 仅包含 type 和 tag，没有实际地址、端口、UUID、密码等参数。Selector 均明确启用 `interrupt_exist_connections: true`。注意 `proxy` 也可以选择 DMIT，AI 与普通业务可以共享该底层组；AI 专用路由并不等于该节点只能服务 AI。`final` 默认代理这一事实以参考配置为准，不应根据历史其他配置默认为直连。

**对 Compiler 的边界**：参考文件中的节点名和分组来自当前示例用户资源；不可因此推断所有用户必须购买 DMIT/JMS，或必须提供同名物理节点。如何将 AI 专用角色映射到用户实际 ProxyNode/组、缺失资源时如何处理，需结合现有项目模型另行设计；本轮没有确定这一部分的实现契约。

### 3.4 Rule Sets

| 类别 | Tag |
|---|---|
| 本地公共分类 | `local-names` |
| 固定动作型用户扩展 | `ech-sensitive`, `custom-direct-domains`, `custom-direct-ips`, `custom-proxy-domains`, `custom-proxy-ips` |
| AI 域名 | `openai`, `anthropic`, `google-deepmind` |
| AI IP | `chatgpt-voice` |
| 通用域名/IP | `china-domains`, `global`, `china-ips` |
| 仅声明供用户使用的应用域名集 | `google`, `apple`, `onedrive`, `github`, `youtube`, `microsoft`, `docker` |

共 20 个：6 个 Inline + 14 个 Remote。Remote 使用 `format: binary` 与 `http_client: rule-set-download`。发布路径采用 `https://raw.githubusercontent.com/wangyingang/sing-box-rule-artifacts/main/stable/<logical-id>/<domains.srs 或 ips.srs>`，以实际产物为准。`china-ips` 的新 URL 是 `.../stable/china-ips/ips.srs`，不是旧 `.../stable/china-ip/ips.srs`。历史末次审阅已通过 GitHub 仓库树核对 14 个路径存在，未验证 SRS 的实际内容、版本或核心加载行为。

## 4. LAN、IPv6 与安全策略

### 4.1 LAN

取消独立 `dhcp` (`dns-lan`)，不默认增加 `hosts`、`mdns` 或 `neighbor_domain`。`local` 已有系统默认 hosts 与 mDNS 等能力，独立 `hosts` 只在有自定义静态映射或文件需求时才有价值；本轮不把它加入默认资源。

`preferred_by: dns-local` 是匹配条件而非查询，不代表 local 只能解析自己预先认识的名字。再通过 `local-names` 明确处理单标签与内部命名空间，借助平台系统 DNS 等机制完成解析（例如正确配置的 UDM Pro DNS）。不保证每个名称可解析，也不保证能取得路由器的完整 DHCP 租约。

```json
{
  "type": "inline",
  "tag": "local-names",
  "rules": [{
    "domain_regex": "^[^.]+\\.?$",
    "domain_suffix": ["local", "lan", "localdomain", "home.arpa", "internal", "intranet"]
  }]
}
```

同一规则集在 DNS（`dns-local`）和 Route（`direct`）中复用。域名类条件 OR；单标签正则也可能匹配裸 TLD。两条本地 DNS Rule 均 `disable_cache: true`、`remove_client_subnet: true`，降低网络切换时错误复用本地地址的风险；不能消除系统和应用的其他缓存。

### 4.2 IPv4-only Business Traffic + Dual-stack Transport

最终策略对局域网、国内、普通代理、AI、未分类业务不作 IPv6 差异化判断。业务目标 IPv6 全部拒绝，底层节点传输仍允许 IPv6。保持以下机制：

- TUN `tun-in` 同时声明 `172.19.0.1/30` 和 `fd82:25ea:4d13::1/126`，`auto_route`、`strict_route` 为 true。地址仅为参考，应检查实际环境冲突。
- `dns.strategy: ipv4_only`：抑制 AAAA，约束继承策略的内部 Lookup；1.14.3 源码还会移除 HTTPS RR 中的 `ipv6hint`（不应推断为所有 SVCB 地址提示都被过滤）。
- Route 首条在 `sniff` 前：逻辑 AND (`inbound: tun-in`、`ip_version: 6`、NOT `port: 53`) → `reject`, `no_drop: true`。在可支持的 Pre-match 路径尽早拒绝，TCP 不必完成客户端侧握手才发现不可达。端口 53 例外用于 DNS 劫持，不是放行 IPv6 DNS 出站。
- Sniff 后劫持 DNS，再用 `ip_version: 6` → `reject`, `no_drop: true` 作为兜底；位置必须在任何业务直连/代理规则之前。
- 保留 `route.auto_detect_interface: true` 等防止内部拨号循环的机制。以 IPv6 字面地址建立代理隧道不等于 IPv6 业务目标连接。若代理节点仅有 AAAA 域名，当前全局策略可能影响其 Bootstrap，应另行考虑，不自动扩展本轮设计。

不再生成 `default_interface_address` 及国内 IPv6 CIDR 的动态分支。IPv6 控制仅适用于 sing-box 实际接管的业务流量，不是操作系统级防火墙。

### 4.3 Security

保持既定顺序：Sniff → `protocol: dns` OR `port: 53` → `hijack-dns`；IPv6 兜底拒绝；`ip_is_private` → direct；之后统一拒绝 853 端口、UDP 443、可识别 STUN（逻辑 OR）。`local-names` 直连位于安全拒绝之后。不要移动这些规则来追求表面简洁。

明确边界：私有 IP 直连有意早于协议拒绝；不保证阻止任意 DoH、非标准端口加密 DNS、全部 WebRTC；STUN/UDP 443 可能影响 ChatGPT Voice 或视频会议，AI IP 规则不能覆盖更早的拒绝。`local-names` 匹配的公网 IPv4 仍可能直连，需信任当前网络。以上是已知取舍，并非承诺绝对无泄露或无误分流。

## 5. DNS 防泄露、ECS 与缓存

### 5.1 防泄露的精确定义

未知公网域名只经 `dns-proxy`（Google DoH，代理）解析，不发送给国内/本地 DNS 作探测，不因海外解析失败自动回退国内 DNS。明确国内域名、用户主动设置的标准直连域名、LAN 和节点 Bootstrap 是有意例外；不宣称能阻止所有应用自带 DoH。已分类海外和 AI 使用对应代理 DNS 并移除 ECS。

不采用 singbox-confgen 默认 Non-CN 的本地 DNS 与远程 DNS 并行探测模式，因为即使丢弃本地结果，查询名称仍可能泄露。也不提前 `race` / `speculative` ECS 查询：ECS 的允许条件依赖首次响应，不能先发送再判定。

### 5.2 为何是双 evaluate

单 evaluate + terminal route 的两次查询与双 evaluate 正常情况下具有相同的逻辑查询次数；差异不是网络性能，而是二次优化失败是否能回退。最终策略把 ECS 定义为可失败的优化，而非 DNS 成功的前置条件。

- 首次无 ECS 解析：命名响应 `first`。
- 仅 A 查询、`first` RCODE 为 NOERROR 且匹配 `china-ips` 时，携带客户端 ECS 发起第二次 evaluate，命名响应 `ecs`。
- `ecs` NOERROR 且仍匹配 `china-ips` 时返回 `ecs`；否则返回已有 `first`（如首次 NXDOMAIN 也应保留其语义）。无可用响应则明确 SERVFAIL。
- IP 匹配是规则引擎的地址匹配条件，不是对所有 Answer IP 的安全认证，不证明域名是国内服务。混合 IP 响应的实际匹配语义必须按目标核心测试，不能在 Compiler 中擅自升级为“全部地址属于中国”的不同策略。

核心原生规则（最终文件的五条连续规则）：

```json
[
  {"action":"evaluate","server":"dns-proxy","tag":"first","remove_client_subnet":true,"disable_optimistic_cache":true},
  {"query_type":"A","match_response":"first","response_rcode":"NOERROR","rule_set":"china-ips","action":"evaluate","server":"dns-proxy","tag":"ecs","client_subnet":"${CLIENT_CN_IPV4_PREFIX}","disable_optimistic_cache":true},
  {"match_response":"ecs","response_rcode":"NOERROR","rule_set":"china-ips","action":"respond"},
  {"match_response":"first","action":"respond"},
  {"action":"predefined","rcode":"SERVFAIL"}
]
```

`evaluate` 保存响应而非终结；`respond` 返回已有响应；`route` 是终结性动作，因此不以 terminal route 代替第二个 evaluate。`dns.final: dns-proxy` 明确默认资源，但常规规则流已由终结动作结束。

### 5.3 UNKNOWN-01 的删除

旧版 UNKNOWN-01 使用 `query_type: A` + `invert: true`，将非 A 查询提前交给代理 DNS。最终删除这一独立分流分支，在 ECS evaluate 上直接限定 `query_type: A`。注意最终文件重新使用了注释编号 UNKNOWN-01 标记首次 evaluate，不代表旧规则仍存在。

原因：1.14.3 `DNSResponseAddresses()` 除 A/AAAA 还提取 HTTPS RR 的 `ipv4hint` / `ipv6hint`；如不显式限定 A，HTTPS RR 也可能触发真实 ECS。普通 TXT/MX 等仍可经过首次 evaluate 并返回首次响应，无须二次网络查询。所有未知请求因此统一禁用 optimistic，而非仅 A。全局 ipv4_only 仍抑制 AAAA。

### 5.4 动态 ECS

订阅 Web App 从可信直连请求获得中国公网 IPv4，校验归属后计算 `/24` 网络前缀并替换 `${CLIENT_CN_IPV4_PREFIX}`。客户端负责直连订阅地址，服务端必须使用可信来源，不采信任意 X-Forwarded-For；无可信 IPv4（含仅 IPv6 请求、非中国地址）时，删除 `ecs` evaluate 与其 `respond` 两条规则，保留 first 和 SERVFAIL。不可下发占位符或硬编码假地址。

`/24` 仍会向 Google DNS 及可能的权威 DNS 披露位置线索；用户换网后若未刷新订阅，ECS 可能陈旧。订阅服务的获取 IP、身份认证、可信代理链、刷新策略尚未实现或定义细节，不能把本轮配置设计等同于 Web App 已完成。订阅域名也未提供。

### 5.5 缓存

| 查询 | 正常 TTL 缓存 | Optimistic Cache |
|---|---|---|
| LAN | 禁用 | 禁用 |
| 已分类普通公网 | 启用 | 允许 |
| 未分类首次 evaluate | 启用 | 禁用 |
| ECS 二次 evaluate | 启用 | 禁用 |

全局 `dns.optimistic: {enabled: true, timeout: "1h"}`；`reverse_mapping: true`；`experimental.cache_file.enabled: true`、`store_dns: true`。两次 evaluate 均 `disable_optimistic_cache: true`，取消 ECS 原先的 `disable_cache: true`。理由：1.14.3 DNS Cache Key 包含 question、transport tag、client subnet、environment，持久化命名同样包含子网；无需为了避免无 ECS/有 ECS 缓存混用而关闭所有缓存。普通 DNS 缓存不等于过期缓存。`remove_client_subnet` 用于首次和普通分流，避免原始请求自带 ECS 或全局 ECS；第二次显式设置客户端子网，不同时移除。

## 6. ECH 兼容策略

### 6.1 历史证据与根因

`solution-b-complete.md` 是 2026-03-25 历史完成快照。故障记录：`javdb.com` HTTPS RR 返回 ECH 数据，随后 TLS Sniff 显示 `cloudflare-ech.com`，Route 落入 `Global -> jms-s4`；抑制指定 HTTPS RR 后，嗅探恢复 `javdb.com`，命中 `Javdb -> jms-s1`。网站地区限制的具体判定依据没有原始日志或抓包独立证明，不能断言是某个出口地理位置或 IP 信誉造成。历史原始日志文件不在本次交接附件中。

1.14.3 源码说明一条可能的底层路径：路由先通过 Reverse Mapping 将域名写入 `metadata.Domain`；TLS Sniffer 又将外层 `ClientHello.ServerName` 写入同一字段；后续域名规则优先使用 `metadata.Domain`。ECH 外层公共 SNI 不是实际访问域名。是否历史故障中 Reverse Mapping 曾成功恢复正确域名再被覆盖，需要同连接 ID 的原始日志证明；若未获得映射，直接嗅探外层 SNI 也可导致误分流。

### 6.2 方案选择

不全局抑制 HTTPS/SVCB：IPv6 业务已有独立控制，公网 UDP 443 已拒绝，保留正常 DNS 服务发现和 ECH 隐私能力。曾考虑全部放开，但已有真实误分流证据，最终选择局部 workaround。

`ech-sensitive` 为固定动作型 Inline Rule Set，默认恒假，不含任何用户实际域名；`javdb.com` 仅在注释中作为历史案例。命中该集合且 `query_type: HTTPS` 时 `predefined + NOERROR` 空响应；不使用历史 `reject`（默认 REFUSED），不全局过滤 SVCB。位置：LAN 两条规则之后、AI 及其他公网 DNS 分流之前。

不改变 DNS Server 或业务 outbound；仅在取得实际故障证据后加入该域名。不能将公共 `cloudflare-ech.com` 当作某项业务规则。不能保证阻止已缓存 ECH 或其他获取途径。未选择全局关闭 Sniff、将共享 IP Reverse Mapping 全局提前终结、匹配公共 ECH SNI、迁移 FakeIP 或自行修改核心等方案；前者可能引入共享 IP 误分流或跳过安全规则，后者超出当前架构范围。长期 ECH-aware routing 是可研究方向，不是已存在的配置能力或本轮 Compiler 需求。

## 7. AI 与用户分流体系

### 7.1 AI 通用策略

DNS：`openai`, `anthropic`, `google-deepmind` → `dns-ai`（移除 ECS）。Route：上述域名集及 IP 集 `chatgpt-voice` → `dmit-vps`。AI 规则在普通用户业务及固定动作型规则之前；ECH 兼容规则更早。安全规则早于 AI，语音可能受限制，保持原设计，不擅自增加例外。

### 7.2 固定动作型（Preset Policy）

| Rule Set | 用户填写 | DNS | Route |
|---|---|---|---|
| `ech-sensitive` | 域名 | HTTPS RR → NOERROR 空响应 | 无 |
| `custom-proxy-domains` | 域名 | dns-proxy | proxy |
| `custom-direct-domains` | 域名 | dns-cn | direct |
| `custom-proxy-ips` | IP/CIDR | 无 | proxy |
| `custom-direct-ips` | IP/CIDR | 无 | direct |

五个都是真正声明、引用完整、默认不匹配的 Inline Rule Set，而非单纯注释。`rules: []` 在 1.14.3 Inline Rule Set 初始化中会报错；借鉴 singbox-confgen 使用 `rules: [{"domain_regex":["a^"]}]` 恒假占位。IP 类型的占位也暂用此正则，实际填充时替换整个 Headless Rule 为 `ip_cidr`；语义类型应按意图区分，而非用占位正则把它误分类为域名规则集。

之前按相同 Route 动作合并域名与 IP 的方案已废弃。拆分让域名策略同时明确 DNS 与 Route 的意图，IP 仅用于连接目标地址匹配。默认优先级：域名优先于 IP，同类 proxy 优先于 direct。加入标准直连域名是用户明确授权向国内 DNS 发送查询。若需要 `dns-proxy + direct` 等组合，则用自定义动作型，不改变固定策略定义。

### 7.3 自定义动作型（Custom Business Policy）

以一项应用或业务的分流意图为单位；不预设 `custom-dns-domains` 或 `custom-route` 资源。每项可直接写域名/IP 条件，也可引用公共或用户自定义 Rule Set；没有特殊解析要求时不生成 DNS Rule。约束是业务模型的选择，而非 sing-box 原生能力的完整边界。

| 部分 | 要求 |
|---|---|
| Rule Set | 可选，新建或复用；Tag 由用户命名 |
| DNS Policy | 可选；域名条件（domain/suffix/keyword/regex）及纯域名 Rule Set → 用户指定 DNS Server |
| Route Policy | 必选；域名/IP 条件及公共/自定义规则集 → 用户指定 Outbound |
| Custom Selector | 可选；用户定义候选出站及默认项，支持运行时独立切换 |

DNS 请求阶段不允许把 IP 或域名/IP 混合 Rule Set 当作普通域名匹配集；响应匹配属于通用 DNS 处理的另外一个明确职责。不要因为 Headless Rule 支持更多字段就自动拓宽该业务约束。多个业务按用户指定顺序插入；普通用户策略不得覆盖前置安全、LAN、AI，且优先于固定动作型及国内外分类。复杂的业务冲突自动解决算法未被要求。

**示例（非默认有效规则）**：某业务 `my-service` 域名由 `dns-proxy` 解析，Route 指向 `MyService` Selector，候选 `[jms-s1, jms-s2, jms-s3]`，默认 `jms-s1`，`interrupt_exist_connections: true`。Rule Set 与 Outbound 可同名（不同命名空间）。DNS Server 不随 Selector 自动切换；只有用户显式另设 DNS Server detour 指向业务组才建立此关联，默认不自动生成。

Selector 候选可引用已有节点、Selector 或 URLTest；候选不能为空、引用必须存在、default 应属于候选、禁止依赖环。稳定 Tag 与同一缓存空间是恢复选择的条件。原生 API Service / 支持相应 API 的图形客户端可提供运行时选择，具体界面尚未实测。

四个扩展区域：`dns.rules`（AI 后）、`route.rules`（AI 后）、`route.rule_set`（公共声明后）、`outbounds`（公共声明后）。参考 JSONC 提供注释示例，不预设无意义的空业务 Selector/Rule Set。Compiler 可生成同样语义的规则，不要求保留这些注释于机器交付的最终 JSON。

## 8. 规则顺序：必须保留的行为契约

以下编号仅表示优先顺序，用户扩展区不是有效规则；DNS 有效规则 13 条、Route 有效规则 15 条（无 ECS 时 DNS 少两条）。终结性规则一旦匹配，后续规则不再执行。

### 8.1 DNS Rules

| 顺序 | 条件或区域 | 动作/目标 |
|---:|---|---|
| 1 | preferred_by: dns-local | dns-local；禁用缓存、移除 ECS |
| 2 | local-names | dns-local；禁用缓存、移除 ECS |
| 3 | ech-sensitive AND HTTPS | predefined NOERROR |
| 4 | AI 域名集 | dns-ai，移除 ECS |
| 插入区 | 用户自定义 DNS Policy | 用户指定 |
| 5 | custom-proxy-domains | dns-proxy，移除 ECS |
| 6 | custom-direct-domains | dns-cn，移除 ECS |
| 7 | china-domains | dns-cn，移除 ECS |
| 8 | global | dns-proxy，移除 ECS |
| 9 | 未分类 | evaluate first，dns-proxy，无 ECS，禁用 optimistic |
| 10 | A + first NOERROR + china-ips | evaluate ecs，dns-proxy，注入 ECS，禁用 optimistic |
| 11 | ecs NOERROR + china-ips | respond ecs |
| 12 | first 存在 | respond first |
| 13 | 无可用响应 | predefined SERVFAIL |

全局 `strategy: ipv4_only`，`final: dns-proxy`。国内域名优先于 global 是已保留的规则顺序；若规则集存在交集将按照该顺序处理。

### 8.2 Route Rules

| 顺序 | 条件或区域 | 动作/目标 |
|---:|---|---|
| 1 | tun-in + IPv6 + 非 53 | pre-match reject，no_drop |
| 2 | 无条件 | sniff |
| 3 | DNS 协议 OR 53 | hijack-dns |
| 4 | 剩余 IPv6 | reject，no_drop |
| 5 | ip_is_private | direct |
| 6 | 853 OR UDP 443 OR STUN | reject |
| 7 | local-names | direct |
| 8 | AI 域名与 chatgpt-voice IP | dmit-vps |
| 插入区 | 用户自定义 Route Policy | 用户指定 |
| 9 | custom-proxy-domains | proxy |
| 10 | custom-direct-domains | direct |
| 11 | custom-proxy-ips | proxy |
| 12 | custom-direct-ips | direct |
| 13 | china-domains | direct |
| 14 | global | proxy |
| 15 | china-ips | direct |
| final | 未匹配 | final Selector，默认 proxy |

固定动作型域名策略高于固定 IP；用户自定义动作高于固定动作型；国内外已知域名分类高于通用国内 IP 分类。但在不同优先级层之间，不保证所有域名条件绝对高于所有 IP 条件（例如 AI IP 及用户显式 IP 优先于后续通用域名）。DNS 与 Route 独立执行，不能保证所有情况出口一致。

## 9. Bootstrap、API 与交付边界

- `route.default_domain_resolver: dns-cn`，代理节点内部域名解析避免依赖尚未连接的代理 DNS；属于明确的隐私例外。`route.auto_detect_interface: true`。
- `http_clients` 中 `rule-set-download` 使用 HTTP version 2、detour `proxy`、domain_resolver `dns-cn` + `ipv4_only`。`route.default_http_client` 同样引用它；规则集、Dashboard 下载共用该资源。初次启动至少要有可用代理。
- 原生 `services`：`type: api`, `tag: api`, `listen: 127.0.0.1`, `listen_port: 9090`，Dashboard enabled、path `dashboard`，HTTP Client `rule-set-download`。当前未设置 API secret；本机其他进程可能访问，后续可评估按用户生成 secret。
- **不使用 `clash_mode` DNS/Route 条件，不启用旧 `clash_api`。** Mode 值本身不改变分流，切换仅在有对应规则时生效。Selector 独立于全局模式，`final` 只控制未分类流量。使用原生 API Service/官方 Dashboard；兼容第三方 Clash Dashboard 如有需求可另议。
- 订阅输出应为合法标准 JSON，填充所有节点参数、处理 ECS 条件、移除 JSONC 注释、校验资源引用。参考 JSONC 本身不是生产配置。

## 10. Compiler 重构可据此提炼的需求（设计起点，非实现 Spec）

1. **资源管理与策略选择分离**：能够区分公共 Rule Set 的逻辑 ID、类型/内容分类、发布地址和客户端 Tag；不要把有无资源声明等同于是否启用分流。优先复用现有 Rule Set Pipeline 产物元数据，而不是在 Compiler 中重复实现上游采集、清洗、去重、编译 SRS。
2. **通用参考配置表达稳定的默认语义**：可组合的用户输入最终生成相同的关键规则优先级和动作。Policy 是组织概念，现阶段不推导出必须有通用 DSL、策略求解器或多层抽象。
3. **固定动作型填写匹配内容**：固定位置、固定动作与用户数据分离；默认不匹配。是否在编译阶段消除空规则或保留恒假占位，需另行对齐产品输出要求；当前参考 JSONC 明确保留有效占位。
4. **自定义动作型表达业务意图**：DNS 可选，Route 必选，可引用现有资源、新建 Rule Set 或业务 Selector，支持多项有序策略；不强制每个业务创建额外资源。DNS 请求阶段类型约束与 Route 的约束分开。
5. **生成时校验**：引用存在、各命名空间 Tag 唯一、保留 Tag 不冲突、类型适用、selector 无环及候选/default 有效、evaluate 标签定义先于使用，ECS 缺失时成对移除、不能输出残留占位。
6. **确定性与可测试性**：将规则顺序和场景行为作为测试依据，而非仅断言某个 JSON 文本逐字相同。保持稳定标识；业务策略切换与运行时 Selector 切换分离。
7. **外部订阅边界**：可信客户端 IP 的获得、用户认证、节点凭据和配置下发是外部输入或服务职责；Compiler 负责如何将已验证输入映射为配置。具体 API/数据模型、配置迁移策略与现有模块接口尚未讨论定稿。

上述七点是从已确认设计推导的重构审阅方向。应先基于现有代码厘清模板、Preset、用户自定义、ProxyNode 和编译接口，再确认哪些能力已有、哪些需改造、哪些不在本阶段范围。不要将其直接视为用户已批准的具体类、目录、存储 Schema 或实现计划。

## 11. 验收与验证建议

### 11.1 静态与结构验证

原讨论记录曾检查 JSONC/重复 key、Tag 唯一与命名、DNS/Route/Outbound/Rule Set/HTTP Client 引用、Selector 依赖环、evaluate 顺序、远程路径、ECS 启用与移除以及设计顺序。制作本文时重新解析了各版本文件，复核最终两版 Diff 和最终资源/规则数量。没有重新执行所有原审阅检查或实际运行 sing-box。

建议接手 Agent 使用固定测试输入生成标准 JSON，以目标版本 `sing-box check` 校验。真实节点参数从安全输入提供，不应将用户真实认证信息提交到仓库。`sing-box check` 不能代替真实网络行为验证；禁止声称静态成功等于无 DNS 泄露或准确分流。

### 11.2 场景行为矩阵（建议作为测试设计初始依据）

| 场景 | 期望/验证点 |
|---|---|
| 系统 hosts 名称、mDNS、单标签、home.arpa | 本地解析，无客户端 ECS；缓存策略正确；实际可解析性受平台影响 |
| AAAA 查询（包含 LAN/AI/国内/海外） | 继承全局 ipv4_only 时空响应 |
| TUN IPv6 TCP 非 53、IPv6 私有地址 | 前置快速拒绝；不进入业务路由 |
| IPv6 53 普通 DNS | 进入 DNS 劫持而非业务出口 |
| IPv6 字面地址代理节点 | 在本机 IPv6 可达时可建立隧道；不被业务 IPv6 拒绝误伤 |
| 已知国内、海外、AI DNS | 分别 dns-cn、dns-proxy、dns-ai，移除原请求 ECS |
| 未知 A 首次海外 IP | 仅首次查询，respond first，无客户端 ECS |
| 未知 A 首次国内 IP，二次仍匹配 | 执行 ECS 二次查询，采用 ecs |
| ECS 超时、失败、NXDOMAIN、空响应、海外 IP | 回退 first，不回退国内 DNS；验证真实核心行为 |
| 首次查询无响应 | SERVFAIL；首次有效 NXDOMAIN 则返回其语义 |
| 未知 HTTPS 含中国 ipv4hint、未知 TXT/MX | 不触发 ECS；返回首次响应；禁用 optimistic |
| 原请求自带 ECS | 首次查询移除；二次使用明确注入前缀 |
| 不同 ECS 前缀、TTL 过期 | 缓存隔离；evaluate 不采用过期 optimistic 结果 |
| 无可信中国 IPv4 | 不生成 ECS evaluate 和 ecs respond；first、SERVFAIL 保留 |
| ech-sensitive 默认/填充 | 默认无影响；仅指定域名 HTTPS RR 返回空，其他 RR 按 DNS 策略 |
| ECH 故障复现 | 获取同连接 ID 的 Reverse Mapping、Sniff、路由日志；核实最终出口 |
| 用户固定域名与 IP 冲突 | 域名优先，同类 proxy 优先；更前层规则仍可覆盖 |
| 用户自定义业务 | 可选 DNS 与必选 Route 的编译及优先级，复用纯域名集合 |
| 业务 Selector 切换 | 只改变对应实际出站；按设置中断旧连接；Tag 稳定时恢复选择 |
| 无 clash_mode / clash_api | 规则和原生 API 正常；界面若显示模式也不改变分流 |
| 私有 IP 与安全拒绝、ChatGPT Voice | 确认既定例外与前置拒绝的影响，不在测试中悄悄改变需求 |

建议使用可控 DNS 响应及故障注入验证边界，并补做 macOS/TUN 实际行为、ECH、原生 Dashboard、首次启动与远程规则集加载测试。共享 IP、混合响应、系统缓存、客户端自带 DoH 等属于需要特别覆盖的边界。这里尚未制定具体测试框架或 CI 改造方案。

## 12. 最终版本事实、待办与未采纳建议

### 12.1 最终用户修改

相对于上一轮统一生成的版本，[最终参考配置](config-common.jsonc)仅有两项功能/文本变化：

- 远程 `china-ips` 产物 URL 从 `stable/china-ip/ips.srs` 改为 `stable/china-ips/ips.srs`；Tag 和引用已统一。用户明确说已修改 Pipeline 的逻辑 ID。
- `experimental.clash_api` 被注释，移除 `cache_file` 后多余的逗号。原生 API Service 保留，不配置 `clash_mode`。旧注释仍有“保留基准 Clash API”字样，与有效配置不一致。

### 12.2 末次审阅提出、但未确认实施的建议

| 事项 | 当前文件 | 状态 |
|---|---|---|
| 清理旧 Clash API 注释 | 仍有已注释的旧示例 | 建议整理，不改变功能 |
| 删除空配置项 | ntp、certificate、certificate_providers、network_namespaces、endpoints 仍存在 | 建议，未采纳 |
| Hysteria2 Tag | `dmit-vps-reality-hy2` | 可改为 `dmit-vps-hy2`，需先核实外部引用；未采纳 |
| API secret | 未设置，监听本机 | 可选说明/增强，未采纳 |
| 追加 gfw、stream 公共资源 | 未声明，历史 GitHub 树核对发现产物存在 | 可选，不添加默认 DNS/Route 分流；未采纳 |
| STUN 与 ChatGPT Voice | 安全规则在 AI 之前 | 待实际验证，未决定增加例外 |
| 国内与 global 规则集冲突 | china-domains 在前 | 已知取舍，不改变顺序 |

不要把上述建议自动带入 Compiler 重构。尤其不要把 `gfw`/`stream` 的新增、DMIT 节点更名、API 认证和 Voice 安全例外视为本轮已批准要求。

### 12.3 尚未确定的实现问题

- 仓库当前实际 Config Compiler 架构、测试、ADR 与参考配置的差距；本文未重新审阅目标仓库。
- 配置模板、Preset、用户自定义业务、ProxyNode 等概念在现有业务模型中的精确接口及数据结构。
- 用户没有参考配置示例中的全部节点、组或 DNS 资源时的产品行为与迁移路径。
- 动态 ECS 的订阅服务实现、可信网络来源验证及刷新机制。
- 真实 sing-box check、SRS 内容兼容性、网络行为、GUI/API 选择验证。

## 13. 历史决策编号索引（D01—D53）

用于追溯讨论，不要求把编号转成代码任务。早期决策被后续决策取代时，以最终语义为准。

| ID | 最终语义 |
|---|---|
| D01 | 双 evaluate，命名响应与回退 |
| D02 | ECS 正常 TTL 缓存启用，取消 disable_cache |
| D03 | 两次 evaluate 禁用 optimistic |
| D04 | 保留必要的 remove_client_subnet |
| D05 | 显式 SERVFAIL |
| D06 | 删除全局 HTTPS/SVCB 过滤 |
| D07 | 独立 ech-sensitive 机制 |
| D08 | HTTPS 抑制采用 predefined + NOERROR |
| D09 | 通用参考配置定位 |
| D10 | 保留 AI 专用策略 |
| D11 | 删除其他应用预定义 DNS 分流 |
| D12 | 删除其他应用预定义 Route 分流 |
| D13 | 用户规则扩展区域 |
| D14 | 保留已有公共应用 Rule Set 声明（后续最终文件已如此实施；早期未单独确认） |
| D15 | 固定动作型有效 Placeholder |
| D16 | ech-sensitive 默认恒假，不含个人域名 |
| D17 | 被 D26 取代：Direct 域名/IP 不合并 |
| D18 | 被 D26 取代：Proxy 域名/IP 不合并 |
| D19 | 被 D30、D35 取代：不预置 custom-route |
| D20 | a^ 恒假规则实现空集合 |
| D21 | 多项用户自定义业务策略 |
| D22 | 修订：固定域名策略显式绑定 DNS/Route；自定义动作保持独立 |
| D23 | 基础安全与 AI 优先于普通用户分流 |
| D24 | 自定义动作型优先于固定动作型 |
| D25 | 域名优先，同类 Proxy 优先（由 D37 明确） |
| D26 | Direct/Proxy 重新拆分 Domains 和 IPs |
| D27 | custom-direct-domains 绑定 dns-cn + direct |
| D28 | custom-proxy-domains 绑定 dns-proxy + proxy |
| D29 | 固定 IP 集仅用于 Route |
| D30 | 自定义动作型以业务分流意图为单位 |
| D31 | DNS 可选，Route 必选 |
| D32 | 自定义 Rule Set Tag 自由命名 |
| D33 | 自定义 DNS 匹配仅域名及纯域名规则集 |
| D34 | 自定义 Route 支持域名、IP、公共/自定义规则集 |
| D35 | 不预置 custom-dns-domains 或 custom-route |
| D36 | 自定义动作型优先于固定动作型 |
| D37 | 固定动作型域名优先，同类 Proxy 优先 |
| D38 | 支持业务专用 Selector |
| D39 | Selector 候选可引用节点、Selector、URLTest |
| D40 | outbounds 用户扩展区域 |
| D41 | 用户业务 Selector 默认中断已有连接 |
| D42 | Selector 和候选 Tag 稳定 |
| D43 | DNS 不自动跟随业务 Selector |
| D44 | 删除旧非 A 查询独立分流 UNKNOWN-01 |
| D45 | ECS evaluate 加 query_type: A |
| D46 | 未知查询统一首次 evaluate 与异常处理 |
| D47 | 系统 Tag kebab-case |
| D48 | DNS Server 使用 dns- 前缀 |
| D49 | 系统 Outbound 小写 |
| D50 | china-ip → china-ips |
| D51 | 用户自定义 Tag 不强制 kebab-case |
| D52 | 同步引用；重命名阶段不随意更改上游 URL |
| D53 | 系统资源 Tag 长期稳定 |

D52 后的实际变更：用户完成 Pipeline 逻辑 ID 重命名，随后确实修改了 `china-ips` 发布路径；这是有上游变更依据的同步，不是对重命名原则的违反。D53 后补充明确不启用旧 Clash API 与 clash_mode。

## 14. 参考资料与附件

### 本轮原始资料

- `config.jsonc`：14:49 资源声明草稿。
- `config-refined.jsonc`：差异化 IPv6 版。
- `config-ipv4-only.jsonc`：修改讨论基准。
- `config-common.jsonc`：讨论结束后统一实施版。
- [config-common.jsonc](config-common.jsonc)：用户最后修订的权威参考 JSONC（随交接包提供，原样保留）。
- `solution-b-complete.md`：历史 ECH 故障与 workaround 记录（随交接包提供，用于复核历史证据，不代表当前默认配置）。

### 讨论时核对的技术资料

- [singbox-confgen DESIGN.md](https://github.com/riverscn/singbox-confgen/blob/main/DESIGN.md)
- [sing-box 官方客户端防 DNS 泄露示例](https://sing-box.sagernet.org/manual/proxy/client/#traffic-bypass-usage-for-chinese-users)
- [DNS Rule](https://sing-box.sagernet.org/configuration/dns/rule/)；[DNS Rule Action](https://sing-box.sagernet.org/configuration/dns/rule_action/)
- [Local DNS Server](https://sing-box.sagernet.org/configuration/dns/server/local/)；[Pre-match](https://sing-box.sagernet.org/configuration/shared/pre-match/)
- [Selector](https://sing-box.sagernet.org/configuration/outbound/selector/)；[Cache File](https://sing-box.sagernet.org/configuration/experimental/cache-file/)
- v1.14.3 源码：[DNS client：缓存键、策略与 HTTPS hint](https://github.com/SagerNet/sing-box/blob/v1.14.3/dns/client.go)；[DNS router：evaluate/route/respond](https://github.com/SagerNet/sing-box/blob/v1.14.3/dns/router.go)；[DNSResponseAddresses](https://github.com/SagerNet/sing-box/blob/v1.14.3/adapter/inbound.go)；[local preferred](https://github.com/SagerNet/sing-box/blob/v1.14.3/dns/transport/local/local_preferred.go)；[Route Reverse Mapping](https://github.com/SagerNet/sing-box/blob/v1.14.3/route/route.go)；[TLS Sniff](https://github.com/SagerNet/sing-box/blob/v1.14.3/common/sniff/tls.go)；[域名匹配](https://github.com/SagerNet/sing-box/blob/v1.14.3/route/rule/rule_item_domain.go)；[Inline Rule Set 非空约束](https://github.com/SagerNet/sing-box/blob/v1.14.3/route/rule/rule_set_local.go)
- [Rule Set 发布仓库](https://github.com/wangyingang/sing-box-rule-artifacts/tree/main/stable)

技术资料用于解释已讨论设计；本文未重新查询最新上游版本，不应视为对未来 sing-box 版本的兼容承诺。

---

**交接结论**：客户端参考配置的业务语义及顺序已经基本收敛；下一步是以当前仓库事实为基础，确定 Config Compiler 的重构边界、业务概念及实现 Spec，再以参考配置和场景矩阵验证生成产物。不是简单地将 753 行 JSONC 拷贝到代码中，也不是扩张为一个通用网络策略语言。
