import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { ensureBotsHome, migrateRenamedPluginData } from "./bot-home";
import { CommandAllowlist } from "./commands";
import { MemoryJournal } from "./journal";
import { RoutineScheduler } from "./scheduler";
import { migrateBotSkills } from "./library";
import { McpOAuth } from "./mcp-oauth";
import { McpOAuthProxy } from "./mcp-oauth-proxy";
import { registerMcpOAuthLifecycle } from "./mcp-oauth-lifecycle";
import { BotsHost } from "./host";
import { RemoteServices } from "./remote";
import { registerInteractions } from "./interactions";
import { registerTaskRpc } from "./task-rpc";
import { startTaskRuntime } from "./task-runtime";
import { registerHandoffs } from "./handoffs";
import { connectSchedulerHost } from "./connection";
import { Relay } from "./relay";
import { cancelLogin } from "./composio";
import { registerProposalNotifications } from "./proposals";
import { BOT_TOOLS } from "./tools";
import { botSettings } from "../../shared/bots/bot";
import { registerApps } from "./registration/apps";
import { registerCommands } from "./registration/commands";
import { registerCore } from "./registration/core";
import { registerFleet } from "./registration/fleet";
import { registerInbox } from "./registration/inbox";
import { registerLibrary } from "./registration/library";
import { registerMcp } from "./registration/mcp";
import { registerMemory } from "./registration/memory";
import { registerProjects } from "./registration/projects";
import { registerProposals } from "./registration/proposals";
import { registerRoutines } from "./registration/routines";
import { registerShare } from "./registration/share";
import { registerTurnHooks } from "./registration/turns";

export default function contribute(server: PluginServerContext) {
  try {
    migrateRenamedPluginData();
  } catch (error) {
    console.error("paseo-bots: couldn't move the data of the old paseo-bot plugin", error);
  }
  // Moves the old folder if needed and writes the Bots project icon.
  void ensureBotsHome()
    .then(migrateBotSkills)
    .catch((error: unknown) => console.error("paseo-bots: couldn't prepare the Bots folder", error));
  const settings = server.registerSettings(botSettings);
  const host = new BotsHost(settings);
  const library = () => host.library();
  const stopInteractions = registerInteractions(server, host);
  const stopHandoffs = registerHandoffs(server, host);
  const stopProposalNotifications = registerProposalNotifications(server, host);
  const disconnectSchedulerHost = connectSchedulerHost(host);
  // Project links on other Paseo machines: dispatch watcher and activity observer.
  const remote = new RemoteServices(host);
  const detachRemote = host.attachRemote(remote);
  remote.start();
  // Bots' tools and connected apps go through this relay; it reads the saved settings on every call.
  const relay = new Relay(host, BOT_TOOLS);
  const oauth = new McpOAuth(host, () => relay.start());
  const oauthProxy = new McpOAuthProxy(host, relay, oauth);
  registerMcpOAuthLifecycle(server, host, oauthProxy);
  void relay.start().catch((error: unknown) => console.error("paseo-bots: couldn't start the relay", error));
  // Settles dispatches whose worker chat ended without a report.
  const stopTaskRuntime = startTaskRuntime(host);
  const scheduler = new RoutineScheduler(host, relay);
  const journal = new MemoryJournal();
  const commands = new CommandAllowlist();
  // Every handler and hook receives the plugin's Paseo API; features that start chats need it.
  const attach = ({ paseo }: PluginHandlerContext) => host.attach(paseo);

  registerCore(server, { host, scheduler, library, attach });
  registerMemory(server, { journal });
  registerLibrary(server);
  registerMcp(server, { oauth, oauthProxy });
  registerApps(server, { host, relay });

  registerInbox(server, { host, attach });
  registerTaskRpc(server, host, relay, attach);
  registerProposals(server, { host, attach });
  registerRoutines(server, { scheduler, attach });
  registerCommands(server, { commands, host });
  registerFleet(server);
  registerProjects(server, { host, attach });
  registerShare(server, { library });

  registerTurnHooks(server, { host, journal, scheduler });

  return async () => {
    oauthProxy.stop();
    await oauth.stop();
    cancelLogin();
    stopInteractions();
    await stopHandoffs();
    await stopProposalNotifications();
    await scheduler.stop();
    await disconnectSchedulerHost();
    stopTaskRuntime();
    await remote.stop();
    detachRemote();
    relay.stop();
  };
}
