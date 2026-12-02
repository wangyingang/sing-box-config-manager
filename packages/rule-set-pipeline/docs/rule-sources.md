# 公共规则集来源与 YAML 配置

生产写操作从源码仓库 `wangyingang/sing-box-config-manager` 的 `main` 当前 commit 读取 [`config/rulesets.yml`](../config/rulesets.yml)，并在关键提交前重新核对。旧 checkout、旧事件和 rerun 不能授权重放旧定义。正常操作不需要手填配置路径、binary、状态目录或 Git head。

草稿文件只用于 sync 预览，不能授权正式写入：

```sh
pnpm rules sync --config /path/to/rulesets-draft.yml --dry-run --json
```

草稿可从 [`config/rulesets.yml`](../config/rulesets.yml) 复制并编辑。隔离样例 [`samples/rulesets.example.yml`](../samples/rulesets.example.yml) 的目标是 `acceptance-example`，须使用匹配的已准备隔离环境，不能据此写生产目标。

正式配置和样例使用 `schemaVersion: 4` 并关联[通用 Schema](../config/rulesets.schema.json)。`candidateRetentionDays` 必须为正整数，正式值为 30 天。`ruleSets` 按规则集 ID 声明，显式的 `ruleSets: {}` 表示删除全部受管规则。旧配置、未知字段、重复键、无效来源引用及重叠的最终文件路径会在上游获取和写入前被拒绝。错误包含 YAML 行列号和字段路径。

每集从一个来源选择整份文件或命名列表，可按格式筛选。构建将结果写到 `<publishPath>/<artifact>.json` 和 `<publishPath>/<artifact>.srs`，基名最多 250 个字符，可使用小写 ASCII 字母、数字、连字符和下划线。更新已有交付时，Pipeline 核对这两个稳定地址与当前交付记录一致。

正式配置保留 16 个独立的 `stable/<id>` 目录。`china-ips` 与 `chatgpt-voice` 的基名为 `ips`，其余 14 集为 `domains`。`global` 选择 V2Fly 的 `geolocation-!cn`，其余 V2Fly 集选择同名列表。客户端配置决定规则的用途和匹配顺序。

- `gfw` 从 GitHub 分支读取逐行域名后缀。[Loyalsoldier 的 `release:gfw.txt`](https://github.com/Loyalsoldier/v2ray-rules-dat/blob/release/gfw.txt)
- `onedrive` 从 Clash 清单选择 `DOMAIN-SUFFIX` 和 `DOMAIN-KEYWORD`。[blackmatrix7 的 `master:rule/Clash/OneDrive/OneDrive.list`](https://github.com/blackmatrix7/ios_rule_script/blob/master/rule/Clash/OneDrive/OneDrive.list)
- `stream` 从 GitHub 分支读取 sing-box Source Format v2，保留精确域名、后缀和关键词的原生匹配结构。[Sukka 的 `master:sing-box/non_ip/stream.json`](https://github.com/SukkaLab/ruleset.skk.moe/blob/master/sing-box/non_ip/stream.json)
- `china-ips` 从 GitHub 分支读取逐行 IPv4/IPv6 CIDR。[gaoyifan 的 `ip-lists:china46.txt`](https://github.com/gaoyifan/china-operator-ip/blob/ip-lists/china46.txt)
- `china-domains` 从 GitHub 分支读取 `sing-box-srs`。Pipeline 按 commit 下载并保存原始 SRS，用 sing-box 解码后保留规则结构，交付 v4 JSON 和重新编译的 SRS。解码失败或规则超出 Source Format v4 时，整份输入构建失败。中断恢复使用候选保存的原始输入。[SagerNet 的 `rule-set:geosite-geolocation-cn.srs`](https://github.com/SagerNet/sing-geosite/blob/rule-set/geosite-geolocation-cn.srs)
- `chatgpt-voice` 从固定 URL 读取 IPv4/IPv6 CIDR。客户端策略可另按 OpenAI 网络说明约束 UDP 3478 或 TCP 443。[OpenAI 官方输入](https://openai.com/chatgpt-voice.json) · [OpenAI 网络说明](https://help.openai.com/en/articles/9247338-network-recommendations-for-chatgpt-errors-on-web-and-apps#chatgpt-voice-firewall-settings)

输入绑定取决于获取方式、来源地址、文件路径、格式、命名列表和过滤条件。实质换源会在接受新定义时撤销旧 pin。别名、注释、排列和保留期调整保持控制状态，Git 分支或固定 URL 内容变化按常规同步处理。稳定路径另做交付兼容检查。

## 在隔离目标同步混合规则集

将下面的编辑器指令与 [v4 Schema](../config/rulesets.schema.json) 一起使用。示例适用于配置与 Schema 同目录的情况。支持 YAML Language Server 的编辑器会补全固定字段和枚举，并提示结构错误。`sync` 使用同一份 Schema，同步前继续检查 source 引用、实际输入格式和最终文件路径。诊断包含 YAML 行列号和字段路径。

`sync` 支持最小 v4 配置。使用 `fetch.method: url` 从固定 HTTPS 地址读取整份 `sing-box-source-json`，在 `publishPath` 下发布以 `artifact` 命名的 JSON 和 SRS。将下例中的 URL 换成实际端点，并准备[同名隔离目标](operations.md#环境与远端状态)。

```yaml
# yaml-language-server: $schema=./rulesets.schema.json
schemaVersion: 4
candidateRetentionDays: 30
target:
  repository: wangyingang/sing-box-rule-artifacts
  branch: acceptance-mixed
sources:
  example:
    fetch:
      method: url
      url: https://rules.example.test/mixed.json
    format: sing-box-source-json
ruleSets:
  example-mixed:
    data:
      source: example
    publishPath: stable/example-mixed
    artifact: mixed
```

规则集可以共用 `publishPath`，各集使用不同的 `artifact`。例如将 `domains` 和 `ips` 发布到 `stable/shared`，订阅地址分别以 `domains.json`、`domains.srs`、`ips.json` 和 `ips.srs` 结尾。移除一集只撤销该集的文件和交付记录。

reader 接受 UTF-8 JSON 格式的 sing-box Source Format v2 和 v4。顶层须包含整数 `version` 和 `rules` 数组，所有对象的键必须唯一。交付统一生成 Source Format v4。规则可使用 v4 的原生匹配字段，包括域名、源与目标 IP、端口、DNS query type、网络、进程、包名和接口条件。默认规则保留原有字段分组和顶层条目边界。逻辑规则保留嵌套的 `and`、`or` 和 `invert`。例如，以下规则要求后缀和关键词同时匹配。

```json
{
  "version": 4,
  "rules": [
    {
      "type": "logical",
      "mode": "and",
      "rules": [
        { "domain_suffix": "example.test" },
        { "domain_keyword": "api" }
      ]
    },
    { "ip_cidr": ["192.0.2.0/24", "2001:db8::/32"] }
  ]
}
```

遇到不支持的字段、无效的条件结构，或原生解析器能定位到的无效值时，reader 跳过该顶层规则。原本有多条规则时，跳过后剩下的单条默认规则维持原有匹配范围，避免新触发 sing-box 对外层条件的分组合并。转换报告给出源文件、从 0 开始的规则下标、出错子条件路径及按字段汇总的数量。同步重新读取上游并发现跳过项时，`sync --json` 返回本次转换报告，即使当前交付版本可复用。候选的转换报告随其构建证据保留。空 `rules` 数组可发布为空规则集。非空输入若全部跳过，或通过结构检查的内容未能通过原生编译及任一格式的加载，构建失败并保留已有交付。[`sing-box` 1.14.4 的 SRS 字段定义](https://github.com/SagerNet/sing-box/blob/v1.14.4/common/srs/binary.go)

固定 URL 输入上限为 8 MiB。候选保存固定 URL 输入及 GitHub 分支的 `sing-box-srs` 原始字节，重试按记录的摘要和长度核对快照。其余 GitHub 分支输入按候选记录的固定 commit 重读。

新候选的 [Artifact Manifest v3](../contracts/artifact-manifest-v3.schema.json) 直接列出两种格式的固定 URL、字节数和 SHA-256。交付记录的 `subscription.formats` 列出两种格式的稳定 URL，`files` 记录实际发布文件的摘要和长度。正式配置与空目标验收见 [#174](https://github.com/wangyingang/sing-box-config-manager/issues/174)。

## 从固定 HTTPS URL 读取 DLC 和 ChatGPT Voice

在 v4 的 `sources` 中给每个固定 URL 声明 `fetch.method: url` 和 `format`。GitHub Release 附件可以使用 `releases/latest/download/...` 地址，获取过程允许有限次数的 HTTPS 跳转。配置了 `fetch.sha256Url` 时，摘要必须是单个 SHA-256 十六进制值或一行 `sha256sum` 记录。摘要不可获取、格式错误或与正文不符时，依赖该来源的规则集保留旧交付，其他来源继续同步。

```yaml
sources:
  dlc:
    fetch:
      method: url
      url: https://github.com/v2fly/domain-list-community/releases/latest/download/dlc.dat_plain.yml
      sha256Url: https://github.com/v2fly/domain-list-community/releases/latest/download/dlc.dat_plain.yml.sha256sum
    format: v2fly-dlc-yaml
  voice:
    fetch:
      method: url
      url: https://openai.com/chatgpt-voice.json
    format: openai-voice-json
ruleSets:
  openai:
    data: { source: dlc, list: openai }
    filter:
      exclude:
        tags:
          anyOf: [cn]
    publishPath: stable/openai
    artifact: domains
  voice:
    data: { source: voice }
    publishPath: stable/voice
    artifact: ips
```

`v2fly-dlc-yaml` 必须用 `data.list` 选择真实列表。`all` 也按名称查找。各规则集可独立设置 `filter.include` 或 `filter.exclude`。同一条目上 `tags.allOf` 要求所有指定标签，`tags.anyOf` 要求任一指定标签。标签精确匹配，配置中省略 `@`，`'!cn'` 是完整标签名。两种发布格式均移除属性标签。存在空列表或过滤结果为空时发布空规则集。指定列表缺失时只阻止该规则集更新。ChatGPT Voice 按整份文件读取 IPv4 和 IPv6 CIDR，省略 `data.list`。

DLC 的 [YAML 导出程序](https://github.com/v2fly/domain-list-community/blob/master/cmd/datdump/main.go) 直接在正则值后拼接属性。无法从文本区分的尾部沿用现有解析约定。符合标签语法且未转义的小写尾部按属性处理。

## 在同一 GitHub 分支选择不同文件

在 v4 配置中，`fetch.method: github-branch` 声明上游仓库及分支。每个规则集用 `data.file` 指定一个仓库内文件，用 `data.format` 选择 `clash-rule-list`、`cidr-text`、`domain-suffix-text`、`sing-box-source-json` 或 `sing-box-srs`。这些格式均读取整份文件，省略 `list`。一次同步为同一仓库和分支固定一个 commit，各规则集按该 commit 读取各自的文件。

例如，下列配置片段从同一分支选择一份 Clash 清单和一份 CIDR 文本。仓库和文件路径为示例值。

```yaml
sources:
  example:
    fetch:
      method: github-branch
      repository: example/rule-lists
      branch: main
ruleSets:
  example-domains:
    data:
      source: example
      file: rules/services.list
      format: clash-rule-list
    filter:
      include:
        type:
          anyOf: [DOMAIN-SUFFIX, DOMAIN-KEYWORD]
    publishPath: stable/example-domains
    artifact: domains
  example-networks:
    data:
      source: example
      file: rules/networks.txt
      format: cidr-text
    publishPath: stable/example-networks
    artifact: ips
```

`clash-rule-list` 读取 UTF-8 Classical 文本清单，转换 `DOMAIN`、`DOMAIN-SUFFIX`、`DOMAIN-KEYWORD`、`IP-CIDR`、`IP-CIDR6`、`SRC-IP-CIDR`、`SRC-PORT` 和 `DST-PORT`。地址规则按原类型匹配传入的源或目标 IP，客户端配置负责域名解析。可省略 `filter`，也可使用 `include.type.anyOf` 或 `exclude.type.anyOf` 选择上游类型。类型名称区分大小写，`IP-CIDR` 和 `IP-CIDR6` 分别筛选。其他类型和无法表达的修饰项按上游类型计入 `unsupportedTypeCounts`。 [Mihomo Classical 文本示例](https://wiki.metacubex.one/en/config/rule-providers/content/) · [Mihomo 匹配类型与修饰项](https://wiki.metacubex.one/en/config/rules/)

三种逐行文本格式（Clash 清单、CIDR、域名后缀）均可将空文件发布为空规则集。Clash 过滤结果为空时同样发布空规则集。选中项全部因不受支持被跳过时，本次构建失败。已有的两种订阅仍提供上一版，首次构建则等待后续成功，一次同步中的独立文件可继续交付。

## 输入与转换边界

以下为内部构建与验证能力，不能绕过五个公开业务入口直接执行运维写入。

`domain/full/keyword/regexp` 分别映射为 `domain_suffix/domain/domain_keyword/domain_regex`。每种谓词单独放在一条 Headless Rule 中，规则集合保持 OR 语义。只对同类型、同值去重，按上述类型顺序和字符串代码单元顺序排序。规范化会复制为固定 `{type, value}` 结构，调用方的对象字段顺序不影响验证或构建身份。

展开列表的 `:@attr1,@attr2` 尾部作为元数据记录。所有条目仍按各自的匹配类型转换。正则末尾的未转义 `:@attr1,@attr2` 按属性语法读取，属性名由小写 ASCII 字母、数字或 `!` 组成。正文保留大小写、Unicode、尾点和转义。若要匹配同形字面量，可转义冒号，例如用 `\:@cn` 匹配 `:@cn`。空值、非法字符、域名空 label／非法边界／超长 label 均失败。正则不使用 JavaScript 引擎预判，目标 Go 引擎由原生加载步骤检查。1.14.4 在 regexp 匹配前将请求域名转为小写，但不改写表达式；大写字面表达式不会因此变成大小写无关。

CIDR 输入使用固定 `ipaddr.js 2.5.0` 解析 IPv4／IPv6 并规范化地址。生成 JSON 保留去重后的独立 CIDR 条目。原生验证依赖指定的官方 1.14.4 编译器生成 SRS，再分别使用 `rule-set match` 实际加载 JSON 和 SRS。真实集成测试用域名、正则和双栈边界验证匹配表现。

同一次 `sync`、`pin`、`resume` 或 `cleanup` 中，后续阶段可以复用与实际 JSON/SRS 字节、工具 SHA-256、验证策略、文件名和产物布局相符的成功证明。各阶段仍核对当前配置、规则更新控制、保留证据、订阅和写入条件。失败可重试，每次调用及重启后的恢复都重新建立操作内证明。详见[配置驱动操作契约](../contracts/rules-operations.md#远端事实与版本身份)。

YAML 解析使用固定版本的 [yaml](https://eemeli.org/yaml/)，拒绝语法错误、重复 key、未知 tag、多个文档和 alias。记录级诊断包含文件、列表、从零开始的记录 index，以及从一开始的 line／column。列表级诊断以文件与目标列表定位。

每集构建一份逻辑产物。`build.json` 记录工具内容摘要、验证策略、实际命令和两个文件的摘要。Artifact Manifest v3 记录文件格式、固定地址、字节数和 SHA-256。空列表或筛选后为空的输入可以生成空产物，所有条目因不支持而被跳过的输入使本次构建失败。
