# PR #250 查询类型条件下的 DNS 精确域名推演验收

DNS 规则附带 `query_type` 时，命中仍保留原请求的精确域名约束；未命中不会把查询类型不符误判为域名不符。异域输入保留查询后默认、跳过查询后拒绝、两条都未命中后默认三类路径，同域输入保留查询后拒绝及其他可达路径。四份有效配置均可在推演前直接导出。[工单 #244](https://github.com/wangyingang/sing-box-config-manager/issues/244) 三项验收均通过，已以 `COMPLETED` 关闭。[PR #250](https://github.com/wangyingang/sing-box-config-manager/pull/250) 已合入 `main`。

| 验证对象 | 提交 |
| --- | --- |
| PR head、本地常规检查与云端审查 | `8a33355aebfe486ab6fee12f369a4efb4ca80472` |
| PR CI 检出的测试合并提交 | `1a21e7a714078cb4e7794aeeeaad6498c42e4e9c` |
| 实际合入 main 的提交与合并后离线回归 | `1e45bc5ccd3ce78f25d7d6ad35a58e71f7a95af5` |
| 合并后补充 CI 的目标提交（运行已取消） | `9f31d63a5e27ec56b43c3103190629b52133d29d` |

- 四种输入交叉覆盖查询类型位于规则 0 / 1、拒绝域名为 `b.example` / `a.example`。每份枚举三个域名的 A / AAAA，共 24 个具体请求；逐一核对规则 0 查询和最终动作，并要求每条报告分支具有具体请求见证。新增四项及既有 DNS 推演共 52 项测试通过，Compiler 类型检查通过。
- 从 Web App 工作区通过公开包 `@sing-box-config-manager/config-compiler` 加载构建产物，交入完整 1.14.4 Schema 和内存输入。在禁网且禁止外部程序执行的环境中，PR head 与实际合并提交各通过四项回归，探针均被 `EPERM` 拒绝。合并后另执行 Compiler 构建和类型检查，均通过。
- 本地统一入口 `verify.mjs --check-only` 记录干净 PR head：`pnpm check` 退出 0，工具 167、Compiler 328、Pipeline 204 项通过，Pipeline 2 项因未设置 `SING_BOX_TEST_BINARY` 跳过。统一入口要求零跳过，原 `summary.json` 的总状态保留为 `failed`，不将其描述为全部通过。原始证据及其校验和完整保留在 `task-verification/`。
- [PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46756590982) Workspace checks 通过：702 项通过、2 项既有 Pipeline 原生测试跳过、0 失败；Native sing-box job 按 PR 策略跳过。
- 合并提交的[自动 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46757636394) 因随后 main 更新被取消。随后针对 `9f31d63` 启动的[补充 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46757941474) 也被并行的 main 更新取消，未执行测试。不将两次取消的运行描述为通过；本工单已由 PR CI 与合并后的公开包离线回归覆盖。取消状态与当时 main CI 列表见 `records/`。
- 本地 Standards / Spec 双轴审查均为 0 findings。[首轮云端 Codex review](https://github.com/wangyingang/sing-box-config-manager/pull/250#issuecomment-7327337368) 覆盖 PR head，无 findings、行内评论或 review threads。合并后的 DNS 文件还包含此前 #241 的规则集错误映射修复；与 PR head 的差异及逐文件摘要见 `records/head-to-merged-dns.diff` 和 `records/merged-source-identity.json`。本次域名约束修复与测试在 `9f31d63` 上保持不变。

未执行完整原生 sing-box 集成或真实网络验证；这两项不属于 #244 的离线有限推演验收。合并前后工单关联校验均通过。

[下载验收证据](evidence.tar.gz)。包内 `SHA256SUMS` 覆盖 43 份文件，包括原始测试日志、公开包回归、隔离策略与探针、源码身份、CI 与审查快照、工单验收正文和合并前后核验。

```sh
echo 'ed256bd67c2fe61001f69d4a8fd78ddb14a266f999309fc0f53fb46d8726f379  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
