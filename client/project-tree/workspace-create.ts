import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import {
  getPaseoClient,
  useTerminals,
  type TerminalRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { tr } from "../platform/i18n";

// 插件不依赖 DOM 类型库，这里只声明本模块用到的最小 Web 接口。
interface WebElement {
  blur?: () => void;
  closest?: (selector: string) => unknown;
}
interface WebKeyboardEventInit {
  key: string;
  code: string;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  bubbles?: boolean;
  cancelable?: boolean;
}
interface WebWindow {
  navigator?: { platform?: string; userAgent?: string };
  KeyboardEvent?: new (type: string, init?: WebKeyboardEventInit) => unknown;
  dispatchEvent?(event: unknown): boolean;
}
declare const window: WebWindow | undefined;
declare const document: { activeElement?: WebElement | null } | undefined;

/**
 * 模拟 Paseo 原生的「新建 Agent」快捷键（Cmd/Ctrl+Shift+A）。公开 SDK 目前没有打开新 Agent
 * 草稿的接口，只能借助工作区快捷键；仅 Web/桌面端可用。Paseo 处理（preventDefault）后返回 true。
 */
export function triggerNewAgentShortcut(): boolean {
  if (
    Platform.OS !== "web" ||
    typeof window === "undefined" ||
    typeof window.dispatchEvent !== "function" ||
    typeof window.KeyboardEvent !== "function"
  ) {
    return false;
  }
  const hint = `${window.navigator?.platform ?? ""} ${window.navigator?.userAgent ?? ""}`;
  const isMac = /mac/i.test(hint);
  // 非 Mac 平台的 Ctrl+Shift+A 在终端获得焦点时不会生效，先让终端失焦。
  if (!isMac && typeof document !== "undefined") {
    const active = document.activeElement;
    if (
      active &&
      typeof active.closest === "function" &&
      (active.closest("[data-testid='terminal-surface']") || active.closest(".xterm"))
    ) {
      active.blur?.();
    }
  }
  const event = new window.KeyboardEvent("keydown", {
    key: "a",
    code: "KeyA",
    shiftKey: true,
    metaKey: isMac,
    ctrlKey: !isMac,
    bubbles: true,
    cancelable: true,
  });
  return !window.dispatchEvent(event);
}

export interface WorkspaceCreateOptions {
  navigation: {
    openWorkspace(ref: WorkspaceRef): void;
    openTerminal?(ref: TerminalRef): void;
  };
  /** 当前激活工作区的 key，用于判断快捷键是否已能作用到目标工作区。 */
  activeWorkspaceKey: string | null;
  notify(message: string): void;
  dismiss?: () => void;
}

const AGENT_RETRY_DELAYS = [30, 120, 280] as const;
const PENDING_TTL = 4000;
const TERMINAL_FALLBACK_MS = 2500;

/**
 * 工作区「+」菜单的两个动作：新建 Agent 会话（打开工作区后模拟原生快捷键并重试）
 * 与新建终端（通过目标 Host 的 SDK 创建，再按实时 TerminalRef 打开；超时回退为打开工作区）。
 */
export function useWorkspaceCreate(options: WorkspaceCreateOptions) {
  const latest = useRef(options);
  latest.current = options;
  const terminals = useTerminals();
  const terminalsRef = useRef(terminals);
  terminalsRef.current = terminals;
  const timers = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const pendingAgent = useRef<{ ref: WorkspaceRef; expiresAt: number } | null>(null);
  const pendingTerminal = useRef<{
    hostId: string;
    id: string;
    workspace: WorkspaceRef;
    expiresAt: number;
  } | null>(null);

  const later = (delay: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.current = timers.current.filter((entry) => entry !== timer);
      run();
    }, delay);
    timers.current.push(timer);
  };
  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
      timers.current = [];
    },
    [],
  );

  const dispatchAgent = (ref: WorkspaceRef, index = 0) => {
    const delay = AGENT_RETRY_DELAYS[index];
    if (delay === undefined) return;
    later(delay, () => {
      if (triggerNewAgentShortcut()) return;
      // 第一次失败时重新聚焦工作区，防止设置页或插件页面遮挡。
      if (index === 0) latest.current.navigation.openWorkspace(ref);
      if (index + 1 < AGENT_RETRY_DELAYS.length) return dispatchAgent(ref, index + 1);
      latest.current.notify(tr("请在工作区标签栏中使用 + 新建 Agent"));
    });
  };

  // 目标工作区成为激活工作区后再发送快捷键。
  useEffect(() => {
    const pending = pendingAgent.current;
    if (!pending) return;
    if (Date.now() > pending.expiresAt) {
      pendingAgent.current = null;
      return;
    }
    if (options.activeWorkspaceKey !== pending.ref.key) return;
    pendingAgent.current = null;
    dispatchAgent(pending.ref);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.activeWorkspaceKey]);

  // 新终端出现在实时终端列表后按其引用打开（Paseo 按对象身份匹配 TerminalRef）。
  useEffect(() => {
    const pending = pendingTerminal.current;
    if (!pending) return;
    const ref = terminals.find(
      (entry) => entry.hostId === pending.hostId && entry.id === pending.id,
    );
    if (!ref) return;
    pendingTerminal.current = null;
    latest.current.navigation.openTerminal?.(ref);
  }, [terminals]);

  const createAgent = (ref: WorkspaceRef) => {
    latest.current.dismiss?.();
    if (latest.current.activeWorkspaceKey === ref.key) {
      pendingAgent.current = null;
      dispatchAgent(ref);
      return;
    }
    pendingAgent.current = { ref, expiresAt: Date.now() + PENDING_TTL };
    latest.current.navigation.openWorkspace(ref);
  };

  const createTerminal = async (ref: WorkspaceRef) => {
    const handle = await getPaseoClient(ref.hostId).workspaces.ref(ref.id).terminals.create();
    latest.current.dismiss?.();
    const existing = terminalsRef.current.find(
      (entry) => entry.hostId === ref.hostId && entry.id === handle.id,
    );
    if (existing && latest.current.navigation.openTerminal) {
      latest.current.navigation.openTerminal(existing);
      return;
    }
    const pending = {
      hostId: ref.hostId,
      id: handle.id,
      workspace: ref,
      expiresAt: Date.now() + TERMINAL_FALLBACK_MS,
    };
    pendingTerminal.current = pending;
    later(TERMINAL_FALLBACK_MS, () => {
      if (pendingTerminal.current !== pending) return;
      pendingTerminal.current = null;
      latest.current.navigation.openWorkspace(ref);
    });
  };

  return { createAgent, createTerminal, canCreateAgent: Platform.OS === "web" };
}
