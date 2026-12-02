# 维护固定修订的发布与订阅渲染

本页说明旧版 Node 工具如何将固定依赖写入本地发布快照。只有这条发布路径要求原生 `sing-box check`。JSONC 调用方使用 [`exportConfig()`](jsonc-api.md#预览并导出-jsonc-模板) 获取可交付的配置，再由配置管理系统负责下载和订阅。

## 配置发布及失败后的状态

编译成功只说明配置通过 Compiler 的检查。发布还要求可信执行器对启用 ECS（DNS 查询携带的客户端网段）和关闭 ECS 两种输出分别执行真实 `sing-box check`。Node 执行器核对 binary 为 1.14.4、Schema 摘要与仓库记录一致，再在权限受限的隔离临时目录中运行检查，每个子命令超时为 30 秒，最后清理目录。

检查不会启动客户端，不能证明代理可连接、远程规则已下载或设备实际运行正常。原生 check 也不覆盖全部引用和平台限制，因此仍需 Compiler 的检查；相关反例见 [merge 审计](architecture/sing-box-merge-analysis.md#调用链与边界)。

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

## ECS 与订阅渲染

ECS 是 DNS 查询中携带的客户端网段信息。模板通过 `ecsResponseTags` 声明允许注入的顶层 `evaluate` 响应。Recipe 和结构化 Template 均不接受 `client_subnet`，也不接受客户端给出的任意 JSON 修改路径；动态参数只来自 `params.ecs`：

- `{ address, prefix }`：公网单播 IPv4 和显式的 0–32 前缀长度。Compiler 计算网络地址，设置声明位置的 `client_subnet`，移除 `remove_client_subnet`。
- `null`：清除声明位置旧的 `client_subnet`，设置 `remove_client_subnet=true`，避免沿用查询携带的 ECS。

没有默认掩码，样本的 `/24` 不是产品默认值。Compiler 不探测访问者 IP；不可靠地址应由可信入口转换为 null，直接传入错误地址会返回诊断。调用旧接口时，由宿主核验访问者地址。生成服务器自身的 IP 不能代替访问者地址。

模板声明 ECS 时，发布调用方必须提供显式校验样本地址和前缀，不能用 null 跳过启用 ECS 的检查；编译和订阅渲染可传 null。校验样本不必是实际订阅者地址，ECS 地址不保存到 Recipe。删除声明所需的 `evaluate` 后，即使参数为 null 也会报错，不自动关闭这一约束。

`renderSubscription` 从可信发布快照生成配置，先核对摘要及 Compiler、Schema、能力表版本，再仅修改声明的 ECS 字段并执行静态校验。它不读取最新草稿、不重新解析节点或模板、不调用 binary。快照或版本不匹配时失败，需要修复或重新发布，不自动改为编译最新草稿。

两种 ECS 输出保留相同规则与顺序。关闭 ECS 后仍可能再次查询同一上游，这是保持既有步骤和受限订阅修改范围的选择。本地发布工具只写文件。设备订阅地址及 HTTP 响应由配置管理系统负责。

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

## 验证旧发布工具

在本模块目录运行 `pnpm check` 可执行类型检查、常规测试和构建。要核对旧发布快照的原生检查与本地发布行为，请在同一目录运行：

```sh
SING_BOX_TEST_BINARY=/absolute/path/to/sing-box pnpm test:integration
```

该命令需要与固定 Schema 对应的 1.14.4 可执行文件。JSONC 模板的公开接口离线回归使用[模块 README 的命令](../README.md#安装与检查)。
