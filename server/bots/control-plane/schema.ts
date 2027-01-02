import type { SqliteMigration } from "../../platform/storage/sqlite";

/**
 * 分布式工作控制面 SQLite 存储的版本化 DDL 迁移定义
 * （`$PASEO_HOME/plugin-data/toolkit-bots/control-plane.sqlite`）。
 */
export const CONTROL_PLANE_MIGRATIONS: readonly SqliteMigration[] = [
  {
    version: 1,
    name: "init_control_plane",
    up(db) {
      db.exec(`
        CREATE TABLE work_orders (
          id                TEXT PRIMARY KEY,
          kind              TEXT NOT NULL CHECK (kind IN ('handoff', 'dispatch', 'orchestrated')),
          goal_id           TEXT,
          parent_order_id   TEXT REFERENCES work_orders(id) ON DELETE SET NULL,
          objective         TEXT NOT NULL,
          context           TEXT NOT NULL DEFAULT '',
          requester_json    TEXT NOT NULL,
          target_kind       TEXT NOT NULL CHECK (target_kind IN ('local_bot', 'remote_agent', 'routine')),
          target_bot_id     TEXT NOT NULL,
          link_id           TEXT,
          server_id         TEXT,
          project_name      TEXT NOT NULL DEFAULT '',
          env               TEXT NOT NULL DEFAULT '',
          workspace_id      TEXT,
          workspace_name    TEXT NOT NULL DEFAULT '',
          purpose           TEXT NOT NULL DEFAULT 'task' CHECK (purpose IN ('task', 'bootstrap')),
          request_key_hash  TEXT,
          content_digest    TEXT,
          status            TEXT NOT NULL CHECK (status IN (
                              'ready', 'running', 'waiting_approval', 'waiting_gate',
                              'awaiting_review', 'accepted', 'failed', 'blocked', 'cancelled'
                            )),
          blocked_reason    TEXT,
          max_attempts      INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
          active_run_id     TEXT,
          lease_owner       TEXT,
          lease_expires_at  TEXT,
          result_json       TEXT,
          acceptance_json   TEXT,
          legacy_source     TEXT,
          legacy_id         TEXT,
          created_at        TEXT NOT NULL,
          updated_at        TEXT NOT NULL
        );

        CREATE UNIQUE INDEX idx_work_orders_request_key
          ON work_orders(request_key_hash) WHERE request_key_hash IS NOT NULL;
        CREATE UNIQUE INDEX idx_work_orders_legacy
          ON work_orders(legacy_source, legacy_id)
          WHERE legacy_source IS NOT NULL AND legacy_id IS NOT NULL;
        CREATE INDEX idx_work_orders_status_updated ON work_orders(status, updated_at DESC);
        CREATE INDEX idx_work_orders_bot_status     ON work_orders(target_bot_id, status);
        CREATE INDEX idx_work_orders_server_env     ON work_orders(server_id, env);
        CREATE INDEX idx_work_orders_goal
          ON work_orders(goal_id) WHERE goal_id IS NOT NULL;

        CREATE TABLE work_order_deps (
          order_id            TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
          depends_on_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
          PRIMARY KEY (order_id, depends_on_order_id),
          CHECK (order_id <> depends_on_order_id)
        );
        CREATE INDEX idx_work_order_deps_depends ON work_order_deps(depends_on_order_id);

        CREATE TABLE execution_runs (
          run_id                  TEXT PRIMARY KEY,
          order_id                TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
          run_index               INTEGER NOT NULL CHECK (run_index >= 1),
          retry_of_run_id         TEXT REFERENCES execution_runs(run_id) ON DELETE SET NULL,
          adapter                 TEXT NOT NULL CHECK (adapter IN ('local_bot', 'paseo_remote', 'routine')),
          server_id               TEXT,
          host_label              TEXT NOT NULL DEFAULT '',
          workspace_id            TEXT,
          workspace_name          TEXT NOT NULL DEFAULT '',
          agent_id                TEXT,
          placement_json          TEXT,
          provider                TEXT NOT NULL DEFAULT '',
          thinking                TEXT,
          state                   TEXT NOT NULL CHECK (state IN (
                                    'pending', 'unknown', 'dispatched', 'running',
                                    'needs_input', 'host_offline',
                                    'succeeded', 'failed', 'timed_out', 'interrupted',
                                    'stopped', 'lost', 'abandoned'
                                  )),
          state_reason            TEXT,
          turns                   INTEGER NOT NULL DEFAULT 0,
          follow_ups              INTEGER NOT NULL DEFAULT 0,
          follow_up_keys_json     TEXT,
          wake_json               TEXT,
          pending_permission_json TEXT,
          last_reply              TEXT,
          misses                  INTEGER NOT NULL DEFAULT 0,
          offline_since           TEXT,
          offline_notified        INTEGER NOT NULL DEFAULT 0,
          heartbeat_at            TEXT,
          started_at              TEXT NOT NULL,
          settled_at              TEXT,
          updated_at              TEXT NOT NULL
        );

        CREATE UNIQUE INDEX idx_runs_order_index ON execution_runs(order_id, run_index);
        CREATE INDEX idx_runs_agent
          ON execution_runs(server_id, agent_id) WHERE agent_id IS NOT NULL;
        CREATE INDEX idx_runs_active
          ON execution_runs(state)
          WHERE state IN ('pending', 'unknown', 'dispatched', 'running', 'needs_input', 'host_offline');

        CREATE TABLE work_receipts (
          id            TEXT PRIMARY KEY,
          order_id      TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
          run_id        TEXT NOT NULL REFERENCES execution_runs(run_id) ON DELETE CASCADE,
          outcome       TEXT NOT NULL CHECK (outcome IN ('succeeded', 'failed')),
          summary       TEXT NOT NULL,
          files_json    TEXT NOT NULL DEFAULT '[]',
          evidence_json TEXT NOT NULL DEFAULT '[]',
          remaining     TEXT,
          reported      INTEGER NOT NULL DEFAULT 1,
          created_at    TEXT NOT NULL
        );

        CREATE INDEX idx_receipts_order ON work_receipts(order_id, created_at DESC);
        CREATE INDEX idx_receipts_run   ON work_receipts(run_id);

        CREATE TABLE work_gates (
          gate_id              TEXT PRIMARY KEY,
          order_id             TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
          run_id               TEXT REFERENCES execution_runs(run_id) ON DELETE SET NULL,
          kind                 TEXT NOT NULL CHECK (kind IN ('worker_question', 'policy_approval')),
          question             TEXT NOT NULL,
          options_json         TEXT NOT NULL DEFAULT '[]',
          policy_snapshot_json TEXT,
          status               TEXT NOT NULL CHECK (status IN ('pending', 'resolved', 'expired', 'cancelled')),
          interaction_id       TEXT,
          chat_id              TEXT,
          resolution_json      TEXT,
          created_at           TEXT NOT NULL,
          resolved_at          TEXT
        );

        CREATE INDEX idx_gates_pending
          ON work_gates(status, created_at DESC) WHERE status = 'pending';
        CREATE INDEX idx_gates_order ON work_gates(order_id);

        CREATE TABLE work_deliveries (
          delivery_id      TEXT PRIMARY KEY,
          delivery_key     TEXT NOT NULL UNIQUE,
          channel          TEXT NOT NULL CHECK (channel IN ('coordinator_inbox', 'origin_chat_report')),
          kind             TEXT NOT NULL,
          order_id         TEXT REFERENCES work_orders(id) ON DELETE CASCADE,
          run_id           TEXT REFERENCES execution_runs(run_id) ON DELETE SET NULL,
          target_bot_id    TEXT,
          target_chat_id   TEXT,
          message_id       TEXT,
          subject          TEXT NOT NULL,
          body             TEXT NOT NULL,
          sent_at          TEXT,
          orphaned         INTEGER NOT NULL DEFAULT 0,
          acked_at         TEXT,
          created_at       TEXT NOT NULL
        );

        CREATE INDEX idx_deliveries_unacked
          ON work_deliveries(channel, acked_at) WHERE acked_at IS NULL;
        CREATE INDEX idx_deliveries_unsent
          ON work_deliveries(channel, sent_at, orphaned) WHERE sent_at IS NULL AND orphaned = 0;

        CREATE TABLE host_presence_cache (
          server_id             TEXT PRIMARY KEY,
          host_label            TEXT NOT NULL,
          is_self               INTEGER NOT NULL DEFAULT 0,
          status                TEXT NOT NULL CHECK (status IN ('online', 'offline', 'degraded', 'unknown')),
          latency_ms            INTEGER,
          providers_json        TEXT NOT NULL DEFAULT '[]',
          active_remote_agents  INTEGER NOT NULL DEFAULT 0,
          consecutive_failures  INTEGER NOT NULL DEFAULT 0,
          next_scan_after       TEXT,
          last_error            TEXT,
          last_seen_at          TEXT,
          updated_at            TEXT NOT NULL
        );

        CREATE TABLE bot_chat_cache (
          agent_id                 TEXT PRIMARY KEY,
          bot_id                   TEXT NOT NULL,
          title                    TEXT NOT NULL DEFAULT '',
          status                   TEXT NOT NULL,
          archived                 INTEGER NOT NULL DEFAULT 0,
          unread                   INTEGER NOT NULL DEFAULT 0,
          pending_permissions_json TEXT NOT NULL DEFAULT '[]',
          handoff_request_json     TEXT,
          is_task_worker           INTEGER NOT NULL DEFAULT 0,
          agent_updated_at         TEXT NOT NULL,
          synced_at                TEXT NOT NULL
        );

        CREATE INDEX idx_bot_chat_cache_bot ON bot_chat_cache(bot_id, archived);

        CREATE TABLE control_plane_meta (
          key        TEXT PRIMARY KEY,
          value      TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 2,
    name: "add_policy_audit_and_grants",
    up(db) {
      db.exec(`
        CREATE TABLE policy_audit_log (
          id              TEXT PRIMARY KEY,
          order_id        TEXT REFERENCES work_orders(id) ON DELETE SET NULL,
          gate_id         TEXT REFERENCES work_gates(gate_id) ON DELETE SET NULL,
          action          TEXT NOT NULL,
          verdict         TEXT NOT NULL CHECK (verdict IN ('allow', 'require_approval', 'deny')),
          rule_id         TEXT NOT NULL,
          env_tier        TEXT NOT NULL,
          intent          TEXT NOT NULL CHECK (intent IN ('read_only', 'write')),
          actor_kind      TEXT NOT NULL,
          actor_id        TEXT NOT NULL,
          server_id       TEXT,
          host_label      TEXT NOT NULL DEFAULT '',
          link_id         TEXT,
          project_name    TEXT NOT NULL DEFAULT '',
          workspace_id    TEXT,
          payload_digest  TEXT NOT NULL,
          reason          TEXT NOT NULL,
          metadata_json   TEXT,
          created_at      TEXT NOT NULL
        );

        CREATE INDEX idx_policy_audit_created ON policy_audit_log(created_at DESC);
        CREATE INDEX idx_policy_audit_order
          ON policy_audit_log(order_id) WHERE order_id IS NOT NULL;
        CREATE INDEX idx_policy_audit_gate
          ON policy_audit_log(gate_id) WHERE gate_id IS NOT NULL;
        CREATE INDEX idx_policy_audit_verdict
          ON policy_audit_log(verdict, created_at DESC);

        CREATE TABLE policy_grant_uses (
          gate_id      TEXT PRIMARY KEY REFERENCES work_gates(gate_id) ON DELETE CASCADE,
          order_id     TEXT REFERENCES work_orders(id) ON DELETE SET NULL,
          actor_id     TEXT NOT NULL,
          consumed_at  TEXT NOT NULL
        );
      `);
    },
  },
];
