export type SettingsTabId =
  | "overview"
  | "conversation"
  | "sessions"
  | "workbench"
  | "bots"
  | "models"
  | "general";

/**
 * 配置保存位置：
 * - `host`：保存在当前 Host，所有连接该 Host 的设备共享；
 * - `device`：只保存在本设备；
 * - `workspace`：按工作区保存；
 * - `hostWorkspace`：Host 默认值，可按工作区覆盖。
 */
export type SettingsScope = "host" | "device" | "workspace" | "hostWorkspace";

export interface SettingsTabMeta {
  id: SettingsTabId;
  labelKey: string;
  iconName: string;
  descriptionKey: string;
}
