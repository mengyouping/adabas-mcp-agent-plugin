# ADABAS MCP Connector for MiniMax Code

[Agent Plugins 1.0](https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.0.0.md) 安装包。公开仓库仅包含连接器，不包含 ADABAS 源码、生产地址、业务数据或凭据。两种认证方式使用同一个 ADABAS HTTPS MCP 端点；服务端权限不因安装此插件而扩大。

## 安装与配置

1. 在 MiniMax Code Windows **本地**任务环境安装 Node.js 22+，重开 MiniMax。插件·技能 → 插件 → 创建 → 导入插件，粘贴本仓库 Git 地址，预览并导入（此前已安装 0.1.0 的请检查更新至 0.2.0）。
2. 在用户主目录创建 `.adabas-mcp/minimax.json`（Windows：`$HOME\.adabas-mcp\minimax.json`）。任选一种认证方式。两份示例的地址均为占位符。配置文件只能由当前用户读取，不放到项目目录、不提交 Git。可用本地 `ADABAS_MCP_CONFIG` 覆盖路径。
3. 认证后插件通过 `tools/list` 显示 ADABAS 当前授权的工具。默认不需要提前知道工具名；可添加 `"allowedTools": ["实际授权工具原名"]` 来进一步缩小范围。只签发你愿意暴露给 MiniMax 的权限；装插件不会给客户端授予权限。

### 方式一：统一登录（推荐）

使用 [config.example.json](config.example.json) 作为骨架，填 MCP 地址、已在 ADABAS 注册的**公开客户端 ID**和**精确 loopback 回调**。示例端口 `42162` 必须与实际注册一致，不自动注册客户端。默认要求授权服务和 MCP 同源；若 ADABAS 管理员确认分源，设置受信的 `oauth.issuer`（HTTPS issuer）。客户端要求 OAuth 元数据确认该 issuer、S256 和准确的 MCP resource。

在本机将这份**公开安装仓库**克隆到单独目录并进入。执行：

```powershell
node .\src\login.mjs login
```

浏览器打开 ADABAS 授权页；若未自动打开，只在本机浏览器打开终端显示的地址。确认项目与工具并同意，终端显示登录成功后重开 MiniMax 会话。若服务端尚未登记公开客户端，**先由 ADABAS 管理员走正常流程登记**；不要开放匿名注册，也不要在配置里添加客户端 secret。

连接器只将短时 MCP access token 保存在当前账户自己的 `.adabas-mcp/minimax-oauth-session.json`，不保存密码、统一登录 Cookie 或 refresh token。到期重新登录。`node .\src\login.mjs logout` 只清理此连接器的本地会话文件，退出后重开 MiniMax；若需立即撤销已签发的权限，请到 ADABAS 授权管理页撤销，此操作才会让服务端拒绝既有凭据。

如果你的 MiniMax 版本已支持原生**远程 MCP**登录，可以在用户私有配置中添加 HTTPS 远程条目，使用该客户端实际注册的回调。MiniMax CLI 已支持 `mcode mcp login`，但不能据此断定 Windows Git 插件导入页会提供同等流程。公开 portable manifest 不内嵌 OAuth 客户端字段；Git 安装包装的是本地 stdio 入口，不会在导入/预览时打开浏览器。

### 方式二：手填 Token

使用 [config.token.example.json](config.token.example.json)，填同一个 MCP 地址。在 ADABAS 个人中心签发可撤销、范围足够小的普通用户 MCP 凭据。用本机环境变量 `ADABAS_MCP_TOKEN` 注入；若桌面不继承变量，可在上述**用户私有文件**内填写 `"token"`，不要在公开示例、项目代码、命令历史或聊天里填写。显式模式不会自动切换或覆盖另一个登录方式的凭据；旧版没有 `authMode` 时仍兼容已有 Token 配置。

## 运行边界

基于 stdio / Streamable HTTP；只转发工具协议消息，不转发密码、Cookie，不自动重试调用或跟随重定向。401 检查网页登录或 Token；403 检查该工具或项目授权。授权工具列表为空与登录失败是不同结果。工具响应会进入 MiniMax 会话，不用它处理未获准发送到该客户端的数据。首版不支持云端任务读取本机配置。

`node --test` 使用虚构凭据与本地测试，不连接生产。另见 [MiniMax Code 兼容指南](https://github.com/MiniMax-AI/MiniMax-Code-Plugins/blob/main/docs/plugin-compatibility.md)。

## 原生远程导入候选

[MiniMax 原生网页登录子包](minimax-native/) 已在远程清单中写入真实公网 MCP 地址，不需要本地配置。其真实 OAuth 登录尚待验收；本目录的本地连接器和旧 Token 用法不变。
