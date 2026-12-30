import type { PluginClientContext, PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Platform, View } from "react-native";
import { createBranchChat } from "../../../shared/branch-chat/contracts";
import { decodeBranchError, isMissingProviderConfig } from "../../../shared/branch-chat/errors";
import { isAgentBusy } from "../../../shared/core/paseo-helpers";
import { observeAgents } from "../../platform/paseo/agent-directory";
import type { Element as DomElement } from "../../platform/web/dom-types";
import { startVisibleInterval } from "../../platform/web/visibility";
import { tr, useLocale } from "../../platform/i18n";
import {
  findAgentViewport,
  installReplyBranchButtons,
  removeAllReplyBranchButtons,
  updateReplyBranchOptions,
  type ReplyAnchor,
  type ReplyBranchOptions,
  type ReplyBranchTarget,
} from "./dom";
import { navigateToWorkspaceAgent } from "./navigate";

const ANCHOR_ITEM_ID = "branch-chat-reply-anchor";
const AGENT_PANEL_ID = "paseo/agent";
/** 会话视口异步挂载、重连时会被替换，按此间隔重新确认。 */
const VIEWPORT_POLL_MS = 1_000;
/** 新建的工作区要等客户端收到工作区更新后才能打开标签页。 */
const NEW_WORKSPACE_WAIT_MS = 5_000;
const NEW_WORKSPACE_POLL_MS = 100;
const DEFAULT_MENU_FONT_SIZE = 13;

/**
 * 把创建失败的错误转成按钮旁的提示：去掉 Paseo 的 `Request failed: …` 包装，本地化服务端提示，
 * 并附上原因（见 {@link decodeBranchError}）。Provider 没返回模型配置时换成可读的解释。
 */
export function describeError(error: unknown): string {
  const { message, detail } = decodeBranchError(error instanceof Error ? error.message : "");
  const base = message ? tr(message) : tr("创建分支对话失败，请重试");
  if (!detail) return base;
  const reason = isMissingProviderConfig(detail)
    ? tr("Provider 启动时没有返回可用模型，通常是账号或网络暂时不可用")
    : detail;
  return tr("{0}（原因：{1}）", { "0": base, "1": reason });
}

function describeProgress(seconds: number): string {
  return seconds < 1
    ? tr("正在创建分支对话…")
    : tr("正在创建分支对话… {0} 秒", { "0": String(seconds) });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 各会话是否仍在运行（来自共享的会话目录）。会话运行且时间线里看不到最新一轮的状态时，
 * 底部辅助区的底栏不显示「Fork对话」；目录里还没有的会话只按时间线中的运行标记判断。
 */
function createBusyStore(paseo: PluginClientContext["paseo"] | undefined) {
  const busy = new Map<string, boolean>();
  const listeners = new Set<() => void>();
  let unobserve: (() => void) | undefined;
  const emit = () => {
    for (const listener of Array.from(listeners)) listener();
  };
  const set = (id: string, value: boolean) => {
    if (busy.get(id) === value) return;
    busy.set(id, value);
    emit();
  };
  return {
    start() {
      if (unobserve || !paseo) return;
      unobserve = observeAgents(paseo, {
        upsert: (agent) => set(agent.id, isAgentBusy(agent)),
        remove: (id) => {
          if (busy.delete(id)) emit();
        },
      });
    },
    stop() {
      unobserve?.();
      unobserve = undefined;
      busy.clear();
      emit();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isBusy: (id: string) => busy.get(id) === true,
  };
}
type BusyStore = ReturnType<typeof createBusyStore>;

/** 在新建的工作区打开分支会话：先在该工作区布局中打开标签页，再跳转过去。 */
async function openInNewWorkspace(
  client: PluginClientContext,
  serverId: string,
  result: { agentId: string; workspaceId: string },
) {
  const layout = client.workspaceLayout(result.workspaceId);
  for (let waited = 0; ; waited += NEW_WORKSPACE_POLL_MS) {
    try {
      layout.open({ panelId: AGENT_PANEL_ID, params: { agentId: result.agentId } });
      break;
    } catch (error) {
      // 客户端尚未收到新工作区时会拒绝；超时后交给深链在进入工作区时打开会话。
      if (waited >= NEW_WORKSPACE_WAIT_MS) {
        console.warn("[Toolkit] The new workspace is not known yet; relying on the route", error);
        break;
      }
      await sleep(NEW_WORKSPACE_POLL_MS);
    }
  }
  if (!navigateToWorkspaceAgent({ serverId, ...result }))
    throw new Error(tr("分支对话已创建，但无法自动打开，请在会话列表中查看"));
}

/** 创建分支会话并打开：新标签页在原工作区打开，新工作区先打开标签页再跳转过去。 */
async function branchFromReply(
  client: PluginClientContext,
  serverId: string,
  agentId: string,
  reply: ReplyAnchor,
  target: ReplyBranchTarget,
) {
  const result = await client.rpc(createBranchChat, {
    sourceAgentId: agentId,
    domReplyAnchor: reply,
    target,
  });
  if (target === "workspace") {
    await openInNewWorkspace(client, serverId, result);
    return;
  }
  try {
    client
      .workspaceLayout(result.workspaceId)
      .open({ panelId: AGENT_PANEL_ID, params: { agentId: result.agentId } });
  } catch (error) {
    console.error("[Toolkit] Could not open the branched conversation", error);
    throw new Error(tr("分支对话已创建，但无法自动打开，请在会话列表中查看"), { cause: error });
  }
}

/**
 * 每个可见会话输入框旁挂一个不可见锚点（composer pill item 不渲染任何可见内容），
 * 借它确定会话 id 与所在面板的时间线视口，再在该视口内注入按钮。
 */
function ReplyBranchAnchor({
  client,
  busyStore,
  agentId,
  theme,
  host,
}: PluginComposerPillItemProps & { client: PluginClientContext; busyStore: BusyStore }) {
  const anchor = useRef<View>(null);
  const locale = useLocale();
  const busy = useSyncExternalStore(busyStore.subscribe, () => busyStore.isBusy(agentId));
  const { statusDanger: errorColor, surface1, surface2, border, foreground } = theme.colors;
  const fontSize = theme.fontSize?.sm ?? DEFAULT_MENU_FONT_SIZE;
  const serverId = host.id;
  // 正在输出的一轮在回答结束后才出现「Fork对话」：是否结束以时间线底栏为准（与复制按钮同时），
  // 看不到最新一轮时参考会话目录的状态（sessionBusy）。前面已完成的轮次始终可见。
  const options = useMemo<ReplyBranchOptions>(
    () => ({
      label: tr("Fork对话"),
      menu: { tab: tr("分叉到新标签页"), workspace: tr("分叉到新工作区") },
      colors: { surface: surface1, border, foreground, hover: surface2 },
      fontSize,
      sessionBusy: busy,
      unresolved: tr("无法定位这条回复，请改用原生分叉"),
      errorColor,
      onBranch: (reply, target) => branchFromReply(client, serverId, agentId, reply, target),
      describeError,
      progress: describeProgress,
    }),
    // locale 未直接引用，但 tr() 的结果随语言变化。
    [
      agentId,
      border,
      busy,
      client,
      errorColor,
      fontSize,
      foreground,
      locale,
      serverId,
      surface1,
      surface2,
    ],
  );
  const optionsRef = useRef(options);
  const viewportRef = useRef<DomElement | undefined>(undefined);
  // 语言、配色、运行状态变化时只就地更新选项，不拆除注入：拆除会强制关闭正在创建分支的菜单，
  // 失败提示也会落在已移除的节点上。须放在安装 effect 之前，保证首次安装读到最新选项。
  useEffect(() => {
    optionsRef.current = options;
    if (viewportRef.current) updateReplyBranchOptions(viewportRef.current, options);
  }, [options]);
  // 只有会话变化或视口被替换时才重新安装。
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    const sync = () => {
      const next = findAgentViewport(anchor.current);
      if (next === viewportRef.current) return;
      cleanup?.();
      cleanup = undefined;
      viewportRef.current = next;
      if (next) cleanup = installReplyBranchButtons(next, optionsRef.current);
    };
    sync();
    const stopPoll = startVisibleInterval(sync, VIEWPORT_POLL_MS);
    return () => {
      stopPoll();
      cleanup?.();
      viewportRef.current = undefined;
    };
  }, [agentId]);
  return (
    <View ref={anchor} testID={`branch-chat-reply-anchor-${agentId}`} style={{ display: "none" }} />
  );
}

/**
 * 过渡方案 A2：「Fork对话」。仅桌面与浏览器（网页 DOM）生效，由独立开关
 * `branchFromReplyEnabled` 控制；关闭或卸载时移除锚点与全部注入按钮、停止监听会话状态，
 * 界面回到未启用状态。与分支对话的时间线渲染器互不依赖。上游提供回复操作接口后整体删除本目录。
 */
export function createReplyBranch(client: PluginClientContext) {
  const supported = Platform.OS === "web" && typeof client.addComposerPillItem === "function";
  const busyStore = createBusyStore(client.paseo);
  const Component = (props: PluginComposerPillItemProps) => (
    <ReplyBranchAnchor {...props} client={client} busyStore={busyStore} />
  );
  let remove: (() => void | Promise<void>) | undefined;

  const detach = async () => {
    const current = remove;
    remove = undefined;
    busyStore.stop();
    try {
      await current?.();
    } finally {
      // 锚点卸载时会各自清理；这里兜底，保证关闭后不残留注入节点。
      removeAllReplyBranchButtons();
    }
  };

  return {
    setEnabled(next: boolean) {
      if (!supported) return;
      if (next && !remove) {
        busyStore.start();
        remove = client.addComposerPillItem({
          id: ANCHOR_ITEM_ID,
          title: tr("Fork对话（过渡）"),
          Component,
        });
      } else if (!next && remove) {
        void detach().catch((error: unknown) =>
          console.error("[Toolkit] Could not remove reply branching", error),
        );
      }
    },
    dispose: detach,
  };
}
