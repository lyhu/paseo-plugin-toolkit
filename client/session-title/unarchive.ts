import { getPaseoClient } from "@getpaseo/plugin/client";
import type { PaseoAgentHandle } from "../platform/paseo/types";
import { tr } from "../platform/i18n";

type UnarchivableHandle = PaseoAgentHandle & {
  unarchive?: () => Promise<void>;
};

/**
 * 取消归档会话。较新的 Paseo 在会话句柄上提供 `unarchive()`；旧版本没有，
 * 改用公开的 `reload()`（宿主重新载入会话前会先取消归档）。
 * 完成后重新读取快照确认已取消归档，否则抛错。
 */
export async function unarchiveSession(hostId: string, agentId: string): Promise<void> {
  const handle = getPaseoClient(hostId).agents.ref(agentId) as UnarchivableHandle;
  if (typeof handle.unarchive === "function") await handle.unarchive();
  else await handle.reload();
  const result = await handle.refresh();
  if (result?.agent?.archivedAt) throw new Error(tr("无法取消归档，请稍后重试。"));
}
