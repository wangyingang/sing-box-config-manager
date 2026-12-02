---
status: partially superseded by 2026-12-01 Config Compiler redesign
---

# 每次生成面向一个目标平台

## 重构决定（2026-12-01）

保留每份配置在一次生成时面向一个目标平台。用户可在 Settings 中直接切换平台，需要保留原配置时才复制。模板可按平台保留或过滤整条规则；用户明确选用的预设遇到不兼容平台时，在原位置提示，由用户修正或停用。保存草稿不改变已生效订阅。

[Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186) 已交付按目标平台过滤模板规则、诊断平台预设的能力。保存平台选择和更新生效订阅属于[配置管理需求](../architecture/config-management-redesign-web-needs.md)。

## 原决定与理由（2026-11-02）

2026-11-02 的配置管理设计访谈确认，每份 Recipe 固定一种 Client Profile。同一配置使用者的桌面和手机分别维护 Recipe、兼容性诊断和发布版本，通过模板、预设与固定节点修订复用公共内容。

这取代初稿中同一 Recipe 由交付目标选择任意 Profile 的建议。首版不引入平台条件或策略覆盖语言；更换 Profile 通过创建或复制为另一份 Recipe 表达。解析适配器从 Recipe 取得 Profile，映射到核心接口的 `CompileInput`。
