import { isDeepStrictEqual as equal } from "node:util";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { join } from "node:path";
import { botSettings, McpServerConfigSchema, type McpServerConfig } from "../../shared/bots/bot";
import { paseoHome } from "../models/storage";
import { readFileNoFollow, writePrivateFile } from "../storage/revisioned-json";

// 设置由宿主保存和广播。使用主机私钥封装敏感配置，旧修订与并发保存互不覆盖。
function hostKey(create: boolean): Buffer {
  const path = join(paseoHome(), "toolkit", "mcp", "host.key");
  try {
    return Buffer.from(readFileNoFollow(path, 64), "hex");
  } catch (error) {
    if (!create || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const key = randomBytes(32);
    return writePrivateFile(path, key.toString("hex"), { exclusive: true })
      ? key
      : Buffer.from(readFileNoFollow(path, 64), "hex");
  }
}

const MASK = "<stored>";
function publicUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return "https://invalid.invalid/<stored>";
    if (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (raw === url.origin || raw === url.href) &&
      ["/", "/mcp", "/sse"].includes(url.pathname)
    )
      return raw;
    return url.origin + "/<stored>";
  } catch {
    return "https://invalid.invalid/<stored>";
  }
}

export function publicMcpConfig({ hostRef: _, ...config }: McpServerConfig): McpServerConfig {
  const mask = (values: Record<string, string>) =>
    Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v ? MASK : ""]));
  if (config.type === "stdio")
    return { ...config, args: config.args.map(() => MASK), env: mask(config.env) };
  return { ...config, url: publicUrl(config.url), headers: mask(config.headers) };
}

class UnavailableKey extends Error {}

function unseal(ref: string, readKey: () => Buffer = () => hostKey(false)) {
  try {
    const data = Buffer.from(ref, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", readKey(), data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(12, 28));
    const json = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
    return McpServerConfigSchema.parse(JSON.parse(json.toString("utf8")));
  } catch {
    throw new UnavailableKey("此主机无法打开已保存的 MCP 配置，请检查主机密钥或重新配置。");
  }
}

function merge(config: McpServerConfig, old?: McpServerConfig): McpServerConfig {
  const invalid = () => {
    throw new Error("MCP 连接目标已变化，请重新填写受保护的字段。");
  };
  const restore = (value: string, previous?: string) =>
    value === MASK ? (previous ?? invalid()) : value;
  const pairs = (values: Record<string, string>, previous?: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(values).map(([k, v]) => [
        k,
        restore(v, previous && Object.hasOwn(previous, k) ? previous[k] : undefined),
      ]),
    );
  if (config.type === "stdio") {
    const prior = old?.type === "stdio" && config.command === old.command ? old : undefined;
    const args = config.args.map((arg, i) => restore(arg, prior?.args[i]));
    const unchanged = prior && equal(args, prior.args);
    if (!unchanged && config.args.includes(MASK)) invalid();
    return { ...config, args, env: pairs(config.env, unchanged ? prior.env : undefined) };
  }
  const prior =
    old && old.type === config.type && config.url === publicUrl(old.url) ? old : undefined;
  if (!prior && config.url.endsWith("/<stored>")) invalid();
  return {
    ...config,
    url: prior?.url ?? config.url,
    headers: pairs(config.headers, prior?.headers),
  };
}

export function resolveMcpConfig({ hostRef, ...config }: McpServerConfig): McpServerConfig {
  if (!hostRef) return config;
  const original = unseal(hostRef);
  if (!equal(publicMcpConfig(original), config)) throw new Error("请先保存 MCP 连接修改。");
  return original;
}

export function protectMcpConfig(
  { hostRef, ...config }: McpServerConfig,
  key = hostKey,
): McpServerConfig {
  const old = hostRef ? unseal(hostRef, () => key(false)) : undefined;
  const raw = merge(config, old);
  const visible = publicMcpConfig(raw);
  if (equal(raw, visible)) return visible;
  if (old && equal(raw, old)) return { ...visible, hostRef };
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(true), nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(raw)), cipher.final()]);
  return {
    ...visible,
    hostRef: Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64url"),
  };
}

// 在宿主读写设置的同一处处理迁移、普通保存和订阅快照。
export const hostBotSettings = {
  ...botSettings,
  schema: botSettings.schema.overwrite((values) => {
    let key: Buffer | undefined;
    const readKey = (create: boolean) => (key ??= hostKey(create));
    for (const server of values.library?.mcpServers ?? []) {
      const { hostRef, ...config } = server.config;
      try {
        server.config = protectMcpConfig(server.config, readKey);
      } catch (error) {
        // 备份缺少密钥时仍允许打开设置并删除失效项。连接时必须重新验证。
        if (!(error instanceof UnavailableKey && hostRef && equal(publicMcpConfig(config), config)))
          throw error;
      }
      if (!hostRef && server.config.hostRef) {
        // 旧探测结果可能含有明文片段，迁移后重新检查。
        server.checkError = null;
        server.checkedAt = null;
        server.tools = null;
      }
    }
    return values;
  }),
};
