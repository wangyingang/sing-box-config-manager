# 配置管理 Web App

`apps/web` 为计划中的多人配置管理应用预留工作区。目前只有包声明和对 Config Compiler 的工作区依赖，尚无可启动的页面、登录服务、数据库或设备订阅端点。

## 应用将负责什么

普通用户登录后可管理自己的机场订阅、节点和多份客户端配置。刷新一次机场订阅，同一用户的配置可共享更新后的连接参数；节点在每份配置里的 tag 和分组由该配置维护。管理员发布公共模板和平台预设，也可以代管用户配置。

生成时，应用将 JSONC 模板、已经解析的节点和用户选择交给 Compiler，读取预览或导出结果。草稿保存、更新生效设置，以及通过稳定地址向设备提供完整配置，均由应用负责。[配置管理需求](../../docs/architecture/config-management-redesign-web-needs.md) · [Compiler 接入示例](../../packages/config-compiler/README.md)

## 验证工作区依赖

安装依赖后，在仓库根目录执行：

```sh
pnpm build
pnpm smoke:workspace
```

检查会在 Web App 工作区创建临时调用示例，验证 Compiler 的包导入、TypeScript 类型和浏览器打包。当前没有 Web App 开发服务器命令。
