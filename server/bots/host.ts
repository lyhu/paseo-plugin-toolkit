import type { PluginSettings } from "@getpaseo/plugin/server";
import {
  EMPTY_LIBRARY,
  type Bot,
  type BotSettingsValues,
  type botSettings,
  type Library,
} from "../../shared/bots/bot";
import { BotChatIndex, type BotChatInfo } from "./host/bot-chat-index";
import type { PaseoApi } from "../platform/paseo/types";
import { PaseoConnection, type PaseoListener } from "./host/paseo-connection";
import type { RoutineRecord, RoutineRun } from "../../shared/bots/rpc/routines";
import type { ControlPlaneRuntime } from "./control-plane/runtime";
import type { RemoteServices } from "./remote";
import { HandoffService } from "./handoffs";

/** scoped routine 工具借用 host 的 scheduler；它们绝不自己创建 timer。 */
export interface RoutineService {
  status(): Promise<{
    scheduler: boolean;
    timeZone: string;
    error: string | null;
    routines: Record<string, RoutineRecord>;
  }>;
  runNow(botId: string, routineId: string, requestKey?: string): Promise<{ run: RoutineRun }>;
  cancelRun(
    botId: string,
    routineId: string,
    runId: string,
  ): Promise<{ run: RoutineRun; sessionReopened: boolean }>;
}

// 每个 server 功能都需要两样东西：已保存的 settings（server 端只读）与插件的 Paseo API。
// 这里只做 settings 读取与三个内部 module 的组合；连接、chat 归属索引与 routine 注册
// 各自维护自己的状态，BotsHost 仍是它们对外的统一门面。

export class BotsHost {
  readonly settings: PluginSettings<typeof botSettings.schema>;
  private readonly connection = new PaseoConnection();
  private readonly chats: BotChatIndex;
  private routineService: RoutineService | null = null;

  constructor(settings: PluginSettings<typeof botSettings.schema>) {
    this.settings = settings;
    this.chats = new BotChatIndex(() => this.connection.paseo);
  }

  attachRoutines(service: RoutineService): () => void {
    this.routineService = service;
    return () => {
      if (this.routineService === service) this.routineService = null;
    };
  }

  requireRoutines(): RoutineService {
    if (!this.routineService)
      throw new Error(
        "The routine scheduler is not available. Reopen the Bots plugin and try again.",
      );
    return this.routineService;
  }

  private remote: RemoteServices | null = null;
  private controlPlaneRuntime: ControlPlaneRuntime | null = null;
  private handoffService: HandoffService | null = null;

  /** Unified SQLite control plane + distributed policy engine. */
  attachControlPlane(runtime: ControlPlaneRuntime): () => void {
    this.controlPlaneRuntime = runtime;
    return () => {
      if (this.controlPlaneRuntime === runtime) this.controlPlaneRuntime = null;
    };
  }

  get controlPlane(): ControlPlaneRuntime | null {
    return this.controlPlaneRuntime;
  }

  requireControlPlane(): ControlPlaneRuntime {
    if (!this.controlPlaneRuntime) {
      throw new Error("The control plane isn't ready yet. Try again in a moment.");
    }
    return this.controlPlaneRuntime;
  }

  /** 单宿主共享的 Bot Handoff 深 module（持有唯一 Delegations 写队列与续聊锁）。 */
  get handoffs(): HandoffService {
    if (!this.handoffService) this.handoffService = new HandoffService(this);
    return this.handoffService;
  }

  /** Project links, remote dispatch and activity (server/remote). */
  attachRemote(services: RemoteServices): () => void {
    this.remote = services;
    return () => {
      if (this.remote === services) this.remote = null;
    };
  }

  get remoteServices(): RemoteServices | null {
    return this.remote;
  }

  requireRemote(): RemoteServices {
    if (!this.remote) throw new Error("Project links aren't ready yet. Try again in a moment.");
    return this.remote;
  }

  attach(paseo: PaseoApi, fallback = false): void {
    this.connection.attach(paseo, fallback);
  }

  /** 固定使用插件长期客户端，忽略之后处理函数传入的调用方作用域客户端。 */
  pin(paseo: PaseoApi): void {
    this.connection.pin(paseo);
  }

  onAttach(listener: PaseoListener): () => void {
    return this.connection.onAttach(listener);
  }

  get hasPluginApi(): boolean {
    return this.connection.hasPluginApi;
  }

  get paseo(): PaseoApi | null {
    return this.connection.paseo;
  }

  /** The Paseo API, or an error a tool can show the agent. */
  requirePaseo(): PaseoApi {
    return this.connection.requirePaseo();
  }

  get bootstrapError(): string | null {
    return this.connection.bootstrapError;
  }
  set bootstrapError(value: string | null) {
    this.connection.bootstrapError = value;
  }

  async values(): Promise<BotSettingsValues | null> {
    const state = await this.settings.read();
    return state.status === "ready" ? state.values : null;
  }

  async library(): Promise<Library> {
    return (await this.values())?.library ?? EMPTY_LIBRARY;
  }

  async bots(): Promise<Bot[]> {
    return (await this.values())?.bots ?? [];
  }

  async bot(botId: string): Promise<Bot | null> {
    return (await this.bots()).find((bot) => bot.id === botId) ?? null;
  }

  /** 在 agent.open.before 等已携带 labels 的钩子中预热会话归属缓存。 */
  rememberFromLabels(
    agentId: string,
    labels: Record<string, string>,
    title?: string | null,
  ): string | null {
    return this.chats.rememberFromLabels(agentId, labels, title);
  }

  /** 使指定会话的 BotChatInfo 短时缓存失效（保留 botId 归属）。 */
  invalidateChatInfo(agentId: string): void {
    this.chats.invalidateInfo(agentId);
  }

  /** A bot chat's bot, its current title (Paseo names chats after their first message), routine and labels; null for other agents. */
  async chatOf(agentId: string, options?: { forceRefresh?: boolean }): Promise<BotChatInfo | null> {
    return this.chats.chatOf(agentId, options);
  }

  /** The bot a chat belongs to, from the label it was created with; null for other agents. */
  async botIdOf(agentId: string): Promise<string | null> {
    return this.chats.botIdOf(agentId);
  }
}
