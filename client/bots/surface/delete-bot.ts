import type { Translate } from "../../../shared/bots/translate";

// 删除 Bot 确认框的文案：说明哪些东西会留下，以及之后能否清理本机数据。
// 纯函数，便于脱离 React 单测。

export interface BotDataSummary {
  folder: string;
  folderExists: boolean;
  files: number;
  bytes: number;
  partial: boolean;
  archivedChats: number;
  journal: boolean;
  chats: number | null;
  running: number | null;
}

export interface BotDataActions {
  /**
   * 读取 Bot 的本机数据影响说明：远程 Bot 没有本机数据，返回 null；
   * 本机读取失败时抛出错误，由调用方在删除后重新读取，不能当作「没有数据」。
   */
  summary(botId: string, hostId: string | null): Promise<BotDataSummary | null>;
  /** 把已删除 Bot 的本机数据移入回收站，返回回收站路径（没有可清理的数据时为 null）。 */
  cleanup(botId: string): Promise<{ trash: string | null }>;
}

/** 本机是否还有能清理的数据。 */
export function hasLocalData(data: BotDataSummary | null): data is BotDataSummary {
  return !!data && (data.folderExists || data.journal || data.archivedChats > 0);
}

/** 用户目录缩写成 ~，路径里不暴露用户名；同时覆盖 POSIX 与 Windows 用户目录。 */
export function shortPath(path: string): string {
  return path.replace(/^(?:\/(?:Users|home)\/|[A-Za-z]:[\\/]Users[\\/])[^\\/]+/i, "~");
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function deleteBotMessage(name: string, data: BotDataSummary | null, tr: Translate): string {
  const lines = [
    tr('Delete "{{name}}"?\n\nIts chats stay on the host and remain in Paseo\'s history.', {
      name,
    }),
  ];
  if (!data) return lines[0]!;
  if (data.chats !== null) {
    lines.push(
      data.running
        ? tr("Chats in Paseo: {{count}}, {{running}} still running.", {
            count: data.chats,
            running: data.running,
          })
        : tr("Chats in Paseo: {{count}}.", { count: data.chats }),
    );
  }
  if (hasLocalData(data)) {
    lines.push(
      data.folderExists
        ? tr(
            "Its folder stays on this computer: {{folder}} ({{files}} files, {{size}}), with its memory history and chat archive. You can move them to the trash next.",
            {
              folder: shortPath(data.folder),
              files: data.partial ? `${data.files}+` : data.files,
              size: size(data.bytes),
            },
          )
        : tr(
            "Its memory history and chat archive stay on this computer. You can move them to the trash next.",
          ),
    );
  }
  return lines.join("\n\n");
}

export function cleanupMessage(name: string, data: BotDataSummary, tr: Translate): string {
  const parts = [
    tr(
      "Move \"{{name}}\"'s folder, memory history and chat archive to the plugin's trash folder? Its old chats in Paseo will no longer find their working folder.",
      { name },
    ),
  ];
  if (data.running)
    parts.push(tr("Chats still running must be stopped first, or the cleanup is refused."));
  return parts.join("\n\n");
}

export interface CleanupPromptDeps {
  botData: BotDataActions;
  confirm(input: {
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel: string;
    destructive: boolean;
  }): Promise<boolean>;
  toast: {
    show(message: string, options?: { variant?: "success" | "error" }): void;
    error(message: string): void;
  };
  errorText(error: unknown): string;
  tr: Translate;
}

/**
 * Bot 已从设置里删除后，询问是否把本机数据移进回收站。
 * 菜单删除与「提案删除」共用；`known` 缺省（删除前读取失败）时在删除后重新读取影响说明，
 * 读取失败会提示错误而不是当作没有本机数据静默跳过；远程 Bot 或无本机数据时不询问。
 */
export async function offerCleanup(
  bot: { id: string; name: string; hostId: string | null },
  deps: CleanupPromptDeps,
  known?: BotDataSummary | null,
): Promise<void> {
  const { botData, confirm, toast, tr } = deps;
  let data: BotDataSummary | null;
  if (known === undefined) {
    try {
      data = await botData.summary(bot.id, bot.hostId);
    } catch (error) {
      // 删除前没能读到影响说明，删除后重读仍失败：明确提示，避免用户以为没有可清理的数据。
      toast.error(tr("Couldn't check local data: {{error}}", { error: deps.errorText(error) }));
      return;
    }
  } else {
    data = known;
  }
  if (!hasLocalData(data)) return;
  const clean = await confirm({
    title: tr("Clean up local data?"),
    message: cleanupMessage(bot.name, data, tr),
    confirmLabel: tr("Move to trash"),
    cancelLabel: tr("Keep"),
    destructive: true,
  });
  if (!clean) return;
  try {
    const { trash } = await botData.cleanup(bot.id);
    toast.show(
      trash ? tr("Moved to {{path}}", { path: shortPath(trash) }) : tr("Nothing left to clean up"),
      { variant: "success" },
    );
  } catch (error) {
    toast.error(tr("Couldn't clean up: {{error}}", { error: deps.errorText(error) }));
  }
}
