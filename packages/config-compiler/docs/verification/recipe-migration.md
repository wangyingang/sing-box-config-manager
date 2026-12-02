# 旧配置样本迁移验收

2026-11-03，五份旧配置候选保持生成语义并通过原生 check。旧 Android 样本仍含不支持的进程规则，正式 compile/发布会拒绝它；不为通过测试而静默删除规则。设备运行和线上订阅尚未验收。

- [1.14.4 merge 源码审计](../architecture/sing-box-merge-analysis.md)
- [配置组合、ECS 与发布契约（D06）](../architecture/config-composition-design.md)
- [2026-11-02 原始验收与后续配置数据契约计划](../architecture/d06-validation.md)
- [固定 Schema 来源与许可证](../../schemas/README.md)

## 五份样本迁移与 Recipe 发布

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
本次在本地临时目录验证了发布适配器。设备运行、代理连通性、线上订阅以及规则集的生产和交付不在当次验收范围内。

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

## 重新导入脱敏样本

在模块目录执行：

```sh
python3 scripts/import-legacy-fixtures.py \
  --config-repo /absolute/path/to/sing-box-config \
  --rule-repo /absolute/path/to/sing-box-geosite \
  --sing-box /absolute/path/to/sing-box
```

这是有意更新样本的操作；日常测试不读取旧仓库。
