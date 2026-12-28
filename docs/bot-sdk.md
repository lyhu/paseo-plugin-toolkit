# Toolkit Bot 会话 SDK

提供已有会话的查询、状态读取和空闲投递。调用方提供已授权的 Paseo 客户端或服务端上下文中的 paseo，负责选择 Host、决定访问范围和目标。SDK 不读取插件设置，不创建 Bot 或会话，不自动重试。

在 Toolkit 仓库安装开发依赖后执行 `node scripts/pack-bot-sdk.mjs`，将生成的 tgz 安装到外部项目（`npm install ./toolkit-bot-sdk-<版本>.tgz`）。使用 ESM，无运行时依赖。可直接传入 Paseo，或实现 BotDirectory 和 BotTransport 接口。也可直接复制单文件 shared/bots/sdk.ts，保留 LICENSE.bots。

```ts
import { listBotAgents, getBotChat, deliverToIdleBotChat } from "toolkit-bot-sdk";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";

export async function send(ctx: PluginHandlerContext, botId: string, agentId: string,
                           text: string, messageId: string) {
  const chats = await listBotAgents(ctx.paseo, botId);
  if (!chats.some(chat => chat.id === agentId)) throw Error("会话不可用");
  const snapshot = await getBotChat(ctx.paseo, agentId, { throwOnError: true });
  const delivery = await deliverToIdleBotChat(ctx.paseo, { botId, agentId, text, messageId });
  return { snapshot, delivery };
}
```

- listBotAgents 支持 signal、includeArchived，默认排除归档，合并分页中的重复 ID。BOT_LABEL 为 Toolkit 会话归属协议字段。
- getBotChat 返回 BotChatSnapshot 或 null。默认将刷新失败视为不可用。它按 agentId 读取状态，不执行调用方的访问策略。
- deliverToIdleBotChat 接收 IdleDeliveryInput，可选 sourceAgentId 与 stopped 回调。检查归属、归档、活跃轮次与待审批状态。检查和发送之间存在并发窗口。
- IdleDeliveryResult.kind 可能为 sent、waiting、stopped、unavailable、archived、error。sent 表示发送调用成功，回复另行读取。每个逻辑请求使用唯一且稳定的 messageId。error.outcomeUnknown 为真时先核对会话，避免重复发送。isOutcomeUnknownError 可单独识别此类宿主错误。
