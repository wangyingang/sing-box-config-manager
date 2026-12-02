# PR #260 DNS 有限推演验收

PR #260 已合入 `main`。合并提交 `408777a` 与云端复审的提交 `8d11a72` 源码树一致。在合并提交上重新构建公开包并通过类型检查，本次验收使用该公开包。[PR #260](https://github.com/wangyingang/sing-box-config-manager/pull/260) · [父 Spec #186](https://github.com/wangyingang/sing-box-config-manager/issues/186)

## DNS 分支与覆盖来源

基线 `b480f7b` 在两组输入上均报告第 1 条完全覆盖业务 `voice`。合并后，匹配 US 域名的正则使 US 请求在第 0 条停为未知，EU 请求被第 1 条拒绝。未知远端规则集的命中分支停为未知，未命中分支被第 1 条拒绝。两种输入均只按分支条件报告部分覆盖。分别移除 `speculative` 后，第 1 条仍然完全覆盖。

| 合并后的离线检查 | 结果 | 包内证据 |
| --- | --- | --- |
| 两组反例、三个对照，以及 #252、#254、#256、#258 的既有回归 | 22/22 通过。逐组输出与 PR head 一致，推演前后的导出 JSON 和完整版本一致 | `main/*-coverage.out`、`main/coverage-consistency.out` |
| 公开包 DNS 测试 | 61/61 通过，零跳过。包含首轮审查指出的域名 AND、重叠列表和单值与单元素数组的等价写法 | `main/public.log` |
| 256 份配置与 4,096 个具体请求 | 45 份配置报告完全覆盖，所有相应受检请求均到达报告所列的前序规则。该组合检查使用宽松的调用方测试 Schema；前述 22 组使用完整的 1.14.4 Schema | `main/consistency-grid.out` |

PR head 的 Compiler 源码测试 335/335 通过。根目录保留修复前、首轮审查反例和 PR head 的运行记录，`main/` 保存合并后重新执行的结果。[公开包回归源码](../../../packages/config-compiler/test/package/dns-unsupported-coverage.test.mjs)

## Spec #186 的既有验收场景

合并后重放的 25 项公开包检查全部通过，零跳过。`main/matrix.tap` 用例 12–16、20 核对模板读取；1–2 核对预览和业务顺序；17、21、23 及 DNS 回归核对错误、未知分支与直接导出；18 及 `main/integration.out` 核对已解析节点输入与离线约束。沙箱探针确认网络访问及执行非 Node 命令均被拒绝。

| 业务场景 | 合并后的证据 |
| --- | --- |
| GitHub 分流、AI 共用出口与规则集裁剪 | 矩阵 7、18–19、25 |
| 刷新设备订阅 | `main/spec-186-refresh.out`，分别使用可信网段和 `null` |
| 可选组成员引起 DNS 循环 | 矩阵 5 |
| 两项业务共用一份规则集与下载客户端 | 矩阵 9–11、24 |
| 显式切换版本线 | 矩阵 8，1.15 使用调用方测试 Schema |
| 前序模板覆盖语音业务 | 矩阵 22 |
| ECS 二次查询与回退 | 矩阵 3–4、6、25 |

PR 和合并提交的 Detect changes 与 Workspace checks 均通过，Native sing-box 按工作流跳过。首轮两项 P2 均已修复，复审覆盖 `8d11a72`，无新增发现。[PR CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46855092457) · [合并提交 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46856343192) · [云端复审](https://github.com/wangyingang/sing-box-config-manager/pull/260#issuecomment-7341633137)

[下载验收证据](evidence.tar.gz)。从本目录执行以下命令可校验归档及包内 53 份文件。

```sh
printf '%s\n' '76def50bc9e40797b2153c350de63f3031157303e8efd50d714f5f74fc82de82  evidence.tar.gz' | shasum -a 256 -c
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
