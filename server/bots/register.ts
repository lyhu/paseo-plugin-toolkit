import { hostBotSettings } from "./mcp-private";
import type { PluginCleanup, PluginRpcContract } from "@getpaseo/plugin";
import type { PluginSettings } from "@getpaseo/plugin/server";
import { toolkitSettings } from "../../shared/settings/plugin";
import * as botRpcApps from "../../shared/bots/rpc/apps";
import * as botRpcChatRecords from "../../shared/bots/rpc/chat-records";
import * as botRpcCommands from "../../shared/bots/rpc/commands";
import * as botRpcControlPlane from "../../shared/bots/rpc/control-plane";
import * as botRpcCore from "../../shared/bots/rpc/core";
import * as botRpcFleet from "../../shared/bots/rpc/fleet";
import * as botRpcLibrary from "../../shared/bots/rpc/library";
import * as botRpcMemory from "../../shared/bots/rpc/memory";
import * as botRpcPending from "../../shared/bots/rpc/pending";
import * as botRpcPolicy from "../../shared/bots/rpc/policy";
import * as botRpcProjects from "../../shared/bots/rpc/projects";
import * as botRpcProposals from "../../shared/bots/rpc/proposals";
import * as botRpcRoutines from "../../shared/bots/rpc/routines";
import * as botRpcShare from "../../shared/bots/rpc/share";
import * as botRpcTasks from "../../shared/bots/rpc/tasks";
import * as interactionRpc from "../../shared/bots/interaction";
import * as handoffRpc from "../../shared/bots/handoff";
import * as oauthRpc from "../../shared/bots/mcp-oauth";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { ensureBotsHome, migrateRenamedPluginData } from "./bot-home";
import { CommandAllowlist } from "./commands";
import { legacyChatRecordsDir } from "./chat-archive/store";
import { BotChatArchive } from "./chat-archive/service";
import { MemoryJournal } from "./journal";
import { GivenLedger } from "./given-ledger";
import { RoutineScheduler } from "./scheduler";
import { migrateBotSkills } from "./library";
import { McpOAuth } from "./mcp-oauth";
import { McpOAuthProxy } from "./mcp-oauth-proxy";
import { turnEnded, turnStarted } from "./activity";
import { registerBotsLifecycle } from "./lifecycle";
import { BotsHost } from "./host";
import { ControlPlaneRuntime } from "./control-plane/runtime";
import { onDelegationsSaved } from "./delegations";
import { RemoteServices } from "./remote";
import { registerInteractions } from "./interactions";
import { attachTaskControlPlaneProjection, registerTaskRpc } from "./task-rpc";
import { startTaskRuntime } from "./task-runtime";
import { registerHandoffs } from "./handoffs";
import { Relay } from "./relay";
import { resetComposioCache } from "./composio";
import { clearDocumentStoreCache } from "./document-store";
import { registerProposalNotifications, resetProposalStores } from "./proposals";
import { resetTaskStore } from "./tasks";
import { BOT_TOOLS } from "./tools";
import { clearChatContinuations } from "./tools/chats";
import { botSettings } from "../../shared/bots/bot";
import { registerApps } from "./registration/apps";
import { registerCommands } from "./registration/commands";
import { registerControlPlane } from "./registration/control-plane";
import { registerCore } from "./registration/core";
import { registerMcp } from "./registration/mcp";
import { registerMemory } from "./registration/memory";
import { registerProjects } from "./registration/projects";
import { registerSimpleRoutes } from "./registration/routes";
import type { PaseoApi } from "../platform/paseo/types";
import { hostPaseo } from "../platform/paseo/host-client";

type RpcHandler = (input: unknown, context: PluginHandlerContext) => unknown;

function isRpc(value: unknown): value is PluginRpcContract {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "input" in value &&
    "output" in value
  );
}

export default function registerBots(
  server: PluginServerContext,
  features: PluginSettings<typeof toolkitSettings.schema>,
  options?: { subscribeHostApi?: (listener: (paseo: PaseoApi) => void) => () => void },
) {
  const settings = server.registerSettings(hostBotSettings);
  const handlers = new Map<string, RpcHandler>();
  const hooks: PluginCleanup[] = [];
  let stop: PluginCleanup | undefined;
  let enabled = false;
  let requested = false;
  let disposed = false;
  let receivedUpdate = false;
  let pending = Promise.resolve();

  // 宿主在插件启动时读取 RPC 清单，处理函数随开关变化。
  const exports: unknown[] = Object.values({
    ...botRpcCore,
    ...botRpcMemory,
    ...botRpcLibrary,
    ...botRpcRoutines,
    ...botRpcShare,
    ...botRpcApps,
    ...botRpcProposals,
    ...botRpcTasks,
    ...botRpcPending,
    ...botRpcCommands,
    ...botRpcControlPlane,
    ...botRpcPolicy,
    ...botRpcFleet,
    ...botRpcProjects,
    ...botRpcChatRecords,
    ...interactionRpc,
    ...handoffRpc,
    ...oauthRpc,
  });
  for (const contract of exports.filter(isRpc)) {
    server.handle(contract, (input, context) => {
      const handler = enabled ? handlers.get(contract.name) : undefined;
      if (!handler) throw new Error("Bots is disabled on this host.");
      return handler(input, context);
    });
  }

  const runtimeServer: PluginServerContext = {
    ...server,
    handle: ((contract: PluginRpcContract, handler: RpcHandler) => {
      handlers.set(contract.name, handler);
    }) as PluginServerContext["handle"],
    addHook(name, handler) {
      const remove = server.addHook(name, handler);
      hooks.push(remove);
      return remove;
    },
  };
  const stopRuntime = async () => {
    handlers.clear();
    const cleanup = stop;
    stop = undefined;
    try {
      await Promise.all(hooks.splice(0).map((remove) => remove()));
    } finally {
      await cleanup?.();
    }
  };
  const apply = (state: Awaited<ReturnType<typeof features.read>>) => {
    const next = state.status === "ready" && state.values.botsEnabled;
    requested = next;
    if (!next) enabled = false;
    pending = pending
      .then(async () => {
        if (disposed) return;
        if (next) {
          if (!requested) return;
          stop ??= startBots(runtimeServer, settings, options?.subscribeHostApi);
          enabled = true;
        } else {
          enabled = false;
          await stopRuntime();
        }
      })
      .catch((error) => console.error("Toolkit Bots 设置应用失败", error));
    return pending;
  };
  const unsubscribe = features.subscribe((state) => {
    receivedUpdate = true;
    return apply(state);
  });
  void features
    .read()
    .then((state) => {
      if (!disposed && !receivedUpdate) return apply(state);
    })
    .catch((error) => console.error("Toolkit Bots 设置读取失败", error));
  return async () => {
    disposed = true;
    enabled = false;
    await unsubscribe();
    await pending;
    await stopRuntime();
  };
}

function startBots(
  server: PluginServerContext,
  settings: PluginSettings<typeof botSettings.schema>,
  subscribeHostApi?: (listener: (paseo: PaseoApi) => void) => () => void,
) {
  try {
    migrateRenamedPluginData();
  } catch (error) {
    console.error("toolkit-bots: couldn't move the bots data out of its old folder", error);
  }
  // Moves the old folder if needed and writes the Bots project icon.
  const prepareHome = ensureBotsHome()
    .then(migrateBotSkills)
    .catch((error: unknown) =>
      console.error("toolkit-bots: couldn't prepare the Bots folder", error),
    );
  const host = new BotsHost(settings);
  // 活动扫描、会话索引、交接通知、例程调度等都会长期持有 host 的连接；Paseo 0.23+ 下固定用
  // 插件长期客户端，否则处理函数的调用方作用域客户端会在返回后失效、后台任务全部报错。
  const longLived = hostPaseo(server);
  if (longLived) host.pin(longLived);
  const unsubscribeHostApi = subscribeHostApi?.((paseo) => host.attach(paseo));
  const library = () => host.library();
  const interactionsHandle = registerInteractions(server, host);
  const handoffsHandle = registerHandoffs(server, host);
  const proposalsHandle = registerProposalNotifications(host);
  // 统一 SQLite 控制面与分布式策略引擎（启动期支持失败记录并在后续操作按需重试一次）。
  const controlPlane = new ControlPlaneRuntime();
  const detachControlPlane = host.attachControlPlane(controlPlane);
  // 任务存储的所有写入路径（RPC、MCP 工具、自动结算）统一投影到控制面。
  const detachTaskProjection = attachTaskControlPlaneProjection(host);
  let stopping = false;
  let controlPlaneStarted = false;
  let controlPlaneInFlight = false;
  let controlPlaneRetryUsed = false;
  let migrateControlPlane: Promise<unknown> = Promise.resolve();
  const runControlPlaneStart = (isRetry = false): Promise<unknown> => {
    if (stopping || controlPlaneStarted || controlPlaneInFlight) return migrateControlPlane;
    if (isRetry && controlPlaneRetryUsed) return migrateControlPlane;
    if (isRetry) controlPlaneRetryUsed = true;
    controlPlaneInFlight = true;
    const run = controlPlane
      .start()
      .then(
        (result) => {
          controlPlaneStarted = true;
          return result;
        },
        (error: unknown) => {
          console.error("toolkit-bots: 控制面初始化迁移失败", error);
          return undefined;
        },
      )
      .finally(() => {
        controlPlaneInFlight = false;
      });
    migrateControlPlane = run;
    return run;
  };
  void runControlPlaneStart(false);
  // 运行期 ask_bot 委派写盘后实时投影到控制面。
  const detachDelegationProjection = onDelegationsSaved((records) => {
    if (!controlPlaneStarted) void runControlPlaneStart(true);
    controlPlane.syncDelegations(Object.values(records));
  });
  // Project links on other Paseo machines: dispatch watcher, policy gate, presence cache, and live control-plane projection.
  const remote = new RemoteServices(host, {
    policy: controlPlane.policy,
    presence: controlPlane.presence,
    onDispatchSaved: (rows) => {
      if (!controlPlaneStarted) void runControlPlaneStart(true);
      controlPlane.syncRemoteDispatches(rows);
    },
  });
  const detachRemote = host.attachRemote(remote);
  remote.start();
  controlPlane.startPresenceProbe(remote.hosts, () => host.paseo !== null);
  // Bots' tools and connected apps go through this relay; it reads the saved settings on every call.
  const relay = new Relay(host, BOT_TOOLS);
  const oauth = new McpOAuth(host, () => relay.start());
  const oauthProxy = new McpOAuthProxy(host, relay, oauth);
  const startRelay = relay
    .start()
    .catch((error: unknown) => console.error("toolkit-bots: couldn't start the relay", error));
  // Settles dispatches whose worker chat ended without a report.
  const stopTaskRuntime = startTaskRuntime(host);
  const scheduler = new RoutineScheduler(host, relay);
  const journal = new MemoryJournal();
  const given = new GivenLedger();
  const commands = new CommandAllowlist();
  const stopController = new AbortController();
  // 会话存档：归属账本始终保存；正文副本可在设置中关闭（默认开启）。
  const chatArchive = new BotChatArchive({
    transcriptsEnabled: async () => (await host.values())?.chatArchive?.transcripts !== false,
  });
  const migrateArchive = chatArchive
    .migrateLegacy(legacyChatRecordsDir())
    .catch((error: unknown) =>
      console.error("toolkit-bots: couldn't migrate the v1 chat archive", error),
    );
  // 每个处理函数与钩子都会携带插件 Paseo API；当首次控制面启动失败时，在后续操作按需重试一次。
  const attach = ({ paseo }: PluginHandlerContext) => {
    host.attach(paseo);
    if (!controlPlaneStarted) void runControlPlaneStart(true);
  };

  registerBotsLifecycle(server, {
    host,
    oauthProxy,
    commands,
    onTurnStarted: (event) => turnStarted(host, journal, event, given),
    onTurnEnded: (event) => turnEnded(host, journal, scheduler, event, given),
    recoverInteractions: interactionsHandle.recover,
    retryProposals: proposalsHandle.retryForAgent,
    notifyHandoff: handoffsHandle.onTurnAfter,
    chatArchive,
  });

  registerCore(server, { host, scheduler, library, attach, given });
  registerMemory(server, { journal });
  registerMcp(server, { oauth, oauthProxy });
  registerApps(server, { host, relay });
  registerTaskRpc(server, host, relay, attach, stopController.signal);
  registerCommands(server, { commands });
  registerControlPlane(server, { host, attach });
  registerProjects(server, { host, attach });
  registerSimpleRoutes(server, { host, scheduler, library, attach, chatArchive });

  return async () => {
    stopping = true;
    stopController.abort();
    unsubscribeHostApi?.();
    oauthProxy.stop();
    await oauth.stop();
    interactionsHandle.stop();
    await handoffsHandle.stop();
    await proposalsHandle.stop();
    await scheduler.stop();
    stopTaskRuntime();
    await remote.stop();
    detachRemote();
    await migrateControlPlane;
    detachDelegationProjection();
    detachTaskProjection();
    detachControlPlane();
    await controlPlane.close();
    await startRelay;
    await relay.stop();
    await migrateArchive;
    await prepareHome;
    resetComposioCache();
    resetTaskStore();
    resetProposalStores();
    clearDocumentStoreCache();
    clearChatContinuations();
  };
}
