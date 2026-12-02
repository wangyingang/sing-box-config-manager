---
status: partially superseded by 2026-12-01 Config Compiler redesign
---

# 模板固定规则顺序，用户排列自己的业务

## 重构决定（2026-12-01）

保留用户编排业务和校验资源引用的能力。固定规则的顺序及 DNS、Route 两个插入位置由模板作者决定；用户只排列自己的业务一次，两类规则各自沿用这一顺序。平台预设提供一套匹配条件，用户保留出口和排序。配置下次生成时采用当前正式模板和已选预设的正式内容；更新公共模板会使原本正常的生效订阅生成失败时，阻止覆盖发布。

[Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186) 已交付按同一业务顺序插入 DNS 和 Route 规则的能力。模板和预设的草稿、发布及生效订阅检查属于[配置管理需求](../architecture/config-management-redesign-web-needs.md)。

## 原决定与理由（2026-11-02）

2026-11-02 的配置管理设计访谈确认，管理者可以通过明确入口，在 Recipe 中整体添加、移除、重排 Policy Preset 引用并编辑 Inline Rule。预设内部内容由固定模板修订维护，修改内部内容需要新模板修订。

首版沿用 Compiler 的显式有序策略步骤，不增加固定编辑区或必选、锁定预设机制。编辑自由不免除引用、DNS 响应定义顺序、DNS 客户端子网（ECS）声明和客户端能力校验；移除预设后出现诊断时，不能自动补回预设、删除依赖规则或默认为可发布。
