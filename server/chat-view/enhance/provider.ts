import type { EnhanceMessage, EnhanceProvider } from "../../../shared/chat-view/enhance";
import { createChatClient } from "../../models/chat-client";

export interface ProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

/** Below the host's fixed 60s plugin RPC timeout so a slow model surfaces as our own error. */
const DEFAULT_TIMEOUT_MS = 30_000;

export function createProvider(config: ProviderConfig): EnhanceProvider {
  const client = createChatClient(config);
  return {
    async complete(messages: EnhanceMessage[]): Promise<string> {
      const completion = await client.complete(messages, {
        timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        temperature: 0.3,
        // The target length is soft guidance, not a hard ceiling, so leave enough room for a
        // complete rewrite (including headings and lists) instead of truncating a useful answer.
        maxTokens: 2048,
      });
      return completion.content;
    },
  };
}
