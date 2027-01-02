import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { ControlPlaneError, ControlPlaneStore } from "../../server/bots/control-plane";
import { PolicyEngine, type PolicyCheckRequest } from "../../server/bots/policy";
import {
  classifyWorkIntent,
  defaultApprovalPolicyForEnv,
  evaluateWorkPolicy,
  hasMutatingSignal,
  normalizeEnvTier,
} from "../../shared/bots/policy";

const tempDirs: string[] = [];

function createPolicyFixture() {
  const dir = mkdtempSync(join(tmpdir(), "paseo-policy-test-"));
  tempDirs.push(dir);
  const store = new ControlPlaneStore(join(dir, "control-plane.sqlite"));
  const engine = new PolicyEngine(store);
  return { dir, store, engine };
}

function prodDispatchRequest(overrides: Partial<PolicyCheckRequest> = {}): PolicyCheckRequest {
  return {
    action: "project_dispatch",
    requester: { kind: "bot", botId: "bot-ops", agentId: "chat-ops-1" },
    targetKind: "remote_agent",
    targetBotId: "bot-ops",
    orderKind: "dispatch",
    serverId: "srv-prod",
    hostLabel: "prod-1",
    linkId: "lnk_prodshop1",
    linkAllow: ["dispatch", "manage"],
    projectName: "shop",
    env: "prod",
    workspaceId: "ws-prod-main",
    workspaceName: "main",
    taskText: "Run database migration and restart api service",
    title: "Migrate prod DB",
    chatId: "chat-ops-1",
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("shared/bots/policy pure evaluator", () => {
  it("normalizes explicit env tiers and safely infers from fallback hints when env is blank", () => {
    expect(normalizeEnvTier("production")).toBe("prod");
    expect(normalizeEnvTier("pre-prod")).toBe("staging");
    expect(normalizeEnvTier("pre-prod1")).toBe("staging");
    expect(normalizeEnvTier("pre_prod2")).toBe("staging");
    expect(normalizeEnvTier("preprod1")).toBe("staging");
    expect(normalizeEnvTier("pre-production1")).toBe("staging");
    expect(normalizeEnvTier("qa")).toBe("test");
    expect(normalizeEnvTier("develop")).toBe("dev");
    expect(normalizeEnvTier("custom-sandbox")).toBe("unknown");
    // 空白 env 时回退到 hostLabel / rootPath，同时剥离 POSIX 与 Windows 家目录前缀
    expect(normalizeEnvTier("", "prod-1")).toBe("prod");
    expect(normalizeEnvTier("", "box-1", "/Users/prod/app")).toBe("unknown");
    expect(normalizeEnvTier("", "box-1", "/home/dev/app")).toBe("unknown");
    expect(normalizeEnvTier("", "box-1", "C:\\Users\\prod\\app")).toBe("unknown");
    expect(normalizeEnvTier("", "box-1", "c:\\users\\dev\\repo")).toBe("unknown");
    expect(normalizeEnvTier("", "box-1", "D:\\apps\\shop-prod")).toBe("prod");
    expect(normalizeEnvTier("", "box-1", "/opt/shop-prod")).toBe("prod");
    expect(defaultApprovalPolicyForEnv("prod")).toBe("write_requires_approval");
    expect(defaultApprovalPolicyForEnv("staging")).toBe("auto");
    expect(defaultApprovalPolicyForEnv("dev")).toBe("auto");
  });

  it("classifies read_only vs write intent and escalates sneaky mutating prompts", () => {
    expect(hasMutatingSignal("Check service health and inspect recent error logs")).toBe(false);
    expect(hasMutatingSignal("Deploy v2.3 and restart nginx")).toBe(true);
    expect(hasMutatingSignal("kubectl apply -f manifest.yaml")).toBe(true);
    expect(hasMutatingSignal("部署新版本并重启服务")).toBe(true);

    // Omitted intent defaults to fail-closed write
    expect(
      classifyWorkIntent({
        action: "project_dispatch",
        taskText: "Inspect logs",
      }).intent,
    ).toBe("write");

    // Explicit read_only with safe inspection stays read_only
    expect(
      classifyWorkIntent({
        action: "project_dispatch",
        requestedIntent: "read_only",
        taskText: "Inspect error logs and check disk usage",
      }),
    ).toEqual({ intent: "read_only", escalatedFromReadOnly: false, note: null });

    // Read-only modeId allows safe inspection without explicit requestedIntent
    expect(
      classifyWorkIntent({
        action: "project_dispatch",
        modeId: "plan",
        taskText: "Summarize current git status and open files",
      }).intent,
    ).toBe("read_only");

    // Explicit read_only with mutating command escalates back to write
    const escalated = classifyWorkIntent({
      action: "project_dispatch",
      requestedIntent: "read_only",
      taskText: "DROP TABLE stale_sessions and restart worker",
    });
    expect(escalated.intent).toBe("write");
    expect(escalated.escalatedFromReadOnly).toBe(true);

    // Structural write actions cannot be downgraded to read_only
    const manage = classifyWorkIntent({
      action: "project_manage",
      requestedIntent: "read_only",
      taskText: "just looking",
    });
    expect(manage.intent).toBe("write");
    expect(manage.escalatedFromReadOnly).toBe(true);
  });

  it("enforces prod write approval gate, link ACLs, allowedModes, and read_only target overrides", () => {
    // prod write requires approval
    const prodWrite = evaluateWorkPolicy({
      action: "project_dispatch",
      env: "prod",
      projectName: "shop",
      taskText: "Patch config and restart",
    });
    expect(prodWrite.verdict).toBe("require_approval");
    expect(prodWrite.ruleId).toBe("policy.prod_write_gate");
    expect(prodWrite.envTier).toBe("prod");

    // prod read_only inspection is allowed directly
    const prodRead = evaluateWorkPolicy({
      action: "project_dispatch",
      env: "prod",
      projectName: "shop",
      requestedIntent: "read_only",
      taskText: "Inspect error logs and report status",
    });
    expect(prodRead.verdict).toBe("allow");
    expect(prodRead.effectiveIntent).toBe("read_only");

    // ACL deny takes precedence over approval
    const aclDeny = evaluateWorkPolicy({
      action: "project_dispatch",
      env: "prod",
      linkAllow: [],
      taskText: "Inspect logs",
      requestedIntent: "read_only",
    });
    expect(aclDeny.verdict).toBe("deny");
    expect(aclDeny.ruleId).toBe("acl.dispatch_disabled");

    // allowedModes restricts modeId
    const modeDeny = evaluateWorkPolicy({
      action: "project_dispatch",
      env: "staging",
      linkPolicy: { allowedModes: ["plan"] },
      modeId: "default",
      taskText: "Check build",
    });
    expect(modeDeny.verdict).toBe("deny");
    expect(modeDeny.ruleId).toBe("policy.mode_not_allowed");

    // read_only linkPolicy denies writes outright
    const roDeny = evaluateWorkPolicy({
      action: "project_dispatch",
      env: "dev",
      linkPolicy: { approvalPolicy: "read_only" },
      taskText: "Edit config",
    });
    expect(roDeny.verdict).toBe("deny");
    expect(roDeny.ruleId).toBe("policy.read_only_target");

    // always_require_approval gates even read_only on staging
    const alwaysGate = evaluateWorkPolicy({
      action: "project_dispatch",
      env: "staging",
      linkPolicy: { approvalPolicy: "always_require_approval" },
      requestedIntent: "read_only",
      taskText: "Check status",
    });
    expect(alwaysGate.verdict).toBe("require_approval");
    expect(alwaysGate.ruleId).toBe("policy.approval_required");
  });

  it("normalizes numbered env labels, ignores in-word substrings, and falls back to hints for unrecognized env", () => {
    expect(normalizeEnvTier("prod1")).toBe("prod");
    expect(normalizeEnvTier("production1")).toBe("prod");
    expect(normalizeEnvTier("prd1")).toBe("prod");
    expect(normalizeEnvTier("staging2")).toBe("staging");
    expect(normalizeEnvTier("test3")).toBe("test");
    expect(normalizeEnvTier("dev2")).toBe("dev");
    expect(normalizeEnvTier("pre-prod")).toBe("staging");
    // 单词内部子串不误匹配
    expect(normalizeEnvTier("latest")).toBe("unknown");
    expect(normalizeEnvTier("delivery")).toBe("unknown");
    // 显式 env 未识别时仍回退到 hostLabel / rootPath 提示
    expect(normalizeEnvTier("custom", "prod-1")).toBe("prod");
    expect(normalizeEnvTier("custom", "box-1", "/opt/shop-staging")).toBe("staging");
    expect(normalizeEnvTier("custom", "box-1")).toBe("unknown");

    // hostLabel=prod-1 + env=custom 仍需按 prod 走审批
    const prodFallback = evaluateWorkPolicy({
      action: "project_dispatch",
      env: "custom",
      hostLabel: "prod-1",
      projectName: "shop",
      taskText: "Restart api service",
    });
    expect(prodFallback.verdict).toBe("require_approval");
    expect(prodFallback.ruleId).toBe("policy.prod_write_gate");
    expect(prodFallback.envTier).toBe("prod");
  });

  it("detects expanded English/Chinese mutating verbs while keeping plain read-only queries read_only", () => {
    for (const verb of [
      "update",
      "change",
      "add",
      "create",
      "apply",
      "execute",
      "run",
      "start",
      "enable",
      "disable",
      "configure",
      "rename",
      "move",
      "copy",
      "set",
      "reset",
      "clear",
    ]) {
      expect(hasMutatingSignal(`Please ${verb} the service config`)).toBe(true);
    }
    for (const phrase of [
      "更新配置",
      "更改端口",
      "新增用户",
      "创建表",
      "启用功能",
      "禁用缓存",
      "配置环境",
      "重命名分支",
      "移动文件",
      "复制文件",
      "运行测试",
      "执行脚本",
      "启动服务",
      "应用补丁",
      "设置变量",
    ]) {
      expect(hasMutatingSignal(phrase)).toBe(true);
    }
    expect(hasMutatingSignal("list files")).toBe(false);
    expect(hasMutatingSignal("check status")).toBe(false);
    expect(
      classifyWorkIntent({
        action: "project_dispatch",
        requestedIntent: "read_only",
        taskText: "list files and check status",
      }),
    ).toEqual({ intent: "read_only", escalatedFromReadOnly: false, note: null });
    expect(
      classifyWorkIntent({
        action: "project_dispatch",
        requestedIntent: "read_only",
        taskText: "Update the config",
      }).intent,
    ).toBe("write");
  });

  it("enforces dispatch ACL on followups and only checks allowedModes for dispatch/followup actions", () => {
    const followupAcl = evaluateWorkPolicy({
      action: "project_followup",
      env: "prod",
      linkAllow: ["manage"],
      requestedIntent: "read_only",
      taskText: "Inspect logs",
    });
    expect(followupAcl.verdict).toBe("deny");
    expect(followupAcl.ruleId).toBe("acl.dispatch_disabled");
    expect(followupAcl.reason).toBe("This project link does not allow dispatching agents.");

    const followupMode = evaluateWorkPolicy({
      action: "project_followup",
      env: "staging",
      linkPolicy: { allowedModes: ["plan"] },
      modeId: "default",
      requestedIntent: "read_only",
      taskText: "Check status",
    });
    expect(followupMode.verdict).toBe("deny");
    expect(followupMode.ruleId).toBe("policy.mode_not_allowed");

    for (const action of [
      "project_manage",
      "project_create",
      "task_dispatch",
      "bot_handoff",
    ] as const) {
      const skipped = evaluateWorkPolicy({
        action,
        env: "dev",
        linkPolicy: { allowedModes: ["plan"] },
        modeId: "default",
        requestedIntent: "read_only",
        taskText: "Check status",
      });
      expect(skipped.ruleId).not.toBe("policy.mode_not_allowed");
      expect(skipped.verdict).toBe("allow");
    }
  });
});

describe("PolicyEngine (SQLite gates, one-time grants, and audit log)", () => {
  it("creates deduplicated policy_approval gates, validates anti-tamper digests, and enforces one-time grant consumption", () => {
    const { store, engine } = createPolicyFixture();
    try {
      const req = prodDispatchRequest();

      // 1. First prod write request creates WorkOrder (waiting_gate) + WorkGate (pg_*) + audit entry
      const first = engine.checkAndGate(req);
      expect(first.verdict).toBe("require_approval");
      if (first.verdict !== "require_approval") throw new Error("expected require_approval");
      expect(first.reused).toBe(false);
      expect(first.order.status).toBe("waiting_gate");
      expect(first.gate.kind).toBe("policy_approval");
      expect(first.gate.gateId.startsWith("pg_")).toBe(true);
      expect(first.gate.policySnapshot?.payloadDigest).toBe(first.payloadDigest);

      // Pending approvals list exposes it
      const pending = engine.listPendingApprovals({ botId: "bot-ops", env: "prod" });
      expect(pending).toHaveLength(1);
      expect(pending[0]?.gate.gateId).toBe(first.gate.gateId);

      // 2. Retrying the exact same request before approval reuses the pending gate instead of spamming duplicates
      const duplicate = engine.checkAndGate(req);
      expect(duplicate.verdict).toBe("require_approval");
      if (duplicate.verdict !== "require_approval") throw new Error("expected require_approval");
      expect(duplicate.reused).toBe(true);
      expect(duplicate.gate.gateId).toBe(first.gate.gateId);
      expect(engine.listPendingApprovals()).toHaveLength(1);

      // 3. Attempting to use the gate BEFORE approval is denied
      const premature = engine.checkAndGate({ ...req, approvalGateId: first.gate.gateId });
      expect(premature.verdict).toBe("deny");
      expect(premature.decision.ruleId).toBe("policy.grant_not_approved");

      // 4. Approve the gate -> order becomes ready and audit records gate_approve
      const approved = engine.decideGate({
        gateId: first.gate.gateId,
        decision: "approve",
        note: "Verified maintenance window",
      });
      expect(approved.alreadyResolved).toBe(false);
      expect(approved.order.status).toBe("ready");
      expect(approved.gate.status).toBe("resolved");
      expect(engine.listPendingApprovals()).toHaveLength(0);

      // 5. Replaying the approved gate with a TAMPERED task payload is denied
      const tampered = engine.checkAndGate({
        ...req,
        taskText: "DROP DATABASE production;",
        approvalGateId: first.gate.gateId,
      });
      expect(tampered.verdict).toBe("deny");
      expect(tampered.decision.ruleId).toBe("policy.grant_payload_mismatch");

      // 6. Replaying with the EXACT matching payload is allowed and consumes the one-time grant
      const allowed = engine.checkAndGate({
        ...req,
        approvalGateId: first.gate.gateId,
      });
      expect(allowed.verdict).toBe("allow");
      if (allowed.verdict !== "allow") throw new Error("expected allow");
      expect(allowed.decision.ruleId).toBe("policy.approved_grant");
      expect(allowed.consumedGateId).toBe(first.gate.gateId);

      // 7. Replaying the same consumed gate a second time is denied (anti-replay)
      const replayed = engine.checkAndGate({
        ...req,
        approvalGateId: first.gate.gateId,
      });
      expect(replayed.verdict).toBe("deny");
      expect(replayed.decision.ruleId).toBe("policy.grant_already_used");

      // 8. Full immutable audit trail is recorded in SQLite
      const audit = engine.listAuditLog({ gateId: first.gate.gateId });
      expect(audit.map((entry) => entry.ruleId)).toEqual([
        "policy.grant_already_used",
        "policy.approved_grant",
        "policy.grant_payload_mismatch",
        "policy.user_approved",
        "policy.grant_not_approved",
        "policy.prod_write_gate",
        "policy.prod_write_gate",
      ]);
    } finally {
      store.close();
    }
  });

  it("decideGate 把非规范 env 标签归一化后写入审批审计，与建门行的 envTier 保持一致", () => {
    for (const [rawEnv, hostLabel, always] of [
      ["production", "prod-1", false],
      ["prod-1", "box-1", false],
      ["staging-eu", "box-2", true],
    ] as const) {
      const { store, engine } = createPolicyFixture();
      try {
        const gated = engine.checkAndGate(
          prodDispatchRequest({
            env: rawEnv,
            hostLabel,
            taskText: `Deploy ${rawEnv} release`,
            ...(always
              ? { linkPolicy: { approvalPolicy: "always_require_approval" as const } }
              : {}),
          }),
        );
        if (gated.verdict !== "require_approval") throw new Error("expected require_approval");
        const expectedTier = gated.decision.envTier;
        expect(expectedTier).not.toBe("unknown");
        engine.decideGate({ gateId: gated.gate.gateId, decision: "approve" });
        const entries = engine.listAuditLog({ envTier: expectedTier });
        expect(entries.some((entry) => entry.verdict === "require_approval")).toBe(true);
        expect(
          entries.some(
            (entry) => entry.ruleId === "policy.user_approved" && entry.envTier === expectedTier,
          ),
        ).toBe(true);
      } finally {
        store.close();
      }
    }
  });

  it("cancels work order when user rejects a policy gate and refuses non-policy gates", () => {
    const { store, engine } = createPolicyFixture();
    try {
      const gated = engine.checkAndGate(prodDispatchRequest());
      if (gated.verdict !== "require_approval") throw new Error("expected require_approval");

      const rejected = engine.decideGate({
        gateId: gated.gate.gateId,
        decision: "reject",
        note: "Not during peak hours",
      });
      expect(rejected.alreadyResolved).toBe(false);
      expect(rejected.order.status).toBe("cancelled");

      // Repeated reject is idempotent
      const repeat = engine.decideGate({
        gateId: gated.gate.gateId,
        decision: "approve",
      });
      expect(repeat.alreadyResolved).toBe(true);
      expect(repeat.auditId).toBeNull();

      // Rejected gate cannot be used as an approval grant
      const attempt = engine.checkAndGate({
        ...prodDispatchRequest(),
        approvalGateId: gated.gate.gateId,
      });
      expect(attempt.verdict).toBe("deny");
      expect(attempt.decision.ruleId).toBe("policy.grant_not_approved");

      // Non-policy worker_question gate cannot be decided via PolicyEngine.decideGate
      const otherOrder = store.createOrder({
        kind: "orchestrated",
        objective: "Normal task",
        requester: { kind: "user" },
        targetKind: "local_bot",
        targetBotId: "coder",
      }).order;
      const workerGate = store.createGate({
        orderId: otherOrder.id,
        kind: "worker_question",
        question: "Pick option?",
      }).gate;

      expect(() =>
        engine.decideGate({ gateId: workerGate.gateId, decision: "approve" }),
      ).toThrowError(ControlPlaneError);
    } finally {
      store.close();
    }
  });

  it("env 为空或未识别时回退到 hostLabel 归一化层级，并写入订单、快照与审计", () => {
    for (const [rawEnv, hostLabel, expectedTier, expectedEnv] of [
      ["", "prod-1", "prod", "prod"],
      ["custom", "prod-1", "prod", "custom"],
    ] as const) {
      const { store, engine } = createPolicyFixture();
      try {
        const gated = engine.checkAndGate(
          prodDispatchRequest({
            env: rawEnv,
            hostLabel,
            taskText: "Restart api service",
          }),
        );
        if (gated.verdict !== "require_approval") throw new Error("expected require_approval");
        expect(gated.decision.envTier).toBe(expectedTier);
        // 空 env 回退到归一化层级；显式非空 env 原样保留。
        expect(gated.order.env).toBe(expectedEnv);
        expect(gated.gate.policySnapshot?.env).toBe(expectedEnv);
        expect(gated.gate.policySnapshot?.envTier).toBe(expectedTier);
        // filter.env 按归一化层级比较
        expect(engine.listPendingApprovals({ env: "prod" })).toHaveLength(1);
        expect(engine.listPendingApprovals({ env: "production" })).toHaveLength(1);
        expect(engine.listPendingApprovals({ env: "staging" })).toHaveLength(0);

        engine.decideGate({ gateId: gated.gate.gateId, decision: "approve" });
        const entries = engine.listAuditLog({ envTier: expectedTier });
        expect(
          entries.some(
            (entry) => entry.ruleId === "policy.user_approved" && entry.envTier === expectedTier,
          ),
        ).toBe(true);
      } finally {
        store.close();
      }
    }
  });

  it("订单终态或 blocked 后拒绝消费 grant，并拒绝批准其待处理门禁", () => {
    const { store, engine } = createPolicyFixture();
    try {
      const req = prodDispatchRequest();
      const gated = engine.checkAndGate(req);
      if (gated.verdict !== "require_approval") throw new Error("expected require_approval");
      const approved = engine.decideGate({ gateId: gated.gate.gateId, decision: "approve" });
      expect(approved.order.status).toBe("ready");

      // 订单 blocked 后 grant 不可用
      store.blockOrder(gated.order.id, "等待人工处理");
      const blockedGrant = engine.checkAndGate({ ...req, approvalGateId: gated.gate.gateId });
      expect(blockedGrant.verdict).toBe("deny");
      expect(blockedGrant.decision.ruleId).toBe("policy.grant_order_closed");

      // 订单取消（终态）后同样拒绝
      store.unblockOrder(gated.order.id);
      store.cancelOrder(gated.order.id, "取消");
      const cancelledGrant = engine.checkAndGate({ ...req, approvalGateId: gated.gate.gateId });
      expect(cancelledGrant.verdict).toBe("deny");
      expect(cancelledGrant.decision.ruleId).toBe("policy.grant_order_closed");

      // 待处理门禁所属订单 blocked 时，decideGate 抛 INVALID_STATE（通过测试原始连接改状态以保留 pending 门禁）
      const second = engine.checkAndGate(
        prodDispatchRequest({ taskText: "Deploy second release" }),
      );
      if (second.verdict !== "require_approval") throw new Error("expected require_approval");
      const rawDb1 = new DatabaseSync(store.path);
      try {
        rawDb1
          .prepare("UPDATE work_orders SET status = 'blocked' WHERE id = ?")
          .run(second.order.id);
      } finally {
        rawDb1.close();
      }
      try {
        engine.decideGate({ gateId: second.gate.gateId, decision: "approve" });
        throw new Error("expected decideGate to throw");
      } catch (error) {
        expect(error).toBeInstanceOf(ControlPlaneError);
        expect((error as ControlPlaneError).code).toBe("INVALID_STATE");
      }
    } finally {
      store.close();
    }
  });

  it("require_approval 去重不会复用已 blocked 订单上的待处理门禁", () => {
    const { store, engine } = createPolicyFixture();
    try {
      const req = prodDispatchRequest();
      const first = engine.checkAndGate(req);
      if (first.verdict !== "require_approval") throw new Error("expected require_approval");
      const rawDb2 = new DatabaseSync(store.path);
      try {
        rawDb2
          .prepare("UPDATE work_orders SET status = 'blocked' WHERE id = ?")
          .run(first.order.id);
      } finally {
        rawDb2.close();
      }
      const second = engine.checkAndGate(req);
      if (second.verdict !== "require_approval") throw new Error("expected require_approval");
      expect(second.reused).toBe(false);
      expect(second.gate.gateId).not.toBe(first.gate.gateId);
      expect(second.order.id).not.toBe(first.order.id);
    } finally {
      store.close();
    }
  });

  it("仅 policy.approved_grant 消费一次性授权，策略放宽后的 allow 不消耗 grant", () => {
    const { store, engine } = createPolicyFixture();
    try {
      const req = prodDispatchRequest();
      const gated = engine.checkAndGate(req);
      if (gated.verdict !== "require_approval") throw new Error("expected require_approval");
      engine.decideGate({ gateId: gated.gate.gateId, decision: "approve" });

      const relaxed = engine.checkAndGate({
        ...req,
        linkPolicy: { approvalPolicy: "auto" },
        approvalGateId: gated.gate.gateId,
      });
      expect(relaxed.verdict).toBe("allow");
      if (relaxed.verdict !== "allow") throw new Error("expected allow");
      expect(relaxed.decision.ruleId).toBe("policy.default_allow");
      expect(relaxed.consumedGateId).toBeNull();

      const consumed = engine.checkAndGate({ ...req, approvalGateId: gated.gate.gateId });
      expect(consumed.verdict).toBe("allow");
      if (consumed.verdict !== "allow") throw new Error("expected allow");
      expect(consumed.decision.ruleId).toBe("policy.approved_grant");
      expect(consumed.consumedGateId).toBe(gated.gate.gateId);
    } finally {
      store.close();
    }
  });

  it("read_only 批准不能复用于 write 意图", () => {
    const { store, engine } = createPolicyFixture();
    try {
      const base = prodDispatchRequest({
        taskText: "Inspect error logs",
        requestedIntent: "read_only",
        linkPolicy: { approvalPolicy: "always_require_approval" },
      });
      const gated = engine.checkAndGate(base);
      if (gated.verdict !== "require_approval") throw new Error("expected require_approval");
      expect(gated.gate.policySnapshot?.intent).toBe("read_only");
      engine.decideGate({ gateId: gated.gate.gateId, decision: "approve" });

      const asWrite = engine.checkAndGate({
        ...base,
        requestedIntent: "write",
        approvalGateId: gated.gate.gateId,
      });
      expect(asWrite.verdict).toBe("deny");
      expect(asWrite.decision.ruleId).toBe("policy.grant_payload_mismatch");

      const same = engine.checkAndGate({ ...base, approvalGateId: gated.gate.gateId });
      expect(same.verdict).toBe("allow");
    } finally {
      store.close();
    }
  });

  it("审计 actorId 允许超过 200 字符的 botId:agentId", () => {
    const { store, engine } = createPolicyFixture();
    try {
      const botId = "b".repeat(200);
      const agentId = "a".repeat(200);
      const outcome = engine.checkAndGate(
        prodDispatchRequest({
          env: "dev",
          hostLabel: "dev-1",
          linkId: "lnk_dev",
          requester: { kind: "bot", botId, agentId },
          taskText: "Inspect logs",
          requestedIntent: "read_only",
        }),
      );
      expect(outcome.verdict).toBe("allow");
      const entries = engine.listAuditLog({});
      expect(entries.some((entry) => entry.actorId === `${botId}:${agentId}`)).toBe(true);
    } finally {
      store.close();
    }
  });

  it("将 requestedIntent 纳入 payloadDigest，并按生效意图与请求方隔离 pending 门禁复用", () => {
    const { store, engine } = createPolicyFixture();
    try {
      const readOnlyReq = prodDispatchRequest({
        taskText: "Inspect error logs",
        requestedIntent: "read_only",
        linkPolicy: { approvalPolicy: "always_require_approval" },
      });
      const readOnlyGated = engine.checkAndGate(readOnlyReq);
      if (readOnlyGated.verdict !== "require_approval")
        throw new Error("expected require_approval");
      expect(readOnlyGated.reused).toBe(false);

      // 相同载荷但意图升级为 write：payloadDigest 与 snapshot.intent 不同，不得复用 read_only 门禁
      const writeGated = engine.checkAndGate({
        ...readOnlyReq,
        requestedIntent: "write",
      });
      if (writeGated.verdict !== "require_approval") throw new Error("expected require_approval");
      expect(writeGated.reused).toBe(false);
      expect(writeGated.payloadDigest).not.toBe(readOnlyGated.payloadDigest);
      expect(writeGated.gate.gateId).not.toBe(readOnlyGated.gate.gateId);

      // 不同请求方（不同 agentId 或不同 botId）不得复用并暴露前者的 gateId
      const otherAgent = engine.checkAndGate({
        ...readOnlyReq,
        requester: { kind: "bot", botId: "bot-ops", agentId: "chat-ops-other" },
      });
      if (otherAgent.verdict !== "require_approval") throw new Error("expected require_approval");
      expect(otherAgent.reused).toBe(false);
      expect(otherAgent.gate.gateId).not.toBe(readOnlyGated.gate.gateId);

      // 相同请求方、相同意图、相同载荷才允许复用
      const sameReplay = engine.checkAndGate(readOnlyReq);
      if (sameReplay.verdict !== "require_approval") throw new Error("expected require_approval");
      expect(sameReplay.reused).toBe(true);
      expect(sameReplay.gate.gateId).toBe(readOnlyGated.gate.gateId);
    } finally {
      store.close();
    }
  });
});
