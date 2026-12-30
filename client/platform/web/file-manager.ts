import { useEffect, useState } from "react";

/**
 * 「在 Finder 中显示」等系统文件管理器能力。
 *
 * Paseo 桌面端（Electron）通过 `window.paseoDesktop.editor.openTarget` 打开 Finder、资源管理器
 * 或 Linux 文件管理器，原生侧栏的「打开文件夹」也走这条通道；插件沿用同一桥接，且与原生一致，
 * 只对本机 daemon 上的路径生效：远程 Host 的路径不在本机磁盘上，菜单项不显示。
 * 浏览器与移动端没有该桥接，同样不显示。
 */

interface DesktopEditorBridge {
  openTarget?: (input: {
    editorId: string;
    workspacePath: string;
    filePath?: string;
  }) => Promise<void>;
}

interface DesktopBridge {
  platform?: string;
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  editor?: DesktopEditorBridge;
}

function desktopBridge(): DesktopBridge | undefined {
  return (globalThis as { paseoDesktop?: DesktopBridge }).paseoDesktop;
}

export interface FileManagerTarget {
  /** Paseo 桌面端注册的文件管理器 editorId。 */
  editorId: "finder" | "explorer" | "file-manager";
  /** 菜单文案（中文 key，经 tr 翻译）。 */
  label: "在 Finder 中显示" | "在资源管理器中显示" | "在文件管理器中显示";
}

/** 按桌面端平台选择文件管理器；与 Paseo 桌面端的 finder / explorer / file-manager 目标一一对应。 */
export function fileManagerTargetFor(platform: string | undefined): FileManagerTarget {
  if (platform === "darwin") return { editorId: "finder", label: "在 Finder 中显示" };
  if (platform === "win32") return { editorId: "explorer", label: "在资源管理器中显示" };
  return { editorId: "file-manager", label: "在文件管理器中显示" };
}

export interface LocalFileManager extends FileManagerTarget {
  /** 本机 daemon 的 serverId；只有该 Host 上的路径可以在本机文件管理器中显示。 */
  localServerId: string;
  /** 在文件管理器中显示并选中 `path`。 */
  reveal(path: string): Promise<void>;
}

let localServerIdPromise: Promise<string | null> | null = null;

/** 读取本机 daemon 的 serverId；daemon 尚未就绪时返回 null 且不缓存，下次打开菜单时重试。 */
function loadLocalServerId(bridge: DesktopBridge): Promise<string | null> {
  if (localServerIdPromise) return localServerIdPromise;
  const invoke = bridge.invoke;
  if (typeof invoke !== "function") return Promise.resolve(null);
  const pending = Promise.resolve()
    .then(() => invoke("desktop_daemon_status"))
    .then((raw) => {
      const serverId =
        raw &&
        typeof raw === "object" &&
        typeof (raw as { serverId?: unknown }).serverId === "string"
          ? (raw as { serverId: string }).serverId.trim()
          : "";
      return serverId || null;
    })
    .catch(() => null)
    .then((serverId) => {
      if (!serverId && localServerIdPromise === pending) localServerIdPromise = null;
      return serverId;
    });
  localServerIdPromise = pending;
  return pending;
}

/** 测试辅助：清除缓存的本机 serverId。 */
export function resetLocalFileManagerCache(): void {
  localServerIdPromise = null;
}

/** 解析当前环境的本机文件管理器能力；不支持时返回 null。 */
export async function resolveLocalFileManager(): Promise<LocalFileManager | null> {
  const bridge = desktopBridge();
  const openTarget = bridge?.editor?.openTarget;
  if (!bridge || typeof openTarget !== "function") return null;
  const localServerId = await loadLocalServerId(bridge);
  if (!localServerId) return null;
  const target = fileManagerTargetFor(bridge.platform);
  return {
    ...target,
    localServerId,
    // 传入 filePath 时桌面端调用 shell.showItemInFolder：打开上级目录并选中该文件夹，
    // 与 VS Code 等编辑器的「在 Finder 中显示」一致。
    reveal: (path) =>
      openTarget({ editorId: target.editorId, workspacePath: path, filePath: path }),
  };
}

/**
 * 在 `active` 为真时解析本机文件管理器能力（例如菜单打开时）；未解析或不支持时返回 null。
 */
export function useLocalFileManager(active: boolean): LocalFileManager | null {
  const [manager, setManager] = useState<LocalFileManager | null>(null);
  useEffect(() => {
    if (!active || manager) return;
    let alive = true;
    void resolveLocalFileManager().then((next) => {
      if (alive && next) setManager(next);
    });
    return () => {
      alive = false;
    };
  }, [active, manager]);
  return manager;
}
