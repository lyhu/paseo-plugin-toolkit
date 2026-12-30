import { createPaseoCli, isAbortError } from "../platform/paseo/cli";
import { TITLE_MESSAGES, TitleFailureError } from "./errors";

const cli = createPaseoCli();

export function clearListenCache() {
  cli.clearListenCache();
}

export async function localAgentCommand(args: string[], signal: AbortSignal) {
  try {
    return await cli.localAgentCommand(args, signal);
  } catch (error) {
    if (isAbortError(error, signal)) {
      throw new TitleFailureError("canceled", TITLE_MESSAGES.canceled, { cause: error });
    }
    throw new TitleFailureError("paseo.commandFailed", TITLE_MESSAGES.commandFailed, {
      cause: error,
    });
  }
}

export async function renameSession(agentId: string, title: string, signal: AbortSignal) {
  try {
    await cli.localAgentCommand(["update", agentId, "--name", title], signal);
  } catch (error) {
    if (isAbortError(error, signal)) {
      throw new TitleFailureError("canceled", TITLE_MESSAGES.canceled, { cause: error });
    }
    throw new TitleFailureError("paseo.writeFailed", TITLE_MESSAGES.writeFailed, { cause: error });
  }
}
