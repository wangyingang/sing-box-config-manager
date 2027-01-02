# Rule Set Pipeline 正式凭据隔离与迁移验收（3B）

截至 2027-01-02 08:44:09 UTC，正式环境来源限制、工作流接入、凭据作用域迁移和非写入验收均通过。**M30 身份认证暂缓，M31 生产写入未执行。** 本次没有验证正式 PAT 的有效性、实际写权限或迁移后的生产交付能力。两个生产开关均未设置。

## 部署与验收时间线

源码仓库为 `wangyingang/sing-box-config-manager`。复核基线 [d23c2af](https://github.com/wangyingang/sing-box-config-manager/commit/d23c2af15c1a61475a32e3bbcfcdf8fe8e0d88e7) 相对 #290 合并提交只增加该 PR 的验收记录和证据包。下表中的 PR 最终提交与对应合并提交具有相同的 Git 文件树。完整提交、树及归档摘要见包内 `final/source.json`。

| 阶段 | 验收结果 | 复查入口 |
| --- | --- | --- |
| 3A 前置基线 | R01–R12 通过。读操作使用内置身份或匿名访问。首次隔离写入 401，维护者更新验收凭据后复测通过。220 项模块测试和 151 项原生测试仅作历史基线 | [#288](../pr-288/README.md) · `06249cf` → `66e3522` |
| 一 · B01–B18 | 独立仓库使用无权限标记。49 个 Run 共 52 次执行，32 次成功、16 次预期失败、4 次初版探针错误。修正未定义变量处理后，15 个兼容性场景全量复测通过 | `stage-1/environment-validation.zip` 内的 `report.md`、`first-errors.json` 和 `runs/` |
| 二 · F01–F03 | [main 绑定环境可见标记，无环境对照不可见](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53171921473)。[非 main 来源](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53171928098)由平台拒绝，受保护步骤未启动 | [#289](../pr-289/README.md) · `b6c949a` → `813179f` |
| 三 · 正式接入 | 移除来源探针。222 项模块测试通过，12 种错误配置和 4 种合成凭据异常被拒绝。隔离生命周期 10 个 Run 共 11 次执行，9 次成功，2 次预期失败。5 次只读、6 次隔离验收，生产 Job 均跳过 | [#290](../pr-290/README.md) · `ffa72f3` → `84bbaf9`。类型、actionlint、独立和云端审查、CI 及跳过项见各 PR 记录 |
| 四 · M01–M29 | 完成正式 Secret 迁移。两次手动非写入运行及首次自然定时运行均符合预期 | `stage-4/` 和下表 |

阶段一 B08 证明同一仓库的其他 main 工作流也可以申请该环境。B17 验证了仓库值在排队时读取，环境值在 Job 启动时读取。B14 的模拟定时输入只覆盖策略，真实事件见 M28。临时仓库已删除，历史运行以包内记录为准。

## 阶段四的迁移与非写入验收

#289 和 #290 的历史快照形成时，正式 Secret 尚在仓库级。初次前置检查因维护者未确认恢复条件暂停。确认可以重新录入后重新核对，在 2027-01-01 18:40:39 UTC 删除仓库级正式 Secret，返回 HTTP 204。维护者随后在正式环境录入，创建和更新时间均为同日 19:08:16 UTC。未恢复仓库级同名副本。删除前后及录入后首轮核对的 649 条运行一致，随后只增加 M26、M27。

| 项目 | 实际结果 | 包内证据（相对 `stage-4/`） |
| --- | --- | --- |
| M01–M25 | 准备、删除、录入及两级清单回读，未发现跨窗口的在途运行。独立复核没有再次执行删除 | `migration.zip` 内的 `README.md`、`prior/`、`M11.json`、`M24-*.json` 和独立目录 `independent-review/` |
| [M26 · status](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53185693629) | 16 项已交付，无配置差异，18 个候选可选 | `migration.zip` 内的 `M26/`、运行快照和原始 Artifact |
| [M27 · sync 预览](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53185961815) | 16 项 planned，当前版本与 M26 一致，未应用 | 同包 `M27/`、运行快照和原始 Artifact |
| [M28 · 自然 schedule](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53228183317) | `schedule-disabled`，sync 与 cleanup 均为 disabled，退出码均为 0 | `schedule-final.zip` 内的 `verification.json`、`jobs.json`、摘要与业务结果 |
| M29 | 同名正式 Secret 仅见于环境级。元数据不能证明实际存入的 PAT 身份 | `migration.zip` 内的 `M13-final.json` 及最终快照 |

三次运行均为 main 首次尝试，事件、工作流、checkout 及配置修订均为 `d23c2af`。plan、read_only 成功，production、acceptance 跳过，均未申请正式环境。三个原始 Artifact 的 SHA-256 与记录的 GitHub 摘要一致。

M28 于北京时间 2027-01-02 09:15:38 创建，较计划 04:23 晚 4 小时 52 分 38 秒，执行 35 秒。早期的待观察记录及调度调查保存在 `schedule-observation/` 和 `schedule-timing/`。最终结果以 `schedule-final.zip` 为准。已有时间记录无法确定延迟原因。

## 最终保护状态与清理

- `rules-production` 仅允许 Branch `main`，无标签、审批、等待或自定义规则，禁止管理员绕过。仅[生产 Job](../../../.github/workflows/rule-maintenance.yml#L142) 声明该环境及 `deployment: false`。没有新增 Deployment，是否请求环境结合 Job 和工作流判断。
- `RULE_ARTIFACT_TOKEN` 只映射至生产业务步骤。仓库级 `RULE_ACCEPTANCE_TOKEN` 只映射至隔离验收业务步骤。仍需审查所有可在 main 运行的工作流。此次未核实旧 PAT 是否已撤销。
- 两级变量清单为空。`wangyingang/sing-box-rule-artifacts` 的 14 条分支名称及 SHA 与 M28 快照一致，包括 main `9d9d987` 和 candidates `9126724`。分时快照仅说明采样点一致。
- 对照 M24 最终的 651 条运行，本轮 7 页共 653 条。原记录未发现缺失、重跑或状态变化，新增 M28 及[定时 CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/53225928811)，无在途运行。未重跑历史业务验收或完整本地套件。
- B18 保留删除回执及名称和 ID 查询结果。F01–F03 的标记、测试分支和阶段三临时验收分支已清理。源码仓库仅余 main。M28 轮询已停止。保留原有产物分支和历史运行。

`final/` 包含设置、工作流、运行、产物和清理清单。`verification.json` 记录封包时点，V13、V14 分别标记暂缓和未执行。V22–V30 的审查、提交、远端回读、CI 和本地清理以交付回执为准。远端核验完成前保留本地原件。

## 证据校验

[下载证据包](evidence.tar.gz)。`index.json` 记录原始 ZIP 摘要、历史归档位置和各阶段证据索引。三个原始 ZIP 均保留封包时的报告与清单。以下命令在下载目录验证外层摘要、29 个文件及内部清单。

```sh
set -eu
printf '%s\n' '3d20a12ed19b72ca95dc87ff3ed3c8959fa9410e26c1efbbb42c1f690402815c  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
cd "$evidence_dir"
shasum -a 256 -c SHA256SUMS
for archive in stage-1/environment-validation.zip stage-4/migration.zip stage-4/schedule-final.zip; do
  unzip -q "$archive" -d "${archive%.zip}"
done
find . -name SHA256SUMS -print | while IFS= read -r list; do
  (cd "$(dirname "$list")" && shasum -a 256 -c SHA256SUMS)
done
```
