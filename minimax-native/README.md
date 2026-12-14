# ADABAS MCP：MiniMax 原生网页登录（联调候选）

这个子目录使用 Agent Plugins 1.0 的原生远程 MCP 配置。公开 manifest 内已写入 ADABAS 的公网 HTTPS MCP 地址，不携带 Token、密码、OAuth 客户端 secret，也不运行本地脚本。根目录是独立的本地连接器，未替换。

## 目标体验

从支持 GitHub 子目录的 MiniMax「插件 → 从 Git 仓库导入」选择本目录。导入后由 MiniMax 建立远程连接；没有授权时，客户端根据服务端的 OAuth 挑战显示登录操作，用户在 ADABAS 页面选择项目与工具后返回。无需配置本地 Node、JSON 或 Token。是否在“导入完成”立即打开浏览器，还是出现“登录/授权”按钮后由用户打开，取决于实际的 MiniMax 客户端，清单无法强制弹窗。

## 上线前需要验证

1. 公网 HTTPS MCP 未授权初始化响应为 401，含可用的 Protected Resource Metadata；校验 resource 与清单 URL 完全一致，并确认 OAuth 服务器元数据可达。
2. 核对 MiniMax Windows 版采用的 OAuth 客户端识别方式和回调，并用 ADABAS 的普通用户授权一项只读工具，由服务端校验项目与范围。可移植清单不内嵌客户端注册参数。若实际授权服务只支持事先登记，不要为解决联调开放任意客户端注册；应接通 MiniMax 可识别的受信任客户端流程。
3. 在 Windows 真实客户端验证从导入后的登录入口、同意页回调、列工具、调用和撤销全部通过。同一个公网入口可继续接受 ADABAS 既有的已授权 Token；公开清单不提供静态凭据。

目前未完成生产公网 OAuth 和 MiniMax Windows 实机验收，本候选包不是“已可登录”的发布声明。参考 [MiniMax 插件兼容说明](https://github.com/MiniMax-AI/MiniMax-Code-Plugins/blob/main/docs/plugin-compatibility.md) 和 [MCP 授权规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)。
