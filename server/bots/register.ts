import type { PluginCleanup, PluginRpcContract } from "@getpaseo/plugin";
import type { PluginSettings } from "@getpaseo/plugin/server";
import { chatViewSettings } from "../../shared/settings/plugin";
import * as botRpc from "../../shared/bots/rpc";
import * as interactionRpc from "../../shared/bots/interaction";
import * as handoffRpc from "../../shared/bots/handoff";
import * as oauthRpc from "../../shared/bots/mcp-oauth";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { ensureBotsHome, migrateRenamedPluginData } from "./bot-home";
import { CommandAllowlist } from "./commands";
import { MemoryJournal } from "./journal";
import { RoutineScheduler } from "./scheduler";
import { migrateBotSkills } from "./library";
import { McpOAuth } from "./mcp-oauth";
import { McpOAuthProxy } from "./mcp-oauth-proxy";
import { turnEnded, turnStarted } from "./activity";
import { registerBotsLifecycle } from "./lifecycle";
import { BotsHost } from "./host";
import { RemoteServices } from "./remote";
import { registerInteractions } from "./interactions";
import { registerTaskRpc } from "./task-rpc";
import { startTaskRuntime } from "./task-runtime";
import { registerHandoffs } from "./handoffs";
import { connectSchedulerHost } from "./connection";
import { Relay } from "./relay";
import { resetComposioCache } from "./composio";
import { registerProposalNotifications, resetProposalStores } from "./proposals";
import { resetTaskStore } from "./tasks";
import { BOT_TOOLS } from "./tools";
import { botSettings } from "../../shared/bots/bot";
import { registerApps } from "./registration/apps";
import { registerCommands } from "./registration/commands";
import { registerCore } from "./registration/core";
import { registerMcp } from "./registration/mcp";
import { registerMemory } from "./registration/memory";
import { registerProjects } from "./registration/projects";
import { registerSimpleRoutes } from "./registration/routes";
import type { PaseoApi } from "./paseo";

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
  features: PluginSettings<typeof chatViewSettings.schema>,
  options?: { subscribeHostApi?: (listener: (paseo: PaseoApi) => void) => () => void },
) {
  const settings = server.registerSettings(botSettings);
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
    ...botRpc,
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
    console.error("paseo-bots: couldn't move the data of the old paseo-bot plugin", error);
  }
  // Moves the old folder if needed and writes the Bots project icon.
  const prepareHome = ensureBotsHome()
    .then(migrateBotSkills)
    .catch((error: unknown) =>
      console.error("paseo-bots: couldn't prepare the Bots folder", error),
    );
  const host = new BotsHost(settings);
  const unsubscribeHostApi = subscribeHostApi?.((paseo) => host.attach(paseo));
  const library = () => host.library();
  let recoverInteractions: (agentId: string) => void = () => {};
  let retryProposals: (agentId: string) => void = () => {};
  let notifyHandoff: (
    event: import("@getpaseo/plugin/server").PluginHookEvents["agent.turn.after"],
    paseo: PaseoApi,
  ) => Promise<void> = async () => {};
  const stopInteractions = registerInteractions(server, host, {
    registerHooks: false,
    onRecover: (handler) => {
      recoverInteractions = handler;
    },
  });
  const stopHandoffs = registerHandoffs(server, host, {
    registerHooks: false,
    onTurnAfter: (handler) => {
      notifyHandoff = handler;
    },
  });
  const stopProposalNotifications = registerProposalNotifications(server, host, {
    registerHooks: false,
    onRetry: (handler) => {
      retryProposals = handler;
    },
  });
  const disconnectSchedulerHost = connectSchedulerHost(host);
  // Project links on other Paseo machines: dispatch watcher and activity observer.
  const remote = new RemoteServices(host);
  const detachRemote = host.attachRemote(remote);
  remote.start();
  // Bots' tools and connected apps go through this relay; it reads the saved settings on every call.
  const relay = new Relay(host, BOT_TOOLS);
  const oauth = new McpOAuth(host, () => relay.start());
  const oauthProxy = new McpOAuthProxy(host, relay, oauth);
  const startRelay = relay
    .start()
    .catch((error: unknown) => console.error("paseo-bots: couldn't start the relay", error));
  // Settles dispatches whose worker chat ended without a report.
  const stopTaskRuntime = startTaskRuntime(host);
  const scheduler = new RoutineScheduler(host, relay);
  const journal = new MemoryJournal();
  const commands = new CommandAllowlist();
  // Every handler and hook receives the plugin's Paseo API; features that start chats need it.
  const attach = ({ paseo }: PluginHandlerContext) => host.attach(paseo);

  registerBotsLifecycle(server, {
    host,
    oauthProxy,
    commands,
    onTurnStarted: (event) => turnStarted(host, journal, event),
    onTurnEnded: (event) => turnEnded(host, journal, scheduler, event),
    recoverInteractions: (agentId) => recoverInteractions(agentId),
    retryProposals: (agentId) => retryProposals(agentId),
    notifyHandoff: (event, paseo) => notifyHandoff(event, paseo),
  });

  registerCore(server, { host, scheduler, library, attach });
  registerMemory(server, { journal });
  registerMcp(server, { oauth, oauthProxy });
  registerApps(server, { host, relay });
  registerTaskRpc(server, host, relay, attach);
  registerCommands(server, { commands, host, registerHooks: false });
  registerProjects(server, { host, attach });
  registerSimpleRoutes(server, {
    host,
    journal,
    scheduler,
    library,
    attach,
    registerHooks: false,
  });

  return async () => {
    unsubscribeHostApi?.();
    oauthProxy.stop();
    await oauth.stop();
    stopInteractions();
    await stopHandoffs();
    await stopProposalNotifications();
    await scheduler.stop();
    await disconnectSchedulerHost();
    stopTaskRuntime();
    await remote.stop();
    detachRemote();
    await startRelay;
    await relay.stop();
    await prepareHome;
    resetComposioCache();
    resetTaskStore();
    resetProposalStores();
  };
}
