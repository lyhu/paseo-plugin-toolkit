# Paseo Toolkit

## English

Toolkit adds cross-Host sidebar navigation, personal AI sessions, workspace quick questions, composer prediction, conversation display tools, and optional bot chats to Paseo. The new sidebar has Project, Host, Name, and Groups views. Use the header and context menus to create, edit, delete, and reorder groups, change project membership, or sort projects within a group. Opening a workspace retains Paseo’s native Agent and Terminal tabs.

Bots are off by default. Once enabled, track delegations, project dispatches, and enabled orchestrated tasks by bot, host, and environment under Inbox → Work items, jump back to originating or execution sessions, inspect direct host actions in project activity, and spot missed or repeatedly failing routines. Cross-host approvals remain on the target host.

On desktop and web, the new sidebar supports independent activity tabs through Toolkit Tab API v1. Drag to reorder tabs, right-click to manage visibility, or switch from the Command Center.

Workbench is off by default. Enable it on one stable configuration Host for shared organization; one switch controls the screen, sidebar tree, and themes. Knowledge & Action is available from the classic sidebar and reuses a native workspace and its conversations. The native header opens a right-side panel for skills, memory and reference projects. Workbench omits remove/delete actions for this entry; other native deletion surfaces are outside plugin control. Only confirmed, enabled memory in the matching scope enters context. Skills are real files; disable removes them from discovery and future context. Existing sessions may retain loaded content, so start a new session after skill changes. Reloading the plugin also requires a new personal AI session to reconnect its tools. Provider permissions still apply.

Creation requests become editable plans before the user confirms execution. Remote operations target the selected Host and require an existing directory there. Partial and unknown outcomes are shown without automatically repeating creation. History search covers explicitly indexed sessions, shows coverage, and reads user and assistant text rather than tool output. The configuration Host stores memory and indexed text; personal AI sends selected context to the chosen Provider. Four Workbench palettes are available through Paseo’s Settings → Appearance.

Quick questions can be written manually or suggested from workspace history, including archived sessions. Review and save candidates before using them. History summaries, prompt enhancement, composer prediction, and smart session titles share a configured OpenAI-compatible endpoint, with a host default and optional workspace overrides. Summaries send user questions and nearby assistant text; enhancement sends the draft and limited project context; composer prediction runs on demand for open idle web/desktop composers, sending only current-thread user and assistant text with obvious secrets redacted, and accepts into an editable draft on Tab without sending. Credentials remain on the host. Sticky questions, sent-message protection, compact activity, and composer prediction have separate switches and are enabled by default. Mermaid rendering is native in Paseo 0.18 and is no longer a plugin feature.

Toolkit’s Sessions feature is enabled by default and includes automatic titles, the right-side session list, and Archive & new. Smart session titles reuse those model settings and maintain business titles during the first five completed requests of new sessions with known boundaries. The turn window and 30-character title limit are configurable; manual titles are protected. `/session-title` summarizes all readable user and assistant text, including long histories in segments, and silently sets the title without opening a panel or asking for confirmation. Sessions is one workspace panel in the right-side Explorer. It shows all sessions, including archived and unnamed ones, ordered by recent conversation activity, with turn counts, search, pins, and status filters. Double-click to open a session, or use its More menu to generate a title, copy the title, rename, or permanently delete. Archive & new sits beside the question controls: it queues naming and immediately submits native `/clear` to archive the old session and open a fresh draft. Summaries and title updates continue in the background; model failures are saved on the host. This composer action requires web or desktop. Summaries stay on the session's host. The native command owns archiving and draft creation.

Sessions supports renaming, copying titles, and permanent deletion after confirmation. Permanent deletion cleans up the Paseo session, Toolkit summary and search index, and matching Codex/Claude/Grok local provider history while preserving project files. Running sessions, shared provider histories, or unverifiable ownership are refused; Codex requires CLI `thread/delete` support, and Grok uses local ACP and full-text index cleanup. Other custom launch commands and providers are not yet supported. External exports and backups are outside deletion scope.

Requires Paseo 0.23.0 or later on client and daemon, built with SDK 0.22.1; Remove project and the rich-text composer support rely on Paseo 0.23. The interface supports Chinese and English. Browser behavior and React Native components are tested; simulator and physical-device acceptance remains pending. Sticky questions and sent-message protection require web or desktop. Prompt enhancement uses a composer action and the `/enhance` command, without clipboard fallback. Disable overlapping timeline tools in other plugins to avoid duplicate rendering.

## 简体中文

Toolkit 为 Paseo 提供跨 Host 侧栏导航、个人 AI 会话、工作区快捷提问、输入框预测、对话展示工具及可选的机器人对话。新版侧栏提供项目、Host、名称与分组四种视图，可通过标题栏及右键菜单新建、编辑和删除分组，调整项目归属，并对分组与组内项目排序。打开工作区保留原生 Agent 与 Terminal 标签。

机器人默认关闭。启用后可在「收件箱 → 工作项」按机器人、主机和环境跟进委派、项目派发及已开启的编排任务，从工作项回到原对话或执行会话。项目动态可追溯主机直接操作，例程列表会标出漏跑或连续失败。跨机审批仍在目标主机处理。

桌面端和网页端的新版侧栏通过 Toolkit Tab API v1 接受独立插件提供的活动页签，支持拖动排序、右键管理显隐和命令中心切换。

工作台默认关闭，在一台稳定的配置 Host 启用并保存共享组织；同一开关控制页面、侧栏树和主题贡献。经典侧栏的「知行空间」入口位于分组上方，复用原生工作区和历史对话；原生标题栏入口在右侧面板管理技能、记忆和参考项目。工作台不提供该入口的删除/移除操作；插件无法拦截其他原生入口的删除。只有已确认、已启用且作用域匹配的记忆进入上下文。技能保存为真实文件，禁用后移出发现目录和后续上下文；已有会话可能保留已加载内容，修改技能后需新建会话。插件重载后也需新建个人 AI 会话重新连接工具。Provider 权限确认仍然生效。

创建请求先形成可编辑计划，由用户确认执行。远端操作发往所选 Host，目标目录须预先存在。部分完成和未知结果单独显示，不自动重复创建。历史搜索只覆盖显式索引的会话并显示覆盖范围，读取用户和助手文本，不包含工具输出。配置 Host 保存记忆与索引文本，个人 AI 将选定上下文发送给所选 Provider。四套工作台配色通过 Paseo 的“设置 → 外观”选择。

快捷提问可手动维护，也可从含归档的工作区历史中生成候选，经审阅保存后使用。历史总结、提示词增强、输入框预测与会话智能命名共用 OpenAI 兼容端点，支持主机默认和工作区覆盖；总结发送用户提问及相邻助手文本，增强发送草稿和有限项目上下文，输入框预测仅在网页或桌面端打开空闲输入框时按需调用，发送前隐藏明显密钥，按 Tab 接受为可编辑草稿而不发送。凭据保留在主机。吸顶提问、已发送消息保护、紧凑活动、提示词增强与输入框预测分别提供开关并默认开启。Mermaid 渲染已由 Paseo 0.18 原生提供，不再是插件功能。

标题自动生成、会话列表面板和归档新建默认开启，可分别在「会话」和「对话与输入」分页控制。关闭面板或自动命名不影响手动命令 `/session-title`。会话智能命名复用同一模型配置，默认在可确认轮次的新会话前五轮维护业务标题，轮数和默认 30 字的长度限制可配置，人工标题受到保护。`/session-title` 生成简短命名摘要；长会话优先提取用户问题并限制输入长度，摘要标注采样与裁剪情况，静默自动设置标题，不打开面板或要求确认；右侧 workspace 共用「会话列表」，默认包含全部会话（含归档及未命名），按最近会话时间倒序显示序号、标题、时间和轮次，支持搜索、置顶和状态筛选；双击打开，「更多」下拉菜单可生成标题、复制标题、重新命名及永久删除。提问按钮旁的「归档新建」先保存后台命名任务，立即提交原生 `/clear`，由宿主归档旧会话并打开新草稿；摘要与标题在后台继续处理，模型失败保留在 Host 后台记录。此输入框操作限网页或桌面。摘要保存在会话所在主机。归档与新草稿切换由原生命令完成。

会话列表支持标题重新命名、复制及确认后永久删除。永久删除同时清理 Paseo 会话、Toolkit 摘要和搜索索引、对应 Codex／Claude／Grok 本机原始会话历史，保留项目文件。运行中、共享原始历史或无法核实归属的会话禁止删除；Codex 需要 CLI 支持 `thread/delete`，支持 Grok 本机 ACP 接入并清理其全文索引；其他自定义启动命令和其他 Provider 暂不支持。外部导出与备份不在删除范围。

客户端和守护进程需要 Paseo 0.23.0 及以上（基于 SDK 0.22.1 构建，「移除项目」与富文本输入框兼容依赖 Paseo 0.23），界面支持中英文。已进行浏览器验证与 React Native 组件测试，尚待模拟器和真机验收。吸顶与已发送消息保护限网页或桌面；提示词增强使用输入框操作与 `/enhance` 斜杠命令，不使用剪贴板降级。请关闭其他插件中的重叠时间线工具，避免重复渲染。
