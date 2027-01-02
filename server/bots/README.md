# server/bots：机器人（Bots）服务端

本目录是 Toolkit Bots 在 Paseo 守护进程里运行的部分：保存和读取各 Bot 的本机数据、接住会话生命周期钩子、给会话挂载插件工具、运行例程，以及 Bot 之间的委派与通知。界面在 `client/bots/`，两端共用的类型、纯函数和 RPC 定义在 `shared/bots/`。

## 拥有什么

| 数据                                                                                 | 位置（`$PASEO_HOME/plugin-data/toolkit-bots/` 下）                          | 写入方                                                                                           |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Bot 文件夹：`MEMORY.md`、`memory/` 主题文件、每日日志、技能链接、上传文件            | `shared/Bots/<botId>/`，即会话的工作目录                                    | Bot 自己用文件工具写，应用经 [journal.ts](journal.ts) 写，日志由 [activity.ts](activity.ts) 追加 |
| 记忆修改记录                                                                         | `journal/<botId>.ndjson`                                                    | [journal.ts](journal.ts)                                                                         |
| 会话存档（归属账本与正文副本）                                                       | `chats/<botId>/`                                                            | [chat-archive/](chat-archive/)                                                                   |
| 例程运行记录、Webhook 密钥                                                           | `routines.json`、`webhooks.json`                                            | [scheduler.ts](scheduler.ts)                                                                     |
| 委派预占、完成通知                                                                   | `delegations.json`、`handoff-notifications/`                                | [delegations.ts](delegations.ts)、[handoff-notifications.ts](handoff-notifications.ts)           |
| 互动卡                                                                               | `interactions/`                                                             | [interactions.ts](interactions.ts)                                                               |
| 已给账本（会话拿到的人设、常驻指令与记忆指纹）                                       | `given.json`                                                                | [given-ledger.ts](given-ledger.ts)                                                               |
| 分布式工单控制面（工单、DAG 依赖、执行、回执、审批门、策略审计、主机状态与会话缓存） | `control-plane.sqlite`（首次导入自动备份至 `migrations/v1-backup-<时间>/`） | [control-plane/](control-plane/)、[policy/](policy/)                                             |
| 删除 Bot 后移出的数据                                                                | `trash/<botId>-<时间>/`                                                     | [bot-cleanup.ts](bot-cleanup.ts)                                                                 |

Bot 的设置（人设、常驻指令、例程、暂停状态等）保存在 Paseo 的插件设置里，不在这里。服务端通过 [host.ts](host.ts) 的 `BotsHost` 读取。

## 回合生命周期

钩子统一在 [lifecycle.ts](lifecycle.ts) 注册，装配在 [register.ts](register.ts)。

```mermaid
sequenceDiagram
  participant P as Paseo
  participant L as lifecycle.ts
  participant J as journal.ts
  participant G as given-ledger.ts
  participant N as handoff-notifications.ts
  P->>L: agent.turn.before（waits:false，不能改消息）
  L->>J: begin(botId, chatId)：记下本回合开始时的记忆快照
  L->>G: observe：第一次见到这个会话时记下指纹
  P->>L: agent.turn.after
  L->>L: 例程结果写入 scheduler.finished
  L->>J: end：记录本会话的改动，必要时补救并行写丢
  L->>G: absorbMemory：本会话自己改的记忆算已知
  L->>N: capture：委派会话的回合结束，判断是否该通知发起方
```

## 必须保持为真

- **回合结束不等于请求结算。** 被委派的会话如果还有待回答的互动卡，或者它又委派出去、下游仍在运行，就不给发起方发「已完成」，等下一个回合再判断。守卫：`stillWaiting` / `owesChat`（[handoff-notifications.ts](handoff-notifications.ts)）、`hasOpenChatCard`（[interactions.ts](interactions.ts)）。探测出错时退回旧行为（照常结算），避免通知永远发不出去。
- **完成通知只投递一次。** 通知文本和 `messageId` 在首次写盘时就固定，重试只重放原样内容。因此不要在投递时动态改写通知文本（包括上下文更新）。
- **不信任模型给出的 agentId。** 插件工具的调用方身份来自 [relay.ts](relay.ts) 按 `botId/agentId` 签名的令牌，而不是工具参数。续聊委派前核对这个会话确实是本 Bot 为目标 Bot 发起的（[handoffs.ts](handoffs.ts)）。
- **被暂停的 Bot 不接新活。** 定时和 Webhook 例程记为 `skipped-paused`（[scheduler.ts](scheduler.ts)），`ask_bot` 被拒绝并说明原因（[tools/bots.ts](tools/bots.ts)），发给它的完成通知保持未结算，恢复后由重试投递（[handoff-notifications.ts](handoff-notifications.ts)）。用户手动「立即运行」不受影响。已经在运行的会话不会被自动停止：客户端在暂停后询问用户，同意才逐个调用 `stopAgent`（`client/bots/surface/menus.ts`、`client/bots/stop-agent.ts`）。
- **写入 Bot 可读区域之外的日志、标题和通知前先脱敏。** 使用 `redactSecrets`（[activity.ts](../../shared/bots/activity.ts)），它同时识别中日韩标签和全角分隔符。
- **截断按字素簇。** 使用 `cutText`（[activity.ts](../../shared/bots/activity.ts)），不要直接用 `slice`，否则会切开 emoji 或代理对。
- **持久化字段只做向后兼容的扩展。** 新字段一律可选（例如 `Bot.paused`、`RoutineRun.limited`），旧文档和旧客户端必须仍能解析。

## 陷阱

- **记忆的并行合并只补救两种情况。** 同一个 Bot 的多个会话同时运行时，某个会话按旧副本整份写回，可能抹掉别处刚记下的行。回合结束时，`mergeConcurrent`（[journal.ts](journal.ts)）只做两件事：放回被抹掉的、其他来源新增的行；再删掉被旧副本带回的、其他来源删掉的行。本会话开始时就能看到的行被删掉，算它有意为之。补救另记一条 `via: "merge"` 的记录，可以撤销。
- **记忆改动的归属是近似的。** 有其他回合在进行时，回合开始阶段不记「应用外修改」，这期间的改动记到最先结束的那个会话上。如果两个会话都还没结束就互相覆盖，合并无法察觉。
- **额度受限不是任务失败。** `isProviderLimit`（[turn-failure.ts](../../shared/bots/turn-failure.ts)）靠错误文案识别用量或限流，属于启发式判断。识别到时，例程运行标记 `limited`，不计入连续失败；完成通知会写明稍后用 `check_chat` 查看，不必重做。
- **上下文更新只覆盖 Bots 输入框。** 会话开始后改了人设、常驻指令或记忆，通过 Bots 输入框发出的下一条消息会带上一段更新（`GivenLedger.take`，[given-ledger.ts](given-ledger.ts)），界面显示时去掉这一段。在 Paseo 原生界面直接输入的消息无法加注。
- **`agent.turn.before` 不等待，也不能改消息。** 需要在消息里加内容，只能在插件自己发出的消息上做。
- **Paseo 的 `agents.list` 标签过滤按「全部匹配」执行。** 结果仍要在本地再核对一次标签，兼容忽略过滤条件的旧宿主。
- **收件箱读取有上限。** `listPermissions`（[pending.ts](pending.ts)）优先命中 `control-plane.sqlite` 的 `bot_chat_cache`（15 秒 TTL + 生命周期增量更新），未命中时最多同时读 4 个 Bot、每个 Bot 最多 4 秒；超时的 Bot 把覆盖标为不完整，不拖慢整个列表。
- **正式任务编排默认开启。** `tasksEnabled()` 默认返回 `true`，可通过设置环境变量 `PASEO_BOTS_TASKS=0`（或 `false` / `off`）显式关闭。
- **生产写操作默认走代码层策略审批门。** 对 `env === "prod"` 的远端写操作会先经过 [policy/engine.ts](policy/engine.ts) 判定并创建 `policy_approval` Gate，审批记录脱敏写入 `policy_audit_log`。
- **删除 Bot 不会自动删数据。** 只有用户在删除后的第二个确认框里选择清理，才调用 `trashBotData`（[bot-cleanup.ts](bot-cleanup.ts)）。菜单删除和「保存删除 Bot 的提案」共用客户端的 `offerCleanup`（`client/bots/surface/delete-bot.ts`）。Bot 仍在设置里或还有会话在运行时拒绝清理；数据会移进回收站目录，不会直接删除。

## 改 X 从 Y 开始

| 想改                                   | 从这里开始                                                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 系统提示词的内容或顺序                 | [`promptSections`](../../shared/bots/bot.ts)、[prompt.ts](prompt.ts) 的 `promptContext`                                                                    |
| 记忆注入预算、超预算提示               | [memory.ts](memory.ts) 的 `memoryForPrompt`，面板在 `client/bots/panel/KnowledgeSections.tsx`，「整理记忆」提示词在 `client/bots/panel/memory-tidy.ts`     |
| 记忆历史、撤销、并行合并               | [journal.ts](journal.ts)、[`mergeConcurrentLines`](../../shared/bots/memory-merge.ts)                                                                      |
| 例程调度、运行状态                     | [scheduler.ts](scheduler.ts)、[`routineAttention`](../../shared/bots/routines.ts)                                                                          |
| Bot 之间的委派与完成通知               | [handoffs.ts](handoffs.ts)、[handoff-notifications.ts](handoff-notifications.ts)                                                                           |
| 插件工具（`ask_bot`、`check_chat` 等） | [tools/](tools/)，挂载与鉴权在 [relay.ts](relay.ts)                                                                                                        |
| 收件箱聚合                             | [pending.ts](pending.ts)                                                                                                                                   |
| 分布式工单控制面、主机缓存与会话缓存   | [control-plane/](control-plane/)，RPC 注册在 [registration/control-plane.ts](registration/control-plane.ts)，前端视图在 `client/bots/ControlPlaneView.tsx` |
| 环境安全策略与 `prod` 写审批门         | [policy/](policy/)，共享契约在 `shared/bots/policy.ts` 与 `shared/bots/rpc/policy.ts`                                                                      |
| 删除 Bot 的影响说明与清理              | [bot-cleanup.ts](bot-cleanup.ts)，界面文案在 `client/bots/surface/delete-bot.ts`                                                                           |
| RPC 注册                               | [registration/](registration/)，定义在 `shared/bots/rpc/`                                                                                                  |
