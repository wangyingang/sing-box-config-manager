# PR #288 规则维护凭据隔离验收

[PR #288](https://github.com/wangyingang/sing-box-config-manager/pull/288) 将[规则维护工作流](../../../.github/workflows/rule-maintenance.yml)拆分为计划、只读、验收和生产 Job。最终提交 `06249cf` 与合并提交 `66e3522` 的 Git 文件树相同。合并前后均通过无待关闭工单校验。

| 核验项 | 结果 | 证据包内文件 |
| --- | --- | --- |
| 读取能力 | [R01–R12](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53117707404) 和[响应头复核](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53118331193)通过。复用内置只读身份与公开匿名读取 | `read-capability.zip` |
| 本地验证 | 模块测试 220 项、原生专项集成 151 项均通过，无跳过。另有 5 个合成场景，类型、工作流及差异检查通过。未执行全仓库本地统一验收 | `pr-288-evidence.zip` 内的 `acceptance.md`、测试日志及 `offline/checks.json` |
| 真实隔离 | [首轮](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53127958172)写入返回 401。维护者更新验收凭据后，在同一提交上用新目标复测，9 次成功、2 次按预期失败。6 次进入验收路径，5 次只读且产物分支未移动，生产 Job 全部跳过 | `pr-288-evidence.zip` 内的 `recheck-288/attempts.json` 和 `automation-06249cff1-retry/evidence.json` |
| 失败处理 | [部分失败](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53162394347)时，缺失输入的规则保留旧版本，其他规则正常交付。[重跑旧事件](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53161420114/attempts/2)读取新配置，未回退成功项或恢复删除项 | 同上 |
| 审查与合并 | [首轮云端审查](https://github.com/wangyingang/sing-box-config-manager/pull/288#issuecomment-8279296222)覆盖最终提交，无发现，未使用审查例外 | `merge.json`、`trees.txt`、`before-merge.json`、`after-merge.json` |
| CI | [PR](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53127992362) 和[合并提交](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53163272385)的 Detect changes 与 Workspace checks 通过，Native sing-box 按条件跳过 | `merge.json`、`main-ci.json`、`main-jobs.json` |

验收临时分支已清理。合并未修改规则配置，未触发规则维护工作流。两个生产开关均未设置，产物仓库 14 个分支的名称和提交与合并前一致。未执行生产写入、实际历史清理或生产权限试写。此次仅验证运行时凭据选择，未验证服务端对生产分支的权限限制。

[下载验收证据](evidence.tar.gz)。两个 ZIP 保留各阶段交付时的快照，合并状态以 `merge.json` 为准。`supplement/` 保存辅助探针源码供审阅。以下命令只解包并核验外层 16 份文件与两个内部清单。

```sh
printf '%s\n' 'abe4d9469b5d1a4537367f09477e40a08e516fe6c793ddf1f53f60ddab1b49f7  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
for name in read-capability pr-288-evidence; do
  unzip -q "$evidence_dir/$name.zip" -d "$evidence_dir/$name"
  (cd "$evidence_dir/$name" && shasum -a 256 -c SHA256SUMS)
done
```
