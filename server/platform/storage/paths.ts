import { join } from "node:path";
import { homedir } from "node:os";

/** Paseo 数据根目录：优先 `PASEO_HOME`，否则为 `~/.paseo`。插件的全部持久化文件都位于其下。 */
export function paseoHome() {
  return process.env.PASEO_HOME || join(homedir(), ".paseo");
}
