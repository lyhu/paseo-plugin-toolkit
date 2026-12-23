import type { getPaseoClient } from "@getpaseo/plugin/client";

// 从 @getpaseo/plugin/client 派生的客户端 API 类型。
// Paseo 编译插件时不解析 devDependencies，统一经由宿主 SDK 导出避免递归扫描 @getpaseo/client。

export type PaseoApi = ReturnType<typeof getPaseoClient>;
export type PaseoAgentHandle = ReturnType<PaseoApi["agents"]["ref"]>;
export type PaseoAgentTimelineHandle = PaseoAgentHandle["timeline"];
export type PaseoAgentTimelineRefetchOptions = NonNullable<
  Parameters<PaseoAgentTimelineHandle["refetch"]>[0]
>;
export type PaseoAgent = Exclude<Parameters<PaseoApi["agents"]["ref"]>[0], string>;
export type PaseoAgentListResult = Awaited<ReturnType<PaseoApi["agents"]["list"]>>;
export type PaseoAgentSendOptions = NonNullable<Parameters<PaseoAgentHandle["send"]>[1]>;
export type PaseoAgentPermissionResponse = Parameters<
  PaseoAgentHandle["respondToPermission"]
>[0]["response"];
