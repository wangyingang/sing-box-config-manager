# Glossary Map

## Contexts

- [规则生产](packages/rule-set-pipeline/GLOSSARY.md)：Rule Set Pipeline 生产公共规则集，按稳定地址交付当前的 JSON 和 SRS 规则文件。规则内容描述哪些目标可以匹配。
- [配置管理](apps/web/GLOSSARY.md)：管理用户的配置草稿、已生效设置、机场订阅、模板与平台预设。每次生成前，配置管理系统取得本次使用的模板、节点连接参数、配置内引用、规则集目录、目标 Schema 和可信请求参数，交给 Config Compiler。
- [配置编译](packages/config-compiler/GLOSSARY.md)：Config Compiler 读取模板，按用户的业务顺序组合 DNS 和 Route 规则，提供预览、有限推演和校验结果。通过业务校验和目标 Schema 校验后，生成可交付的 sing-box 客户端配置。登录授权和订阅交付归配置管理。

开发 Web App 的配置生成功能时，从 [Compiler README](packages/config-compiler/README.md) 开始。Web App 把模板、用户选好的节点和分流策略交给 Compiler，取回 sing-box 客户端配置。这条调用路径已通过 [Spec #186 验收](https://github.com/wangyingang/sing-box-config-manager/issues/186)。旧版 Recipe 要求按修订号查找模板和节点，改用 JSONC 模板的原因见[第三阶段访谈](docs/architecture/config-compiler-redesign-stage-3.md)。

## 架构决策

全局 ADR 位于根 `docs/adr/`，上下文 ADR 放在对应模块的 `docs/adr/`。以下记录保留原决定及后续修正：

- [共享节点与本地引用](docs/adr/0001-shared-node-revisions.md)、[用户与管理员的管理权限](docs/adr/0002-admin-managed-configurations.md)
- [每份配置的目标平台](docs/adr/0003-profile-bound-recipes.md)、[模板与用户业务的排序边界](docs/adr/0004-recipe-controls-preset-order.md)
- [草稿、校验与交付](docs/adr/0005-structurally-valid-drafts.md)、[公共规则集的稳定订阅](docs/adr/0006-follow-active-rule-subscriptions.md)

重构前的跨上下文设计见[配置数据契约设计与实施计划（M2）](docs/architecture/m2-contract-plan.md)。
