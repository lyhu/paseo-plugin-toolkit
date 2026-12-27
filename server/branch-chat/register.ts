import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createBranchChat as createBranchChatRpc } from "../../shared/branch-chat/contracts";
import { createBranchChat } from "./service";

/** 注册「Fork对话」RPC：在来源会话所在工作区（或新建的工作区）创建继承历史的新会话。 */
export function registerBranchChat(server: PluginServerContext) {
  server.handle(createBranchChatRpc, (input, { paseo }) => createBranchChat(paseo, input));
}
