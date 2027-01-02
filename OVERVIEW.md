# Paseo Toolkit

## English

Toolkit adds cross-Host sidebar navigation, workspace quick questions, composer prediction, conversation display tools, and optional bot chats to Paseo. The new sidebar has Project, Host, Name, and Groups views. Use the header and context menus to create, edit, delete, and reorder groups, change project membership, sort projects within a group, or reveal local projects and workspaces in Finder / File Explorer / file manager on desktop. Opening a workspace retains Paseo’s native Agent and Terminal tabs.

Bots are off by default. Once enabled, track delegations, project dispatches, and enabled orchestrated tasks by bot, host, and environment under Inbox → Work items, jump back to originating or execution sessions, inspect direct host actions in project activity, and spot missed or repeatedly failing routines. Cross-host approvals remain on the target host.

On desktop and web, the new sidebar supports independent activity tabs through Toolkit Tab API v1. Drag to reorder tabs, right-click to manage visibility, or switch from the Command Center.

Workbench is off by default. Enable it on one stable configuration Host for shared organization; one switch controls the screen, sidebar tree, and themes. The sidebar still provides navigation, project groups, and themes, while the Knowledge & Action entry and its personal AI, memory, skills, and creation plans have been removed. History search still covers explicitly indexed sessions, shows coverage, and reads user and assistant text rather than tool output. Four Workbench palettes are available through Paseo’s Settings → Appearance. On wide web and desktop screens, the on-by-default Explorer rail replaces the tabs at the top of the workspace's right panel with a vertical icon bar for Files, Changes, Sessions, and the GitFlux plugin; clicking the current icon collapses the panel and the rail with it.

Quick questions can be written manually or suggested from workspace history, including archived sessions. Review and save candidates before using them. History summaries, prompt enhancement, composer prediction, and smart session titles share a configured OpenAI-compatible endpoint, with a host default and optional workspace overrides. Summaries send user questions and nearby assistant text; enhancement sends the draft and limited project context; composer prediction runs on demand for open idle web/desktop composers, sending only current-thread user and assistant text with obvious secrets redacted, and accepts into an editable draft on Tab without sending. Credentials remain on the host. On desktop and web, Toolkit also adds a floating host seal in the top-left corner of agent chats, an animated running border around active composers, a transitional Fork conversation action with flattened branched-session history, default-off DSH Plan mode for new drafts, and Markdown in-file find preview. Sticky questions, sent-message protection, compact activity, composer prediction, host seal, running border, Fork conversation, DSH Plan mode default off, and Markdown find preview have separate switches and are enabled by default. Mermaid rendering is native in Paseo 0.18 and is no longer a plugin feature.

Toolkit’s Sessions feature is enabled by default and includes automatic titles, the right-side session list, and Archive & new. Smart session titles reuse those model settings and maintain business titles during the first five completed requests of new sessions with known boundaries. The turn window and 30-character title limit are configurable; manual titles are protected. `/session-title` summarizes all readable user and assistant text, including long histories in segments, and silently sets the title without opening a panel or asking for confirmation. Sessions is one workspace panel in the right-side Explorer. It shows all sessions, including archived and unnamed ones, ordered by recent conversation activity, with turn counts, search, pins, and status filters. Double-click to open a session, or use its More menu to generate a title, copy the title, rename, or permanently delete. Archive & new sits beside the question controls: it queues naming and immediately submits native `/clear` to archive the old session and open a fresh draft. Summaries and title updates continue in the background; model failures are saved on the host. This composer action requires web or desktop. Summaries stay on the session's host. The native command owns archiving and draft creation.

The context menu for projects, workspaces, sessions, bots, and bot chats ends with 8 color marks and a clear action, drawing a 1px rounded border without changing row height or hit areas; sessions share one color across the sidebar and the right-side session list, saved on the configuration Host and synced across devices.

Sessions supports renaming, copying titles, and permanent deletion after confirmation. Permanent deletion cleans up the Paseo session, Toolkit summary and search index, and matching Codex/Claude/Grok local provider history while preserving project files. Running sessions, shared provider histories, or unverifiable ownership are refused; Codex requires CLI `thread/delete` support, and Grok uses local ACP and full-text index cleanup. Other custom launch commands and providers are not yet supported. External exports and backups are outside deletion scope.

Requires Paseo 0.23.0 or later on client and daemon, built with SDK 0.22.1; Remove project and the rich-text composer support rely on Paseo 0.23. The interface supports Chinese and English. Browser behavior and React Native components are tested; simulator and physical-device acceptance remains pending. Sticky questions and sent-message protection require web or desktop. Prompt enhancement uses a composer action and the `/enhance` command, without clipboard fallback. Disable overlapping timeline tools in other plugins to avoid duplicate rendering.

## 简体中文

Toolkit 为 Paseo 提供跨 Host 侧栏导航、工作区快捷提问、输入框预测、对话展示工具及可选的机器人对话。新版侧栏提供项目、Host、名称与分组四种视图，可通过标题栏及右键菜单新建、编辑和删除分组，调整项目归属，对分组与组内项目排序，并在桌面端为本机项目和工作区提供「在 Finder / 资源管理器 / 文件管理器中显示」。打开工作区保留原生 Agent 与 Terminal 标签。

机器人默认关闭。启用后可在「收件箱 → 工作项」按机器人、主机和环境跟进委派、项目派发及已开启的编排任务，从工作项回到原对话或执行会话。项目动态可追溯主机直接操作，例程列表会标出漏跑或连续失败。跨机审批仍在目标主机处理。

桌面端和网页端的新版侧栏通过 Toolkit Tab API v1 接受独立插件提供的活动页签，支持拖动排序、右键管理显隐和命令中心切换。

工作台默认关闭，在一台稳定的配置 Host 启用并保存共享组织；同一开关控制页面、侧栏树和主题贡献。侧栏仍提供导航、项目分组与主题，「知行空间」入口及其个人 AI、记忆、技能与创建计划已移除。历史搜索仍只覆盖显式索引的会话并显示覆盖范围，读取用户和助手文本，不包含工具输出；索引文本保存在配置 Host。四套工作台配色通过 Paseo 的“设置 → 外观”选择。网页与桌面宽屏默认开启「右侧活动栏」：工作区右侧面板顶部的页签改为最右侧的竖向图标栏，切换文件、更改、会话与 GitFlux 插件面板，再点当前图标连同图标栏一起收起。

快捷提问可手动维护，也可从含归档的工作区历史中生成候选，经审阅保存后使用。历史总结、提示词增强、输入框预测与会话智能命名共用 OpenAI 兼容端点，支持主机默认和工作区覆盖；总结发送用户提问及相邻助手文本，增强发送草稿和有限项目上下文，输入框预测仅在网页或桌面端打开空闲输入框时按需调用，发送前隐藏明显密钥，按 Tab 接受为可编辑草稿而不发送。凭据保留在主机。网页与桌面端还提供会话区左上角「主机印章」、活跃输入框「运行中边框」、支持分支历史平铺显示的过渡功能「Fork 对话」、新建草稿「DSH 计划模式默认关闭」与「Markdown 页内查找预览」。吸顶提问、已发送消息保护、紧凑活动、提示词增强、输入框预测、主机印章、运行中边框、Fork 对话、DSH 计划模式默认关闭与 Markdown 查找预览分别提供开关并默认开启。Mermaid 渲染已由 Paseo 0.18 原生提供，不再是插件功能。

标题自动生成、会话列表面板和归档新建默认开启，可分别在「会话」和「对话与输入」分页控制。关闭面板或自动命名不影响手动命令 `/session-title`。会话智能命名复用同一模型配置，默认在可确认轮次的新会话前五轮维护业务标题，轮数和默认 30 字的长度限制可配置，人工标题受到保护。`/session-title` 生成简短命名摘要；长会话优先提取用户问题并限制输入长度，摘要标注采样与裁剪情况，静默自动设置标题，不打开面板或要求确认；右侧 workspace 共用「会话列表」，默认包含全部会话（含归档及未命名），按最近会话时间倒序显示序号、标题、时间和轮次，支持搜索、置顶和状态筛选；双击打开，「更多」下拉菜单可生成标题、复制标题、重新命名及永久删除。提问按钮旁的「归档新建」先保存后台命名任务，立即提交原生 `/clear`，由宿主归档旧会话并打开新草稿；摘要与标题在后台继续处理，模型失败保留在 Host 后台记录。此输入框操作限网页或桌面。摘要保存在会话所在主机。归档与新草稿切换由原生命令完成。

项目、工作区、会话、机器人和机器人会话的快捷菜单底部提供 8 色颜色标记与清除选项，以 1px 圆角细边框围住提醒而不改变行高与点击区域；同一会话在侧栏与右侧会话列表中共用同一颜色，按配置 Host 保存并跨设备共享。

会话列表支持标题重新命名、复制及确认后永久删除。永久删除同时清理 Paseo 会话、Toolkit 摘要和搜索索引、对应 Codex／Claude／Grok 本机原始会话历史，保留项目文件。运行中、共享原始历史或无法核实归属的会话禁止删除；Codex 需要 CLI 支持 `thread/delete`，支持 Grok 本机 ACP 接入并清理其全文索引；其他自定义启动命令和其他 Provider 暂不支持。外部导出与备份不在删除范围。

客户端和守护进程需要 Paseo 0.23.0 及以上（基于 SDK 0.22.1 构建，「移除项目」与富文本输入框兼容依赖 Paseo 0.23），界面支持中英文。已进行浏览器验证与 React Native 组件测试，尚待模拟器和真机验收。吸顶与已发送消息保护限网页或桌面；提示词增强使用输入框操作与 `/enhance` 斜杠命令，不使用剪贴板降级。请关闭其他插件中的重叠时间线工具，避免重复渲染。
