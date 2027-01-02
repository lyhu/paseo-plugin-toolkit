export const menus: Record<string, string> = {
  // 导航与父屏
  "Back to {{label}}": "返回{{label}}",

  "Generate chat title": "生成会话标题",
  "Generating chat title...": "正在生成会话标题…",
  "Rename chat title": "修改会话标题",
  "Generate title": "生成标题",
  "Rename…": "重命名…",
  "Rename chat…": "重命名会话…",
  "Couldn't generate chat title": "无法生成会话标题",
  "Chat title updated": "会话标题已更新",
  "Chat title unchanged": "会话标题无需更新",
  "Enter a valid chat title (up to 200 characters)": "请输入有效的会话标题（最多 200 字符）",
  // 菜单标题与关闭
  "Team actions": "团队操作",
  "Close menu": "关闭菜单",
  Resize: "调整大小",

  // Bot 菜单
  "Open bot settings": "打开 Bot 设置",
  Unpin: "取消置顶",
  "Move up": "上移",
  "Move down": "下移",
  "Save as preset": "保存为预设",
  "Make a copy": "创建副本",
  "Export…": "导出…",
  "Copy bot ID": "复制 Bot ID",
  "Unarchive bot": "取消归档 Bot",
  "Archive bot": "归档 Bot",
  "Delete bot…": "删除 Bot…",
  "Pause bot": "暂停 Bot",
  "Resume bot": "恢复 Bot",
  "Duplicating...": "正在复制…",
  "Deleting...": "正在删除…",

  // Chat 菜单
  "Copy path": "复制路径",
  "Copy Agent ID": "复制 Agent ID",
  "Copy chat transcript": "复制会话记录",
  "Copy transcript": "复制记录",
  "Copying...": "正在复制…",
  "Archiving...": "正在归档…",

  // Team 菜单
  "Edit team…": "编辑团队…",
  "Open team map": "打开团队地图",
  "Delete team": "删除团队",
  "Delete team…": "删除团队…",

  // 展示菜单
  "Archived bots": "已归档 Bot",
  Shown: "已显示",
  "Hidden ({{count}})": "已隐藏（{{count}}）",
  Hidden: "已隐藏",
  "Chat order": "聊天排序",
  Manual: "手动",
  "Last activity": "最近活动",
  "Manage routines": "管理例程",

  // 确认与提示
  "Delete bot?": "删除 Bot？",
  'Delete "{{name}}"?\n\nIts chats stay on the host and remain in Paseo\'s history.':
    '删除"{{name}}"？\n\n其聊天仍保留在主机上，并可在 Paseo 历史中找到。',
  "Chats in Paseo: {{count}}.": "Paseo 中的会话：{{count}} 个。",
  "Chats in Paseo: {{count}}, {{running}} still running.":
    "Paseo 中的会话：{{count}} 个，其中 {{running}} 个仍在运行。",
  "Its folder stays on this computer: {{folder}} ({{files}} files, {{size}}), with its memory history and chat archive. You can move them to the trash next.":
    "它的文件夹仍保留在本机：{{folder}}（{{files}} 个文件，{{size}}），连同记忆修改记录和会话存档。下一步可以把它们移入回收站。",
  "Its memory history and chat archive stay on this computer. You can move them to the trash next.":
    "它的记忆修改记录和会话存档仍保留在本机。下一步可以把它们移入回收站。",
  "Clean up local data?": "同时清理本机数据？",
  "Move \"{{name}}\"'s folder, memory history and chat archive to the plugin's trash folder? Its old chats in Paseo will no longer find their working folder.":
    '把"{{name}}"的文件夹、记忆修改记录和会话存档移入插件回收站？Paseo 中它的旧会话将找不到原工作目录。',
  "Chats still running must be stopped first, or the cleanup is refused.":
    "仍在运行的会话需要先停止，否则清理会被拒绝。",
  "Move to trash": "移入回收站",
  Keep: "保留",
  "Moved to {{path}}": "已移入 {{path}}",
  "Nothing left to clean up": "没有需要清理的数据",
  "Couldn't clean up: {{error}}": "无法清理：{{error}}",
  "Couldn't check local data: {{error}}": "无法读取本机数据：{{error}}",
  "Couldn't duplicate: {{error}}": "无法复制：{{error}}",
  "Bot ID copied": "Bot ID 已复制",
  "Saved {{name}} as a preset. It's under New bot.":
    "已将 {{name}} 保存为预设，可在新建 Bot 下找到。",
  "Path copied": "路径已复制",
  "Chat path not available": "聊天路径不可用",
  "Chat ID copied": "聊天 ID 已复制",
  "Host is not connected": "主机未连接",
  "Transcript copied": "记录已复制",
  "Couldn't copy the transcript: {{error}}": "无法复制记录：{{error}}",
  "Failed to archive chat: {{error}}": "归档聊天失败：{{error}}",
  "Stop running chats?": "停止运行中的会话？",
  '"{{name}}" is paused: routines, requests from other bots and handoff notices wait until you resume it. {{count}} of its chats are still running. Stop them too?':
    "「{{name}}」已暂停：例程、其他 Bot 的请求和完成通知会等到恢复后再处理。它还有 {{count}} 个会话正在运行，要一并停止吗？",
  "Stop them": "一并停止",
  "Let them finish": "让它们跑完",
  "Stopped {{stopped}} chats; {{failed}} couldn't be stopped.":
    "已停止 {{stopped}} 个会话，{{failed}} 个未能停止。",
  "Stopped {{count}} chats.": "已停止 {{count}} 个会话。",
};
