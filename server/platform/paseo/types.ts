import type { PluginHandlerContext, PluginHookRequests } from "@getpaseo/plugin/server";

// 从 @getpaseo/plugin/server 派生的服务端 API 类型。
// Paseo 编译插件时不解析 devDependencies，统一经由宿主 SDK 导出避免递归扫描 @getpaseo/client。

export type PaseoApi = PluginHandlerContext["paseo"];
export type PaseoAgentHandle = ReturnType<PaseoApi["agents"]["ref"]>;
export type PaseoAgentTimelineHandle = PaseoAgentHandle["timeline"];
export type PaseoAgentTimelineRefetchOptions = NonNullable<
  Parameters<PaseoAgentTimelineHandle["refetch"]>[0]
>;
export type PaseoAgent = Exclude<Parameters<PaseoApi["agents"]["ref"]>[0], string>;
export type AgentSessionConfig = PluginHookRequests["agent.create.before"]["config"];
