import { z } from "zod";
import { redactSecrets } from "./activity";

// 分布式策略引擎契约与纯规则评估器。
// 供客户端与服务端共享，不包含任何 Node 或 React 依赖。

export const POLICY_ENV_TIERS = ["dev", "test", "staging", "prod", "unknown"] as const;
export type PolicyEnvTier = (typeof POLICY_ENV_TIERS)[number];

export const POLICY_ACTIONS = [
  "project_dispatch",
  "project_followup",
  "project_manage",
  "project_create",
  "task_dispatch",
  "bot_handoff",
] as const;
export type PolicyAction = (typeof POLICY_ACTIONS)[number];

export const POLICY_INTENTS = ["read_only", "write"] as const;
export type PolicyIntent = (typeof POLICY_INTENTS)[number];

export const POLICY_VERDICTS = ["allow", "require_approval", "deny"] as const;
export type PolicyVerdict = (typeof POLICY_VERDICTS)[number];

export const POLICY_APPROVAL_POLICIES = [
  "auto",
  "write_requires_approval",
  "always_require_approval",
  "read_only",
] as const;
export type PolicyApprovalPolicy = (typeof POLICY_APPROVAL_POLICIES)[number];

/** 挂在 ProjectLink 上的可选单链接策略覆盖配置。 */
export const LinkPolicySchema = z.object({
  /** 覆盖环境默认审批策略（`prod` 默认为 `write_requires_approval`）。 */
  approvalPolicy: z.enum(POLICY_APPROVAL_POLICIES).optional(),
  /** 非空时，仅允许在该链接上派发列表内的 Paseo agent modeId。 */
  allowedModes: z.array(z.string().min(1).max(100)).max(20).optional(),
  /** 要求该链接上的工作订单验收前必须提供核验证据。 */
  requireEvidence: z.boolean().optional(),
});
export type LinkPolicy = z.infer<typeof LinkPolicySchema>;

/** 策略评估、快照与审计共用的目标上下文 Schema（主机、项目链接、环境与工作区）。 */
export const PolicyTargetSchema = z.object({
  serverId: z.string().max(200).nullable().default(null),
  hostLabel: z.string().max(200).default(""),
  linkId: z.string().max(100).nullable().default(null),
  projectName: z.string().max(200).default(""),
  env: z.string().max(48).default(""),
  workspaceId: z.string().max(200).nullable().default(null),
  workspaceName: z.string().max(300).default(""),
});
export type PolicyTargetContext = z.infer<typeof PolicyTargetSchema>;

/** 允许缺省或传 null 的策略目标输入字段集合。 */
export interface PolicyTargetInput {
  serverId?: string | null;
  hostLabel?: string | null;
  linkId?: string | null;
  projectName?: string | null;
  env?: string | null;
  workspaceId?: string | null;
  workspaceName?: string | null;
}

export const PolicyDecisionSchema = z.object({
  verdict: z.enum(POLICY_VERDICTS),
  ruleId: z.string().min(1).max(120),
  envTier: z.enum(POLICY_ENV_TIERS),
  effectiveIntent: z.enum(POLICY_INTENTS),
  effectivePolicy: z.enum(POLICY_APPROVAL_POLICIES),
  reason: z.string().min(1).max(1000),
  escalatedFromReadOnly: z.boolean().default(false),
});
export type PolicyDecision = z.infer<typeof PolicyDecisionSchema>;

export const PolicyAuditEntrySchema = z.object({
  id: z.string().min(1).max(100),
  orderId: z.string().max(100).nullable().default(null),
  gateId: z.string().max(100).nullable().default(null),
  action: z.string().min(1).max(100),
  verdict: z.enum(POLICY_VERDICTS),
  ruleId: z.string().min(1).max(120),
  envTier: z.enum(POLICY_ENV_TIERS),
  intent: z.enum(POLICY_INTENTS),
  actorKind: z.string().min(1).max(60),
  actorId: z.string().min(1).max(512),
  ...PolicyTargetSchema.pick({
    serverId: true,
    hostLabel: true,
    linkId: true,
    projectName: true,
    workspaceId: true,
  }).shape,
  payloadDigest: z.string().min(1).max(128),
  reason: z.string().max(2000),
  metadata: z.record(z.string(), z.unknown()).nullable().default(null),
  createdAt: z.string(),
});
export type PolicyAuditEntry = z.infer<typeof PolicyAuditEntrySchema>;

const ENV_TIER_PATTERNS: readonly [PolicyEnvTier, RegExp][] = [
  ["prod", /\b(prod|production|live|prd)\b/i],
  ["staging", /\b(staging|stage|stg|pre-?prod|preprod|uat)\b/i],
  ["test", /\b(test|testing|qa|tst)\b/i],
  ["dev", /\b(dev|develop|development|local)\b/i],
];

function matchEnvText(raw: string | null | undefined): PolicyEnvTier | null {
  if (!raw?.trim()) return null;
  // 剥离 POSIX（/home/<user>、/Users/<user>）与 Windows（C:\Users\<user>，不区分盘符大小写）家目录前缀，
  // 避免用户名（如 /Users/prod/app 或 C:\Users\dev\app）误判环境层级。
  const normalized = raw
    .replace(
      /^(?:\/(?:home|Users)\/[^/]+(?=\/|$)|[A-Za-z]:[\\/][Uu]sers[\\/][^\\/]+(?=[\\/]|$))/,
      "",
    )
    .replace(/[_./:\\-]+/g, " ")
    // 在数字拆分前先把 pre-prod / pre prod1 / pre_production2 统一收拢为 preprod，避免误判为 prod。
    .replace(/\bpre +prod(?:uction)?(?=\d|\b)/gi, "preprod")
    // 拆分字母与数字交界（prod1 → prod 1、staging2 → staging 2），让带编号的环境标签仍能被识别；
    // 单词内部子串（latest 里的 test、delivery 里的 live）仍由 \b 边界保护，不会误匹配。
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/(\d)([A-Za-z])/g, "$1 $2");
  for (const [tier, pattern] of ENV_TIER_PATTERNS) {
    if (pattern.test(normalized)) return tier;
  }
  return null;
}

/**
 * 将显式 env 标签（或当 env 为空时回退到主机/路径/工作区提示）归一化为标准策略层级
 *（`dev` | `test` | `staging` | `prod` | `unknown`）。
 */
export function normalizeEnvTier(
  env: string | null | undefined,
  ...fallbackHints: readonly (string | null | undefined)[]
): PolicyEnvTier {
  const direct = matchEnvText(env);
  if (direct) return direct;
  // 显式 env 未识别（如 "custom"）时仍回退到 host/path/workspace 提示，全部未命中才返回 unknown。
  for (const hint of fallbackHints) {
    const inferred = matchEnvText(hint);
    if (inferred) return inferred;
  }
  return "unknown";
}

const READ_ONLY_MODES = new Set(["plan", "read-only", "readonly", "ask", "review"]);

/**
 * 任务文本中变更/破坏性操作的保守检测器。
 * 防止 Bot 通过将变更指令标记为 `read_only` 来绕过 `prod` 写操作审批门禁。
 */
const MUTATING_SIGNAL_PATTERNS: readonly RegExp[] = [
  /\b(deploy|redeploy|release|publish|rollback|promote|hotfix)\b/i,
  /\b(delete|remove|drop|truncate|purge|destroy|wipe|prune|unlink)\b/i,
  /\b(migrate|migration|alter\s+table|insert\s+into|update\s+\w+\s+set|create\s+table)\b/i,
  /\b(restart|reboot|reload|stop|kill|scale|drain|cordon|shutdown)\b/i,
  /\b(write|edit|modify|patch|fix|refactor|implement|commit|push|merge|rebase|cherry-pick|checkout\s+-b)\b/i,
  /\b(update|change|add|create|apply|execute|run|start|enable|disable|configure|rename|move|copy|set|reset|clear)\b/i,
  /\b(install|uninstall|upgrade|downgrade|chmod|chown|mkdir|mv|cp|rm\s+-|tee\s+|sed\s+-i)\b/i,
  /\b(kubectl\s+(?:apply|delete|patch|scale|rollout|edit|replace)|terraform\s+(?:apply|destroy)|helm\s+(?:install|upgrade|uninstall)|systemctl\s+(?:restart|stop|start|reload)|docker\s+(?:rm|stop|restart|kill|compose\s+up))\b/i,
  /(?:部署|发布|回滚|删除|清空|删表|迁移|重启|停止|修改|写入|编辑|改动|提交|推送|安装|卸载|扩容|缩容|更新|更改|新增|创建|启用|禁用|配置|重命名|移动|复制|运行|执行|启动|应用|设置)/,
];

export function hasMutatingSignal(text: string | null | undefined): boolean {
  if (!text?.trim()) return false;
  return MUTATING_SIGNAL_PATTERNS.some((pattern) => pattern.test(text));
}

/** 结构上必然修改远端主机或仓库状态的动作，绝不能降级为只读。 */
const ALWAYS_WRITE_ACTIONS = new Set<PolicyAction>(["project_manage", "project_create"]);

export function classifyWorkIntent(input: {
  action: PolicyAction;
  requestedIntent?: PolicyIntent;
  modeId?: string | null;
  taskText?: string | null;
}): { intent: PolicyIntent; escalatedFromReadOnly: boolean; note: string | null } {
  if (ALWAYS_WRITE_ACTIONS.has(input.action)) {
    return {
      intent: "write",
      escalatedFromReadOnly: input.requestedIntent === "read_only",
      note:
        input.requestedIntent === "read_only"
          ? `${input.action} always mutates remote state and cannot run as read_only.`
          : null,
    };
  }

  const normalizedMode = input.modeId?.trim().toLowerCase() ?? "";
  const isReadOnlyMode = normalizedMode.length > 0 && READ_ONLY_MODES.has(normalizedMode);
  const mutating = hasMutatingSignal(input.taskText);

  if (
    input.requestedIntent === "read_only" ||
    (input.requestedIntent === undefined && isReadOnlyMode)
  ) {
    if (mutating) {
      return {
        intent: "write",
        escalatedFromReadOnly: true,
        note: "Task prompt contains mutating or destructive operations; escalated to write intent.",
      };
    }
    return { intent: "read_only", escalatedFromReadOnly: false, note: null };
  }

  // Fail-closed 默认：未指定意图且非只读模式时按写操作处理。
  return { intent: "write", escalatedFromReadOnly: false, note: null };
}

/** 各环境层级的默认审批策略（prod 写操作需要人工审批）。 */
export function defaultApprovalPolicyForEnv(envTier: PolicyEnvTier): PolicyApprovalPolicy {
  return envTier === "prod" ? "write_requires_approval" : "auto";
}

export interface PolicyEvaluationInput extends PolicyTargetInput {
  action: PolicyAction;
  rootPath?: string | null;
  /** 既有链接的访问控制列表（`dispatch`、`manage`）；无链接目标（如宿主机群）时为 undefined。 */
  linkAllow?: readonly ("dispatch" | "manage")[] | null;
  linkPolicy?: LinkPolicy | null;
  modeId?: string | null;
  requestedIntent?: PolicyIntent;
  taskText?: string | null;
  /** 仅当已通过“已批准、未消耗且摘要匹配”的 `policy_approval` 门禁校验时才为 true。 */
  hasApprovedGrant?: boolean;
}

/**
 * 纯函数、确定性的分布式工作策略评估器。
 * 依次评估链接 ACL、允许模式列表、写意图分类与环境审批门禁。
 */
export function evaluateWorkPolicy(input: PolicyEvaluationInput): PolicyDecision {
  const envTier = normalizeEnvTier(
    input.env,
    input.hostLabel,
    input.rootPath,
    input.workspaceName,
    input.projectName,
  );
  const intentResult = classifyWorkIntent({
    action: input.action,
    requestedIntent: input.requestedIntent,
    modeId: input.modeId,
    taskText: input.taskText,
  });
  const effectivePolicy = input.linkPolicy?.approvalPolicy ?? defaultApprovalPolicyForEnv(envTier);

  // 1. 既有链接级 ACL（dispatch / manage）。跟进（followup）同样属于驱动 agent，需 dispatch 许可。
  if (input.linkAllow) {
    if (
      (input.action === "project_dispatch" || input.action === "project_followup") &&
      !input.linkAllow.includes("dispatch")
    ) {
      return {
        verdict: "deny",
        ruleId: "acl.dispatch_disabled",
        envTier,
        effectiveIntent: intentResult.intent,
        effectivePolicy,
        reason: "This project link does not allow dispatching agents.",
        escalatedFromReadOnly: intentResult.escalatedFromReadOnly,
      };
    }
    if (input.action === "project_manage" && !input.linkAllow.includes("manage")) {
      return {
        verdict: "deny",
        ruleId: "acl.manage_disabled",
        envTier,
        effectiveIntent: intentResult.intent,
        effectivePolicy,
        reason: "This project link does not allow managing workspaces.",
        escalatedFromReadOnly: intentResult.escalatedFromReadOnly,
      };
    }
  }

  // 2. 允许的执行模式（若链接策略中显式限定）。
  // 只对真正启动/驱动 agent 的 action 校验：project_manage / project_create / task_dispatch / bot_handoff 不传 modeId。
  const allowedModes = input.linkPolicy?.allowedModes;
  if (
    (input.action === "project_dispatch" || input.action === "project_followup") &&
    allowedModes &&
    allowedModes.length > 0
  ) {
    const mode = input.modeId?.trim() ?? "";
    if (!mode || !allowedModes.includes(mode)) {
      return {
        verdict: "deny",
        ruleId: "policy.mode_not_allowed",
        envTier,
        effectiveIntent: intentResult.intent,
        effectivePolicy,
        reason: `Mode "${mode || "(default)"}" is not in allowedModes (${allowedModes.join(", ")}).`,
        escalatedFromReadOnly: intentResult.escalatedFromReadOnly,
      };
    }
  }

  // 3. 严格只读策略直接拒绝任何写操作。
  if (effectivePolicy === "read_only" && intentResult.intent === "write") {
    return {
      verdict: "deny",
      ruleId: "policy.read_only_target",
      envTier,
      effectiveIntent: intentResult.intent,
      effectivePolicy,
      reason:
        intentResult.note ??
        `Target (${envTier}) is configured as read_only and refuses write operations.`,
      escalatedFromReadOnly: intentResult.escalatedFromReadOnly,
    };
  }

  // 4. 审批门禁要求（总是需要或仅写操作需要；prod 默认采用 write_requires_approval）。
  const needsApproval =
    effectivePolicy === "always_require_approval" ||
    (effectivePolicy === "write_requires_approval" && intentResult.intent === "write");

  if (needsApproval) {
    if (input.hasApprovedGrant) {
      return {
        verdict: "allow",
        ruleId: "policy.approved_grant",
        envTier,
        effectiveIntent: intentResult.intent,
        effectivePolicy,
        reason: `Approved via verified policy_approval gate for ${envTier} (${input.action}).`,
        escalatedFromReadOnly: intentResult.escalatedFromReadOnly,
      };
    }
    const baseReason =
      envTier === "prod"
        ? `Write operation (${input.action}) targeting production (${input.projectName || input.hostLabel || "prod"}) requires explicit user approval.`
        : `Operation (${input.action}) on ${envTier} requires explicit user approval under policy "${effectivePolicy}".`;
    return {
      verdict: "require_approval",
      ruleId: envTier === "prod" ? "policy.prod_write_gate" : "policy.approval_required",
      envTier,
      effectiveIntent: intentResult.intent,
      effectivePolicy,
      reason: intentResult.note ? `${baseReason} ${intentResult.note}` : baseReason,
      escalatedFromReadOnly: intentResult.escalatedFromReadOnly,
    };
  }

  return {
    verdict: "allow",
    ruleId: "policy.default_allow",
    envTier,
    effectiveIntent: intentResult.intent,
    effectivePolicy,
    reason: redactSecrets(
      `Allowed ${intentResult.intent} ${input.action} on ${envTier} under policy "${effectivePolicy}".`,
    ),
    escalatedFromReadOnly: intentResult.escalatedFromReadOnly,
  };
}
