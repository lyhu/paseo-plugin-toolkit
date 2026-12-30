import { isDeepStrictEqual as equal } from "node:util";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { join } from "node:path";
import { botSettings, McpServerConfigSchema, type McpServerConfig } from "../../shared/bots/bot";
import { redactSecrets } from "../../shared/bots/activity";
import { paseoHome } from "../platform/storage/paths";
import { readFileNoFollow, writePrivateFile } from "../platform/storage/revisioned-json";

class UnavailableKey extends Error {}

const KEY_UNAVAILABLE = "此主机无法打开已保存的 MCP 配置，请检查主机密钥或重新配置。";

/** 容忍备份恢复时常见的首尾空白，只接受 64 位十六进制（32 字节）密钥。 */
function parseKey(text: string): Buffer {
  const hex = text.trim();
  if (!/^[0-9a-f]{64}$/i.test(hex))
    throw new UnavailableKey("主机密钥格式无效，应为 64 位十六进制字符，请从备份恢复。");
  return Buffer.from(hex, "hex");
}

// 设置由宿主保存和广播。使用主机私钥封装敏感配置，旧修订与并发保存互不覆盖。
// 任何读取、创建或解码失败都统一报告为 UnavailableKey，由调用方决定保留原值还是拒绝连接。
function hostKey(create: boolean): Buffer {
  const path = join(paseoHome(), "toolkit", "mcp", "host.key");
  const read = () => parseKey(readFileNoFollow(path, 1024));
  try {
    return read();
  } catch (error) {
    if (error instanceof UnavailableKey) throw error;
    if (!create || (error as NodeJS.ErrnoException).code !== "ENOENT")
      throw new UnavailableKey(KEY_UNAVAILABLE, { cause: error });
    try {
      const key = randomBytes(32);
      return writePrivateFile(path, key.toString("hex"), { exclusive: true }) ? key : read();
    } catch (failure) {
      if (failure instanceof UnavailableKey) throw failure;
      throw new UnavailableKey(KEY_UNAVAILABLE, { cause: failure });
    }
  }
}

const MASK = "<stored>";
const SECRET_NAME =
  /token|secret|passw(or)?d|pwd|api[_-]?key|apikey|access[_-]?key|private[_-]?key|auth|credential|bearer|cookie|session/i;

/**
 * 只遮盖疑似凭据的参数，其余参数保持可见。判断偏保守：秘密名称的选项值、带秘密名称的赋值、
 * 常见令牌格式、带凭据或查询串的 URL，以及较长的随机串都会被遮盖。
 */
function sensitiveArg(arg: string, previous?: string): boolean {
  if (!arg) return false;
  if (previous && /^-{1,2}[\w.-]+$/.test(previous) && SECRET_NAME.test(previous)) return true;
  if (/[=:]/.test(arg) && SECRET_NAME.test(arg)) return true;
  if (redactSecrets(arg) !== arg) return true;
  if (/^[a-z][\w+.-]*:\/\//i.test(arg)) return publicUrl(arg) !== arg;
  for (const run of arg.match(/[A-Za-z0-9_+=-]{24,}/g) ?? [])
    if (/\d/.test(run) && /[A-Za-z]/.test(run)) return true;
  return false;
}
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
    return {
      ...config,
      args: config.args.map((arg, i) => (sensitiveArg(arg, config.args[i - 1]) ? MASK : arg)),
      env: mask(config.env),
    };
  return { ...config, url: publicUrl(config.url), headers: mask(config.headers) };
}

function unseal(ref: string, readKey: () => Buffer = () => hostKey(false)) {
  try {
    const data = Buffer.from(ref, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", readKey(), data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(12, 28));
    const json = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
    return McpServerConfigSchema.parse(JSON.parse(json.toString("utf8")));
  } catch (error) {
    throw new UnavailableKey(error instanceof UnavailableKey ? error.message : KEY_UNAVAILABLE, {
      cause: error,
    });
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
  const secret = key(true);
  if (secret.length !== 32) throw new UnavailableKey(KEY_UNAVAILABLE);
  const cipher = createCipheriv("aes-256-gcm", secret, nonce);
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
        if (!(error instanceof UnavailableKey)) throw error;
        if (hostRef && equal(publicMcpConfig(config), config)) {
          // 备份缺少密钥时仍允许打开设置并删除失效项。连接时必须重新验证。
          continue;
        }
        if (hostRef) throw error;
        // 密钥暂时不可用时不让整份设置读取失败：保留原值（与旧版一致），下次读取再尝试加密。
        console.warn("toolkit-bots: MCP 配置暂未加密", server.name, error.message);
        server.checkError = `${error.message}修复密钥后重新保存以加密保存此配置。`;
        continue;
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
