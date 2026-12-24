import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

/**
 * 精简自包含的 MCP OAuth 2.1 / PKCE (S256) 客户端实现：
 * 覆盖 RFC 9728（受保护资源元数据）、RFC 8414 / OIDC Discovery 1.0、
 * RFC 7591（动态客户端注册）、RFC 8707（资源指示器）与令牌换取/刷新，
 * 避免在运行时引入庞大的 `@modelcontextprotocol/sdk` 及其 90+ 传递依赖。
 */

const MCP_PROTOCOL_VERSION = "2025-11-25";
const AUTHORIZATION_CODE_RESPONSE_TYPE = "code";
const AUTHORIZATION_CODE_CHALLENGE_METHOD = "S256";
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

export type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>;

// ------------------------------------------------------------------ Schemas

const SafeUrlSchema = z
  .url()
  .superRefine((val, ctx) => {
    if (!URL.canParse(val)) {
      ctx.addIssue({
        code: "custom",
        message: "URL must be parseable",
        fatal: true,
      });
      return z.NEVER;
    }
  })
  .refine(
    (url) => {
      const protocol = new URL(url).protocol;
      return protocol !== "javascript:" && protocol !== "data:" && protocol !== "vbscript:";
    },
    { message: "URL cannot use javascript:, data:, or vbscript: scheme" },
  );

const OptionalSafeUrlSchema = SafeUrlSchema.optional().or(z.literal("").transform(() => undefined));

export const OAuthProtectedResourceMetadataSchema = z.looseObject({
  resource: z.string().url(),
  authorization_servers: z.array(SafeUrlSchema).optional(),
  jwks_uri: z.string().url().optional(),
  scopes_supported: z.array(z.string()).optional(),
  bearer_methods_supported: z.array(z.string()).optional(),
  resource_signing_alg_values_supported: z.array(z.string()).optional(),
  resource_name: z.string().optional(),
  resource_documentation: z.string().optional(),
  resource_policy_uri: z.string().url().optional(),
  resource_tos_uri: z.string().url().optional(),
  tls_client_certificate_bound_access_tokens: z.boolean().optional(),
  authorization_details_types_supported: z.array(z.string()).optional(),
  dpop_signing_alg_values_supported: z.array(z.string()).optional(),
  dpop_bound_access_tokens_required: z.boolean().optional(),
});

export const OAuthMetadataSchema = z.looseObject({
  issuer: z.string(),
  authorization_endpoint: SafeUrlSchema,
  token_endpoint: SafeUrlSchema,
  registration_endpoint: SafeUrlSchema.optional(),
  scopes_supported: z.array(z.string()).optional(),
  response_types_supported: z.array(z.string()),
  response_modes_supported: z.array(z.string()).optional(),
  grant_types_supported: z.array(z.string()).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  token_endpoint_auth_signing_alg_values_supported: z.array(z.string()).optional(),
  service_documentation: SafeUrlSchema.optional(),
  revocation_endpoint: SafeUrlSchema.optional(),
  revocation_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  revocation_endpoint_auth_signing_alg_values_supported: z.array(z.string()).optional(),
  introspection_endpoint: z.string().optional(),
  introspection_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  introspection_endpoint_auth_signing_alg_values_supported: z.array(z.string()).optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
  client_id_metadata_document_supported: z.boolean().optional(),
});

const OpenIdProviderMetadataSchema = z.looseObject({
  issuer: z.string(),
  authorization_endpoint: SafeUrlSchema,
  token_endpoint: SafeUrlSchema,
  userinfo_endpoint: SafeUrlSchema.optional(),
  jwks_uri: SafeUrlSchema,
  registration_endpoint: SafeUrlSchema.optional(),
  scopes_supported: z.array(z.string()).optional(),
  response_types_supported: z.array(z.string()),
  response_modes_supported: z.array(z.string()).optional(),
  grant_types_supported: z.array(z.string()).optional(),
  acr_values_supported: z.array(z.string()).optional(),
  subject_types_supported: z.array(z.string()),
  id_token_signing_alg_values_supported: z.array(z.string()),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  token_endpoint_auth_signing_alg_values_supported: z.array(z.string()).optional(),
  service_documentation: z.string().optional(),
  op_policy_uri: SafeUrlSchema.optional(),
  op_tos_uri: SafeUrlSchema.optional(),
  client_id_metadata_document_supported: z.boolean().optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
});

export const OAuthTokensSchema = z
  .object({
    access_token: z.string(),
    id_token: z.string().optional(),
    token_type: z.string(),
    expires_in: z.coerce.number().optional(),
    scope: z.string().optional(),
    refresh_token: z.string().optional(),
    issuer: z.string().optional().catch(undefined),
  })
  .strip();

const OAuthErrorResponseSchema = z.object({
  error: z.string(),
  error_description: z.string().optional(),
  error_uri: z.string().optional(),
});

const OAuthClientMetadataSchema = z
  .object({
    redirect_uris: z.array(SafeUrlSchema),
    token_endpoint_auth_method: z.string().optional(),
    grant_types: z.array(z.string()).optional(),
    response_types: z.array(z.string()).optional(),
    client_name: z.string().optional(),
    client_uri: SafeUrlSchema.optional(),
    logo_uri: OptionalSafeUrlSchema,
    scope: z.string().optional(),
    contacts: z.array(z.string()).optional(),
    tos_uri: OptionalSafeUrlSchema,
    policy_uri: z.string().optional(),
    jwks_uri: SafeUrlSchema.optional(),
    jwks: z.any().optional(),
    software_id: z.string().optional(),
    software_version: z.string().optional(),
    software_statement: z.string().optional(),
  })
  .strip();

export const OAuthClientInformationSchema = z
  .object({
    client_id: z.string(),
    client_secret: z.string().optional(),
    client_id_issued_at: z.number().optional(),
    client_secret_expires_at: z.number().optional(),
    issuer: z.string().optional().catch(undefined),
  })
  .strip();

const OAuthClientInformationFullSchema = OAuthClientMetadataSchema.merge(
  OAuthClientInformationSchema,
);
const TokenResponseSchema = OAuthTokensSchema.omit({ issuer: true });
const RegistrationResponseSchema = OAuthClientInformationFullSchema.omit({ issuer: true });

export type OAuthProtectedResourceMetadata = z.infer<typeof OAuthProtectedResourceMetadataSchema>;
export type OAuthMetadata = z.infer<typeof OAuthMetadataSchema>;
export type OAuthTokens = z.infer<typeof OAuthTokensSchema>;
export type OAuthClientMetadata = z.infer<typeof OAuthClientMetadataSchema>;
export type OAuthClientInformation = z.infer<typeof OAuthClientInformationSchema>;
export type OAuthClientInformationFull = z.infer<typeof OAuthClientInformationFullSchema>;
export type OAuthClientInformationMixed = OAuthClientInformation | OAuthClientInformationFull;

export interface OAuthDiscoveryState {
  authorizationServerUrl: string;
  resourceMetadataUrl?: string;
  resourceMetadata?: OAuthProtectedResourceMetadata;
  authorizationServerMetadata?: OAuthMetadata;
}

export interface OAuthClientProvider {
  readonly redirectUrl: string | URL | undefined;
  readonly clientMetadata: OAuthClientMetadata;
  readonly clientMetadataUrl?: string;
  state?(): string | Promise<string>;
  clientInformation():
    | OAuthClientInformationMixed
    | undefined
    | Promise<OAuthClientInformationMixed | undefined>;
  saveClientInformation?(clientInformation: OAuthClientInformationMixed): void | Promise<void>;
  tokens(): OAuthTokens | undefined | Promise<OAuthTokens | undefined>;
  saveTokens(tokens: OAuthTokens): void | Promise<void>;
  redirectToAuthorization(authorizationUrl: URL): void | Promise<void>;
  saveCodeVerifier(codeVerifier: string): void | Promise<void>;
  codeVerifier(): string | Promise<string>;
  discoveryState?(): OAuthDiscoveryState | undefined | Promise<OAuthDiscoveryState | undefined>;
  saveDiscoveryState?(state: OAuthDiscoveryState): void | Promise<void>;
  validateResourceURL?(serverUrl: string | URL, resource?: string): Promise<URL | undefined>;
  prepareTokenRequest?(
    scope?: string,
  ): URLSearchParams | undefined | Promise<URLSearchParams | undefined>;
  addClientAuthentication?: (
    headers: Headers,
    params: URLSearchParams,
    url: string | URL,
    metadata?: OAuthMetadata,
  ) => void | Promise<void>;
  invalidateCredentials?(
    scope: "all" | "client" | "tokens" | "verifier" | "discovery",
  ): void | Promise<void>;
}

// ------------------------------------------------------------------ Errors

class OAuthError extends Error {
  constructor(
    message: string,
    readonly errorUri?: string,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

class InvalidRequestError extends OAuthError {}
class InvalidClientError extends OAuthError {}
class InvalidGrantError extends OAuthError {}
class UnauthorizedClientError extends OAuthError {}
class UnsupportedGrantTypeError extends OAuthError {}
class InvalidScopeError extends OAuthError {}
class AccessDeniedError extends OAuthError {}
class ServerError extends OAuthError {}
class TemporarilyUnavailableError extends OAuthError {}
class UnsupportedResponseTypeError extends OAuthError {}
class UnsupportedTokenTypeError extends OAuthError {}
class InvalidTokenError extends OAuthError {}
class MethodNotAllowedError extends OAuthError {}
class TooManyRequestsError extends OAuthError {}
class InvalidClientMetadataError extends OAuthError {}
class InsufficientScopeError extends OAuthError {}
class InvalidTargetError extends OAuthError {}

const OAUTH_ERRORS: Record<string, new (message: string, errorUri?: string) => OAuthError> = {
  invalid_request: InvalidRequestError,
  invalid_client: InvalidClientError,
  invalid_grant: InvalidGrantError,
  unauthorized_client: UnauthorizedClientError,
  unsupported_grant_type: UnsupportedGrantTypeError,
  invalid_scope: InvalidScopeError,
  access_denied: AccessDeniedError,
  server_error: ServerError,
  temporarily_unavailable: TemporarilyUnavailableError,
  unsupported_response_type: UnsupportedResponseTypeError,
  unsupported_token_type: UnsupportedTokenTypeError,
  invalid_token: InvalidTokenError,
  method_not_allowed: MethodNotAllowedError,
  too_many_requests: TooManyRequestsError,
  invalid_client_metadata: InvalidClientMetadataError,
  insufficient_scope: InsufficientScopeError,
  invalid_target: InvalidTargetError,
};

// ------------------------------------------------------------------ Helpers

function isWithinOrigin(from: URL, to: URL): boolean {
  if (from.protocol === to.protocol && from.hostname === to.hostname && from.port === to.port)
    return true;
  return (
    from.hostname === to.hostname &&
    from.protocol === "http:" &&
    from.port === "" &&
    to.protocol === "https:" &&
    to.port === ""
  );
}

function redirectTarget(response: Response, requestUrl: string | URL): URL | undefined {
  const location = REDIRECT_STATUSES.includes(response.status)
    ? response.headers.get("location")
    : null;
  try {
    return location ? new URL(location, requestUrl) : undefined;
  } catch {
    return undefined;
  }
}

function followWithinOrigin(
  baseFetch: FetchLike,
  url: string | URL,
  init: RequestInit | undefined,
  response: Response,
  followed = 0,
): Promise<Response> | undefined {
  const target = redirectTarget(response, url);
  const keepsMethod =
    response.status === 307 ||
    response.status === 308 ||
    (init?.method ?? "GET").toUpperCase() === "GET";
  if (!target || followed === MAX_REDIRECTS || !keepsMethod) return undefined;
  const from = new URL(url);
  const addsUserinfo =
    (target.username || target.password) &&
    (target.username !== from.username || target.password !== from.password);
  if (addsUserinfo || !isWithinOrigin(from, target)) return undefined;
  return Promise.resolve(response.body?.cancel())
    .then(() => baseFetch(target, { ...init, redirect: "manual" }))
    .then((next) => followWithinOrigin(baseFetch, target, init, next, followed + 1) ?? next);
}

function fetchWithinOrigin(baseFetch: FetchLike = fetch): FetchLike {
  return (url, init) => {
    if (init?.redirect === "error" || init?.redirect === "manual") return baseFetch(url, init);
    return Promise.resolve(baseFetch(url, { ...init, redirect: "manual" })).then(
      (response) => followWithinOrigin(baseFetch, url, init, response) ?? response,
    );
  };
}

function unfollowedRedirect(response: Response, requestUrl: string | URL): string | undefined {
  if (response.type === "opaqueredirect")
    return "Redirect not followed: this runtime does not expose the redirect target";
  const from = response.url || requestUrl;
  const target = redirectTarget(response, from);
  if (!target) return undefined;
  return `Redirect not followed: ${target.origin}${target.pathname}`;
}

function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

function resourceUrlFromServerUrl(url: string | URL): URL {
  const resourceURL = typeof url === "string" ? new URL(url) : new URL(url.href);
  resourceURL.hash = "";
  return resourceURL;
}

function checkResourceAllowed(input: {
  requestedResource: string | URL;
  configuredResource: string | URL;
}): boolean {
  const requested =
    typeof input.requestedResource === "string"
      ? new URL(input.requestedResource)
      : new URL(input.requestedResource.href);
  const configured =
    typeof input.configuredResource === "string"
      ? new URL(input.configuredResource)
      : new URL(input.configuredResource.href);
  if (requested.origin !== configured.origin) return false;
  if (requested.pathname.length < configured.pathname.length) return false;
  const requestedPath = requested.pathname.endsWith("/")
    ? requested.pathname
    : `${requested.pathname}/`;
  const configuredPath = configured.pathname.endsWith("/")
    ? configured.pathname
    : `${configured.pathname}/`;
  return requestedPath.startsWith(configuredPath);
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.pathname !== "/";
  } catch {
    return false;
  }
}

function issuersMatch(a: string, b: string): boolean {
  let x = a;
  let y = b;
  try {
    x = new URL(a).href;
    y = new URL(b).href;
  } catch {
    // 非 URL 时按原字符串比较。
  }
  return (
    x === y ||
    (x.endsWith("/") && x.slice(0, -1) === y) ||
    (y.endsWith("/") && y.slice(0, -1) === x)
  );
}

function discardIfIssuerMismatch<T extends { issuer?: string }>(
  stored: T | undefined,
  issuer: string,
): T | undefined {
  if (!stored) return undefined;
  if (typeof stored.issuer !== "string")
    return stored.issuer == null ? stored : { ...stored, issuer: undefined };
  return issuersMatch(stored.issuer, issuer) ? stored : undefined;
}

function selectClientAuthMethod(
  clientInformation: OAuthClientInformationMixed,
  supportedMethods: readonly string[],
): "client_secret_basic" | "client_secret_post" | "none" {
  const hasClientSecret = clientInformation.client_secret !== undefined;
  if (
    "token_endpoint_auth_method" in clientInformation &&
    clientInformation.token_endpoint_auth_method &&
    (clientInformation.token_endpoint_auth_method === "client_secret_basic" ||
      clientInformation.token_endpoint_auth_method === "client_secret_post" ||
      clientInformation.token_endpoint_auth_method === "none") &&
    (supportedMethods.length === 0 ||
      supportedMethods.includes(clientInformation.token_endpoint_auth_method))
  ) {
    return clientInformation.token_endpoint_auth_method;
  }
  if (supportedMethods.length === 0) return hasClientSecret ? "client_secret_basic" : "none";
  if (hasClientSecret && supportedMethods.includes("client_secret_basic"))
    return "client_secret_basic";
  if (hasClientSecret && supportedMethods.includes("client_secret_post"))
    return "client_secret_post";
  if (supportedMethods.includes("none")) return "none";
  return hasClientSecret ? "client_secret_post" : "none";
}

function applyClientAuthentication(
  method: "client_secret_basic" | "client_secret_post" | "none",
  clientInformation: OAuthClientInformationMixed,
  headers: Headers,
  params: URLSearchParams,
): void {
  const { client_id, client_secret } = clientInformation;
  if (method === "client_secret_basic") {
    if (!client_secret)
      throw new Error("client_secret_basic authentication requires a client_secret");
    headers.set(
      "Authorization",
      `Basic ${Buffer.from(`${client_id}:${client_secret}`).toString("base64")}`,
    );
    return;
  }
  params.set("client_id", client_id);
  if (method === "client_secret_post" && client_secret) params.set("client_secret", client_secret);
}

async function parseErrorResponse(response: Response): Promise<OAuthError> {
  const statusCode = response.status;
  const body = await response.text();
  try {
    const result = OAuthErrorResponseSchema.parse(JSON.parse(body));
    const ErrorClass = OAUTH_ERRORS[result.error] ?? ServerError;
    return new ErrorClass(result.error_description || "", result.error_uri);
  } catch (error) {
    const redirect = unfollowedRedirect(response, response.url);
    const errorMessage = `${statusCode ? `HTTP ${statusCode}: ` : ""}${redirect ?? `Invalid OAuth error response: ${String(error)}. Raw body: ${body}`}`;
    return new ServerError(errorMessage);
  }
}

// ------------------------------------------------------------------ WWW-Authenticate

function extractFieldFromWwwAuth(response: Response, fieldName: string): string | null {
  const header = response.headers.get("WWW-Authenticate");
  if (!header) return null;
  const match = new RegExp(`${fieldName}=(?:"([^"]+)"|([^\\s,]+))`).exec(header);
  return match ? match[1] || match[2] || null : null;
}

export function extractWWWAuthenticateParams(res: Response): {
  resourceMetadataUrl?: URL;
  scope?: string;
  error?: string;
} {
  const header = res.headers.get("WWW-Authenticate");
  if (!header) return {};
  const [type, scheme] = header.split(" ");
  if (type?.toLowerCase() !== "bearer" || !scheme) return {};
  const resourceMetadataMatch = extractFieldFromWwwAuth(res, "resource_metadata") || undefined;
  let resourceMetadataUrl: URL | undefined;
  if (resourceMetadataMatch) {
    try {
      resourceMetadataUrl = new URL(resourceMetadataMatch);
    } catch {
      // 忽略非法 URL
    }
  }
  const scope = extractFieldFromWwwAuth(res, "scope") || undefined;
  const error = extractFieldFromWwwAuth(res, "error") || undefined;
  return { resourceMetadataUrl, scope, error };
}

// ------------------------------------------------------------------ Discovery

async function fetchWithCorsRetry(
  url: URL,
  headers: Record<string, string> | undefined,
  fetchFn: FetchLike = fetch,
): Promise<Response | undefined> {
  try {
    return await fetchWithinOrigin(fetchFn)(url, { headers });
  } catch (error) {
    if (error instanceof TypeError) {
      if (headers) return fetchWithCorsRetry(url, undefined, fetchFn);
      return undefined;
    }
    throw error;
  }
}

function buildWellKnownPath(wellKnownPrefix: string, pathname = ""): string {
  const trimmed = pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  return `/.well-known/${wellKnownPrefix}${trimmed}`;
}

async function discoverOAuthProtectedResourceMetadata(
  serverUrl: string | URL,
  opts?: { resourceMetadataUrl?: URL },
  fetchFn: FetchLike = fetch,
): Promise<OAuthProtectedResourceMetadata> {
  const issuer = new URL(serverUrl);
  const headers = { "MCP-Protocol-Version": MCP_PROTOCOL_VERSION };
  let url: URL;
  if (opts?.resourceMetadataUrl) {
    url = new URL(opts.resourceMetadataUrl);
  } else {
    url = new URL(buildWellKnownPath("oauth-protected-resource", issuer.pathname), issuer);
    url.search = issuer.search;
  }
  let response = await fetchWithCorsRetry(url, headers, fetchFn);
  if (
    !opts?.resourceMetadataUrl &&
    (!response || (!response.ok && response.status < 500 && issuer.pathname !== "/"))
  ) {
    const rootUrl = new URL("/.well-known/oauth-protected-resource", issuer);
    response = await fetchWithCorsRetry(rootUrl, headers, fetchFn);
  }
  if (!response || response.status === 404) {
    await response?.body?.cancel();
    throw new Error("Resource server does not implement OAuth 2.0 Protected Resource Metadata.");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      `HTTP ${response.status} trying to load well-known OAuth protected resource metadata.`,
    );
  }
  return OAuthProtectedResourceMetadataSchema.parse(await response.json());
}

function buildDiscoveryUrls(
  authorizationServerUrl: string | URL,
): Array<{ url: URL; type: "oauth" | "oidc" }> {
  const url =
    typeof authorizationServerUrl === "string"
      ? new URL(authorizationServerUrl)
      : authorizationServerUrl;
  if (url.pathname === "/") {
    return [
      { url: new URL("/.well-known/oauth-authorization-server", url.origin), type: "oauth" },
      { url: new URL("/.well-known/openid-configuration", url.origin), type: "oidc" },
    ];
  }
  const pathname = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  return [
    {
      url: new URL(`/.well-known/oauth-authorization-server${pathname}`, url.origin),
      type: "oauth",
    },
    { url: new URL(`/.well-known/openid-configuration${pathname}`, url.origin), type: "oidc" },
    { url: new URL(`${pathname}/.well-known/openid-configuration`, url.origin), type: "oidc" },
  ];
}

async function discoverAuthorizationServerMetadata(
  authorizationServerUrl: string | URL,
  fetchFn: FetchLike = fetch,
): Promise<OAuthMetadata | undefined> {
  const headers = {
    "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
    Accept: "application/json",
  };
  for (const { url: endpointUrl, type } of buildDiscoveryUrls(authorizationServerUrl)) {
    const response = await fetchWithCorsRetry(endpointUrl, headers, fetchFn);
    if (!response) continue;
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status < 500) continue;
      throw new Error(
        `HTTP ${response.status} trying to load ${type === "oauth" ? "OAuth" : "OpenID provider"} metadata from ${endpointUrl}`,
      );
    }
    const json: unknown = await response.json();
    return type === "oauth"
      ? OAuthMetadataSchema.parse(json)
      : (OpenIdProviderMetadataSchema.parse(json) as OAuthMetadata);
  }
  return undefined;
}

async function selectResourceURL(
  serverUrl: string | URL,
  provider: OAuthClientProvider,
  resourceMetadata?: OAuthProtectedResourceMetadata,
): Promise<URL | undefined> {
  const defaultResource = resourceUrlFromServerUrl(serverUrl);
  if (provider.validateResourceURL) {
    return provider.validateResourceURL(defaultResource, resourceMetadata?.resource);
  }
  if (!resourceMetadata) return undefined;
  if (
    !checkResourceAllowed({
      requestedResource: defaultResource,
      configuredResource: resourceMetadata.resource,
    })
  ) {
    throw new Error(
      `Protected resource ${resourceMetadata.resource} does not match expected ${defaultResource} (or origin)`,
    );
  }
  return new URL(resourceMetadata.resource);
}

// ------------------------------------------------------------------ Token & Registration

async function executeTokenRequest(
  authorizationServerUrl: string | URL,
  options: {
    metadata?: OAuthMetadata;
    tokenRequestParams: URLSearchParams;
    clientInformation?: OAuthClientInformationMixed;
    addClientAuthentication?: OAuthClientProvider["addClientAuthentication"];
    resource?: string | URL;
    fetchFn?: FetchLike;
  },
): Promise<OAuthTokens> {
  const { metadata, tokenRequestParams, clientInformation, addClientAuthentication, resource } =
    options;
  const tokenUrl = metadata?.token_endpoint
    ? new URL(metadata.token_endpoint)
    : new URL("/token", authorizationServerUrl);
  const headers = new Headers({
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  });
  if (resource) {
    tokenRequestParams.set("resource", typeof resource === "string" ? resource : resource.href);
  }
  if (addClientAuthentication) {
    await addClientAuthentication(headers, tokenRequestParams, tokenUrl, metadata);
  } else if (clientInformation) {
    const authMethod = selectClientAuthMethod(
      clientInformation,
      metadata?.token_endpoint_auth_methods_supported ?? [],
    );
    applyClientAuthentication(authMethod, clientInformation, headers, tokenRequestParams);
  }
  const response = await fetchWithinOrigin(options.fetchFn ?? fetch)(tokenUrl, {
    method: "POST",
    headers,
    body: tokenRequestParams,
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return TokenResponseSchema.parse(await response.json());
}

async function registerClient(
  authorizationServerUrl: string | URL,
  options: {
    metadata?: OAuthMetadata;
    clientMetadata: OAuthClientMetadata;
    scope?: string;
    fetchFn?: FetchLike;
  },
): Promise<OAuthClientInformationFull> {
  const { metadata, clientMetadata, scope, fetchFn } = options;
  let registrationUrl: URL;
  if (metadata) {
    if (!metadata.registration_endpoint) {
      throw new Error("Incompatible auth server: does not support dynamic client registration");
    }
    registrationUrl = new URL(metadata.registration_endpoint);
  } else {
    registrationUrl = new URL("/register", authorizationServerUrl);
  }
  const response = await fetchWithinOrigin(fetchFn ?? fetch)(registrationUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...clientMetadata,
      ...(scope !== undefined ? { scope } : {}),
    }),
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return RegistrationResponseSchema.parse(await response.json());
}

// ------------------------------------------------------------------ Orchestrator

export type AuthResult = "AUTHORIZED" | "REDIRECT";

export async function auth(
  provider: OAuthClientProvider,
  options: {
    serverUrl: string | URL;
    authorizationCode?: string;
    scope?: string;
    resourceMetadataUrl?: URL;
    fetchFn?: FetchLike;
  },
): Promise<AuthResult> {
  try {
    return await authInternal(provider, options);
  } catch (error) {
    if (error instanceof InvalidClientError || error instanceof UnauthorizedClientError) {
      await provider.invalidateCredentials?.("all");
      return authInternal(provider, options);
    }
    if (error instanceof InvalidGrantError) {
      await provider.invalidateCredentials?.("tokens");
      return authInternal(provider, options);
    }
    throw error;
  }
}

async function authInternal(
  provider: OAuthClientProvider,
  options: {
    serverUrl: string | URL;
    authorizationCode?: string;
    scope?: string;
    resourceMetadataUrl?: URL;
    fetchFn?: FetchLike;
  },
): Promise<AuthResult> {
  const { serverUrl, authorizationCode, scope, resourceMetadataUrl, fetchFn } = options;
  const cachedState = await provider.discoveryState?.();
  let resourceMetadata: OAuthProtectedResourceMetadata | undefined;
  let authorizationServerUrl: string;
  let metadata: OAuthMetadata | undefined;

  let effectiveResourceMetadataUrl = resourceMetadataUrl;
  if (!effectiveResourceMetadataUrl && cachedState?.resourceMetadataUrl) {
    effectiveResourceMetadataUrl = new URL(cachedState.resourceMetadataUrl);
  }

  if (cachedState?.authorizationServerUrl) {
    authorizationServerUrl = cachedState.authorizationServerUrl;
    resourceMetadata = cachedState.resourceMetadata;
    metadata =
      cachedState.authorizationServerMetadata ??
      (await discoverAuthorizationServerMetadata(authorizationServerUrl, fetchFn));
    if (!resourceMetadata) {
      try {
        resourceMetadata = await discoverOAuthProtectedResourceMetadata(
          serverUrl,
          { resourceMetadataUrl: effectiveResourceMetadataUrl },
          fetchFn,
        );
      } catch {
        // RFC 9728 不可用时交由 selectResourceURL 处理。
      }
    }
    if (
      metadata !== cachedState.authorizationServerMetadata ||
      resourceMetadata !== cachedState.resourceMetadata
    ) {
      await provider.saveDiscoveryState?.({
        authorizationServerUrl: String(authorizationServerUrl),
        resourceMetadataUrl: effectiveResourceMetadataUrl?.toString(),
        resourceMetadata,
        authorizationServerMetadata: metadata,
      });
    }
  } else {
    try {
      resourceMetadata = await discoverOAuthProtectedResourceMetadata(
        serverUrl,
        { resourceMetadataUrl: effectiveResourceMetadataUrl },
        fetchFn,
      );
      if (resourceMetadata.authorization_servers?.length) {
        authorizationServerUrl = resourceMetadata.authorization_servers[0]!;
      } else {
        authorizationServerUrl = String(new URL("/", serverUrl));
      }
    } catch {
      authorizationServerUrl = String(new URL("/", serverUrl));
    }
    metadata = await discoverAuthorizationServerMetadata(authorizationServerUrl, fetchFn);
    await provider.saveDiscoveryState?.({
      authorizationServerUrl: String(authorizationServerUrl),
      resourceMetadataUrl: effectiveResourceMetadataUrl?.toString(),
      resourceMetadata,
      authorizationServerMetadata: metadata,
    });
  }

  const issuer = String(authorizationServerUrl);
  const selectedResource = await selectResourceURL(serverUrl, provider, resourceMetadata);
  const resource: string | URL | undefined =
    selectedResource && resourceMetadata && !provider.validateResourceURL
      ? resourceMetadata.resource
      : selectedResource;
  const resolvedScope =
    scope || resourceMetadata?.scopes_supported?.join(" ") || provider.clientMetadata.scope;

  const storedClientInformation = await Promise.resolve(provider.clientInformation());
  let clientInformation = discardIfIssuerMismatch(storedClientInformation, issuer);
  const canRegisterAgain = provider.saveClientInformation !== undefined && !!provider.redirectUrl;
  if (storedClientInformation && !clientInformation && !canRegisterAgain) {
    throw new Error(
      `OAuth client information is bound to authorization server ${storedClientInformation.issuer} and is not presented to ${issuer}.`,
    );
  }
  const unstampedClientInformation =
    clientInformation?.issuer == null ? clientInformation : undefined;
  const bindClientInformation = async () => {
    try {
      if (unstampedClientInformation) {
        await provider.saveClientInformation?.({ ...unstampedClientInformation, issuer });
      }
    } catch {
      // 忽略只允许注册后写入的 provider。
    }
  };

  if (!clientInformation) {
    if (authorizationCode !== undefined) {
      throw new Error(
        "Existing OAuth client information is required when exchanging an authorization code",
      );
    }
    const clientMetadataUrl = provider.clientMetadataUrl;
    if (clientMetadataUrl && !isHttpsUrl(clientMetadataUrl)) {
      throw new InvalidClientMetadataError(
        `clientMetadataUrl must be a valid HTTPS URL with a non-root pathname, got: ${clientMetadataUrl}`,
      );
    }
    if (metadata?.client_id_metadata_document_supported === true && clientMetadataUrl) {
      clientInformation = { client_id: clientMetadataUrl, issuer };
      await provider.saveClientInformation?.(clientInformation);
    } else {
      if (!provider.saveClientInformation) {
        throw new Error("OAuth client information must be saveable for dynamic registration");
      }
      const fullInformation = await registerClient(authorizationServerUrl, {
        metadata,
        clientMetadata: provider.clientMetadata,
        scope: resolvedScope,
        fetchFn,
      });
      clientInformation = { ...fullInformation, issuer };
      await provider.saveClientInformation(clientInformation);
    }
  }

  const nonInteractiveFlow = !provider.redirectUrl;
  if (authorizationCode !== undefined || nonInteractiveFlow) {
    let tokenRequestParams = provider.prepareTokenRequest
      ? await provider.prepareTokenRequest(provider.clientMetadata.scope)
      : undefined;
    if (!tokenRequestParams) {
      if (!authorizationCode) {
        throw new Error("Either provider.prepareTokenRequest() or authorizationCode is required");
      }
      if (!provider.redirectUrl) {
        throw new Error("redirectUrl is required for authorization_code flow");
      }
      const codeVerifier = await provider.codeVerifier();
      tokenRequestParams = new URLSearchParams({
        grant_type: "authorization_code",
        code: authorizationCode,
        code_verifier: codeVerifier,
        redirect_uri: String(provider.redirectUrl),
      });
    }
    const tokens = await executeTokenRequest(authorizationServerUrl, {
      metadata,
      tokenRequestParams,
      clientInformation,
      addClientAuthentication: provider.addClientAuthentication,
      resource,
      fetchFn,
    });
    await bindClientInformation();
    await provider.saveTokens({ ...tokens, issuer });
    return "AUTHORIZED";
  }

  const tokens = discardIfIssuerMismatch(await provider.tokens(), issuer);
  if (tokens?.refresh_token) {
    try {
      const tokenRequestParams = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
      });
      const refreshed = await executeTokenRequest(authorizationServerUrl, {
        metadata,
        tokenRequestParams,
        clientInformation,
        addClientAuthentication: provider.addClientAuthentication,
        resource,
        fetchFn,
      });
      await bindClientInformation();
      await provider.saveTokens({ refresh_token: tokens.refresh_token, ...refreshed, issuer });
      return "AUTHORIZED";
    } catch (error) {
      if (error instanceof OAuthError && !(error instanceof ServerError)) throw error;
    }
  }

  const state = provider.state ? await provider.state() : undefined;
  let authorizationUrl: URL;
  if (metadata) {
    authorizationUrl = new URL(metadata.authorization_endpoint);
    if (!metadata.response_types_supported.includes(AUTHORIZATION_CODE_RESPONSE_TYPE)) {
      throw new Error(
        `Incompatible auth server: does not support response type ${AUTHORIZATION_CODE_RESPONSE_TYPE}`,
      );
    }
    if (
      metadata.code_challenge_methods_supported &&
      !metadata.code_challenge_methods_supported.includes(AUTHORIZATION_CODE_CHALLENGE_METHOD)
    ) {
      throw new Error(
        `Incompatible auth server: does not support code challenge method ${AUTHORIZATION_CODE_CHALLENGE_METHOD}`,
      );
    }
  } else {
    authorizationUrl = new URL("/authorize", authorizationServerUrl);
  }
  const { codeVerifier, codeChallenge } = createPkcePair();
  authorizationUrl.searchParams.set("response_type", AUTHORIZATION_CODE_RESPONSE_TYPE);
  authorizationUrl.searchParams.set("client_id", clientInformation.client_id);
  authorizationUrl.searchParams.set("code_challenge", codeChallenge);
  authorizationUrl.searchParams.set("code_challenge_method", AUTHORIZATION_CODE_CHALLENGE_METHOD);
  authorizationUrl.searchParams.set("redirect_uri", String(provider.redirectUrl));
  if (state) authorizationUrl.searchParams.set("state", state);
  if (resolvedScope) authorizationUrl.searchParams.set("scope", resolvedScope);
  if (resolvedScope?.includes("offline_access")) {
    authorizationUrl.searchParams.append("prompt", "consent");
  }
  if (resource) {
    authorizationUrl.searchParams.set(
      "resource",
      typeof resource === "string" ? resource : resource.href,
    );
  }
  await provider.saveCodeVerifier(codeVerifier);
  await provider.redirectToAuthorization(authorizationUrl);
  return "REDIRECT";
}
