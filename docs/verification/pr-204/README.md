# PR #204 业务规则排序与导出验收

[PR #204](https://github.com/wangyingang/sing-box-config-manager/pull/204) 让 Config Compiler 从一份有序业务输入生成 DNS 和 Route 规则。各侧使用独立条件和动作，规则在模板标记处插入。草稿预览保留规则来源及错误位置，修正后可直接导出。

| 对象 | 提交 |
| --- | --- |
| 离线验收、CI 和云端审查覆盖的 PR head | `9ca9a665b067fae57d145095f83b249b893f5554` |
| 合入 main 的提交 | `bb95eff8a4e50fa0d769cb8ff8fdd34891b1ad00` |

两份提交的源码树一致。[#190](https://github.com/wangyingang/sing-box-config-manager/issues/190) 的四项验收条件已核对，工单以 `COMPLETED` 关闭。规则集引用、请求 ECS 处理及覆盖推演随对应工单验收。

- 禁网且无法调用 sing-box 时，8 项公开接口测试通过。测试覆盖 GitHub 和仅有 Route 的业务换序、模板固定规则顺序、条件和动作、草稿修正及 Schema 诊断。原始回归日志保留了无效正则和 IPv6 尾段校验的两项修复前失败。
- 本地常规检查 515 项通过，零失败、零跳过，包含类型检查、构建及浏览器打包。两项现有 Pipeline 测试使用本机 sing-box 1.14.4。
- GitHub 的 Detect changes 和 Workspace checks 通过。Native sing-box 作业按工作流条件跳过。完整原生集成套件未运行。[CI](https://github.com/wangyingang/sing-box-config-manager/actions/runs/46637815088)
- 云端 Codex 审查完成，无 findings、行内评论或待解决讨论。[审查摘要](https://github.com/wangyingang/sing-box-config-manager/pull/204#issuecomment-7309844613)

离线域名正则使用 RE2JS。RE2JS 接受的 `\p{Emoji}` 会被 Go 1.26 拒绝，Go 1.26 接受的 `\p{ASCII}` 会被 RE2JS 拒绝。[RE2JS](https://github.com/le0pard/re2js) · [Go 1.26 字符类解析](https://github.com/golang/go/blob/go1.26.10/src/regexp/syntax/parse.go#L1629-L1657)

[下载验收证据](evidence.tar.gz)。归档包含离线测试日志、常规检查原始清单、CI 与审查快照、合并前后校验及工单验收正文。包内 `SHA256SUMS` 覆盖 30 份文件。

```sh
echo '7016bfb558c2079f035716fe6d2aba971b9d460dd156a95e3253df03995cd978  evidence.tar.gz' | shasum -a 256 -c -
evidence_dir=$(mktemp -d)
tar -xzf evidence.tar.gz -C "$evidence_dir"
(cd "$evidence_dir" && shasum -a 256 -c SHA256SUMS)
```
