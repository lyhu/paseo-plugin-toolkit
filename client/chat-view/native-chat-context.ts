import { createContext } from "react";

/** AgentChat 的原生工具栏读取当前嵌入会话的作用域。 */
export const NativeBotChatScope = createContext<{
  agentId: string;
  hostId: string;
  workspaceId?: string | null;
  sticky: boolean;
} | null>(null);
