# ADABAS MCP Connector for MiniMax Code

本仓库是 [Agent Plugins 1.0](https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.0.0.md) 安装包，不包含 ADABAS 服务端源码、生产地址、业务数据或凭据。原 ADABAS 保持现有部署及服务端权限，完全不需要设为公开。

## MiniMax Code Windows 本地安装

1. 安装 Node.js 22 或更高版本，在新开 PowerShell 运行 `node --version`。新增 PATH 后完全退出并重开 MiniMax Code。
2. 将 `config.example.json` 复制至 **用户主目录**下的 `.adabas-mcp/minimax.json`（PowerShell：`$HOME\.adabas-mcp\minimax.json`）。填写你有权使用的真实 **HTTPS MCP 完整地址**，以及你实际获授权的少量**只读工具原名**。示例地址与工具名均不可用于连接。
3. 用独立、可撤销、最小权限的普通用户凭据。若从同一环境启动 MiniMax，可由本地秘密管理工具向其进程注入 `ADABAS_MCP_TOKEN`；若桌面应用不继承该变量，可在上述用户专有配置内加 `token` 字段，并确保只有该用户可读。不要发送给 AI、贴进 GitHub、放入公开目录或项目工作区。不使用全权限管理员 Token。配置文件位置可用 `ADABAS_MCP_CONFIG` 在本地覆盖。
4. MiniMax Code → **插件·技能 → 插件 → 创建 → 导入插件**，粘贴本公开 Git 仓库地址，先点 **预览**，确认识别到 `adabas-mcp-connector` 后再点 **导入**。选**本地**任务，检查 ADABAS 工具是否出现；先调用一个无副作用、无敏感数据的已授权只读工具。变更本地配置后重启插件或应用。
5. 若预览正常但无工具，先检查本地 Node/PATH、有效 HTTPS 地址、实际工具名、凭据作用域。401 通常需要核对凭据，403 检查原 ADABAS 授权。不要降低 TLS 或扩大权限解决。

## 连接边界

本地进程以 stdio 接收 MiniMax 请求，通过 MCP Streamable HTTP 连接既有 ADABAS。只转发工具枚举与调用，不提供后台登录、部署、OAuth 客户端注册、写入重试或公共服务代理。非白名单工具不会显示也不能调用。工具白名单不能替代服务端授权；部署、删除、动态写等能力不作为默认配置。没有地址/凭据/白名单就拒绝连接；Bearer 不进入模型参数和安装包；拒绝 HTTP、URL 内凭据、重定向。工具回复会进入 MiniMax 会话，不要用本连接器处理未获准发送到该客户端的数据。首版不支持 MiniMax 云端任务访问本机配置。

## 开发验收

`node --test` 使用虚拟数据自测，不访问生产。官方格式参考 [MiniMax Code 兼容指南](https://github.com/MiniMax-AI/MiniMax-Code-Plugins/blob/main/docs/plugin-compatibility.md)。Schema、自动测试和 MiniMax Windows 实机导入是独立验收项，前两者通过不代表后者已跑过。
