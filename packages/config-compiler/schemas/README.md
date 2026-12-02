# sing-box 1.14.4 Schema 样本

JSONC 接口由调用方提供目标 Schema 和完整版本号。本目录的 `sing-box-1.14.4.json` 可用于离线示例和回归测试。采用其他版本时，传入与模板版本线相符的 Schema。[JSONC 调用示例](../docs/jsonc-api.md)

`sing-box-1.14.4.json` 保留了 [构建记录](build.json) 所列 binary 执行 `sing-box schema` 后的原始字节，可按记录的 SHA-256 核验。[上游 v1.14.4 源码](https://github.com/SagerNet/sing-box/tree/v1.14.4/schema) · [上游许可证](LICENSE.sing-box)

旧接口的固定版本校验器也使用这份样本。在本模块目录运行 `pnpm generate:validator` 会核对摘要，并通过锁定版本的 Ajv 生成 standalone validator。构建产物不入库。变更该校验器的目标时，应同步核对 Schema、构建信息、Compiler 版本、Profile 能力和回归样本。[旧接口维护说明](../docs/legacy-recipe.md)
