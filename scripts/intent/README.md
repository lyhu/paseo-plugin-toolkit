# APUS-Reflex4 意图路由

在 Toolkit 源码根目录使用 Node.js 24.2+。独立入口不会接管已有对话。脚本不内置模型接口地址，必须用 APUS_URL 指定受保护的完整接口地址（如 `https://<模型网关>/v1/chat/completions`），未设置时返回 missing_endpoint。不要把内网地址或密钥写进仓库。

在 zsh 中输入模型 Bearer 密钥（不含 Bearer 前缀），先只检查分类。未配置后端时会返回 missing_backend，保留已识别的 intent 和 target。

```sh
export APUS_URL='<模型接口完整地址>'
read -rs 'APUS_API_KEY?模型密钥 '
export APUS_API_KEY
node scripts/intent/route.mjs '请把我的 GPU 配额增加到 8 张'
node scripts/intent/route.mjs '怎么导出产品里的报表？'
node scripts/intent/route.mjs '计算 2 加 2，只输出答案。'
node --test scripts/intent/check-route.mjs
```

复制 [routes.json](routes.json) 到私有配置目录。键为意图标签，保留 unknown 表示无法归类。description 供模型区分类别，target 是后端标识，endpointEnv 和 tokenEnv 填写环境变量名。仅在后端明确无需鉴权时省略 tokenEnv。将完整 POST 地址和各自的 Bearer 密钥分别注入 QUOTA_AGENT_URL、QUOTA_AGENT_TOKEN、HELP_BOT_URL、HELP_BOT_TOKEN。不要把密钥写入配置或共用模型凭据。

```sh
node scripts/intent/route.mjs '怎么导出产品里的报表？' "$HOME/intent-routes.json"
```

示例约定后端收到 `{"intent":"使用咨询","target":"help-toolkit-bot","text":"怎么导出产品里的报表？"}`，返回 HTTP 2xx 和 `{"reply":"答复正文"}`。这是待对接的 HTTP 协议。使用原生 Paseo 或 Toolkit 调用时需按实际接口替换 [route.mjs](route.mjs) 的后端 POST，调用方和后端仍须校验身份与权限。仅向模型发送允许分类的内容。

成功输出 ok、intent、target、reply。模型超时（5 秒）、非正常停止、标签不匹配、未知意图或后端异常（30 秒超时）返回 ok=false、fallback=manual 和 reason，退出码 1。调用方负责提示人工接手，脚本不创建工单。后端超时可能已经执行，先查处理记录再决定是否重试。
