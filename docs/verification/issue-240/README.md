# #240 DNS evaluate 服务器引用回归

DNS 预览复用推演已有的字段名规范化。引用校验读取同一份预览，并从模板原字段取得诊断路径。导出保留输入字段拼写，不再允许引用缺失 DNS 服务器的 `evaluate` 规则绕过校验。[工单 #240](https://github.com/wangyingang/sing-box-config-manager/issues/240)；父工单 [#186](https://github.com/wangyingang/sing-box-config-manager/issues/186) 保持开放。

## 四组公开接口输入

四组均使用 `macos-standalone`、版本 `1.14.4`，模板只声明服务器 `chosen`，第 0 条规则对精确域名 `docs.example` 执行 `evaluate`，响应命名为 `answer`。每份输入的 Schema 只接受对应字段拼写。测试定义见 [template-dns-evaluate-reference.test.ts](../../../packages/config-compiler/test/template-dns-evaluate-reference.test.ts)。

| 规则字段 | 服务器值 | 预览与原文诊断 | 先直接导出，再推演 |
| --- | --- | --- | --- |
| `dns.rules` + `action` / `server` | `missing` | `evaluate`；错误路径 `/dns/rules/0/server` | 导出失败；命中为 `invalid-rule`，未命中为默认 `chosen` |
| `dns.RULES` + `action` / `server` | `missing` | `evaluate`；错误路径 `/dns/RULES/0/server` | 同上 |
| `dns.RULES` + `ACTION` / `SERVER` | `missing` | `evaluate`；错误路径 `/dns/RULES/0/SERVER` | 同上 |
| `dns.RULES` + `ACTION` / `SERVER` | `chosen` | `evaluate`，指向 `chosen`；无诊断 | 导出成功且保留原拼写；推演查询 `chosen` |

三组错误输入都断言条件只有精确域名、错误为 `REFERENCE_MISSING` 且包含原文行号、分支关联原诊断，并且没有向 `missing` 查询的步骤。有效输入同时覆盖查询响应可用与不可用两条分支。导出前不运行推演，推演后导出结果不变。

## 验证证据

源码提交为 `cad2f28fbe03fb7aac549c1f5b7101b5ed86c11b`。修复前四项定向回归为 2 项通过、2 项失败，全大写动作字段被放入匹配条件。修复后：

- Compiler 类型检查、构建通过；全部 324 项常规测试通过，零失败、零跳过。
- 构建后从包名 `@sing-box-config-manager/config-compiler` 导入，四项断言全部通过。测试仅把已提交测试的入口替换为包名，并去除 TypeScript 类型。
- macOS 沙盒禁止全部网络访问，仅允许执行本次 Node.js。联网和非 Node 进程执行探针均返回 `EPERM`；测试不能执行原生 sing-box。
- 未运行完整本地工作区验收或原生 sing-box 集成测试。本次针对公开接口的离线回归，不包含实际 DNS 查询或设备行为验证。

[证据包](evidence.tar.gz) 收录修复前失败日志、Compiler 测试与构建日志、公开包入口测试、沙盒策略、环境探针、源码身份和文件 SHA-256。包内 `SHA256SUMS` 用于核验解压后的文件。

重放公开包测试时，先构建 Compiler，再将包内 `public-api.test.mjs` 与 `preflight.mjs` 放入 `packages/config-compiler/.verification/issue-240/`，以便包名通过 package self-reference 解析。沙盒策略中的 Node 路径须与重放时 `process.execPath` 一致，然后执行：

```sh
sandbox-exec -f /path/to/offline.sb /absolute/path/to/node packages/config-compiler/.verification/issue-240/preflight.mjs
sandbox-exec -f /path/to/offline.sb /absolute/path/to/node --test packages/config-compiler/.verification/issue-240/public-api.test.mjs
```

## 合并与收尾

[PR #246](https://github.com/wangyingang/sing-box-config-manager/pull/246) 已 squash 合入 `main`，合并提交为 `5329066723666662e43b3a89b351db8f713a6949`，Git 树与云端审查覆盖的 PR head `17e19e0960b9c0acfee99204c1b3e19e6db4a183` 相同。#240 的三项验收已全部勾选，并以 `COMPLETED` 关闭；#186 保持开放。合并前后关闭关联校验通过，关联集合仅有 #240。

[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46754260827) 的 Detect changes、Workspace checks 通过，Native sing-box 按工作流条件跳过。[云端 Codex review](https://github.com/wangyingang/sing-box-config-manager/pull/246#issuecomment-7327025888) 覆盖上述 PR head，无 findings、行内 comments 或 review threads。没有追加源码修改或新的本地测试运行。

[收尾证据包](closeout-evidence.tar.gz) 保存任务 worktree 中全部 18 份验收材料、原始 CI 与审查记录、合并工具报告、已完成的工单正文及合并后关联校验。包内 `SHA256SUMS` 用于校验全部文件；清理任务工作区前从最新 `origin/main` 读取归档并核验，再将已归档的本任务临时证据移至废纸篓。分支、worktree 清理和 main 同步的最终结果记录在 PR 与工单评论中。
