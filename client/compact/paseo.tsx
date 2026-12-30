import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import React, { type ReactNode } from "react";
import { Text, View } from "react-native";
import { ChildAgentTimeline } from "./child-agent";
import {
  formatScalar as scalarText,
  humanizeKey,
  PaseoCodeBlock,
  PaseoFields,
  PaseoFieldValue,
  PaseoHero,
  PromptBlock,
  Section,
  stableItemKey,
  statusColor,
  StatusPill,
} from "./primitives";
import type { ActivityStyles } from "./styles";
import { extractPaseoChildAgentId } from "../../shared/compact/child-agent";
import {
  asRecord,
  fieldArray,
  fieldBoolean,
  fieldNumber,
  fieldRawString as fieldString,
  type JsonRecord,
} from "../../shared/compact/json-helpers";
import {
  paseoToolLeafName,
  paseoToolResult,
  type ActivityPalette,
} from "../../shared/compact/presentation";

type Theme = PluginTimelineItemProps["theme"];
type CategoryKey = keyof ActivityPalette["categoryColors"];
type FieldEntry = [string, unknown];
type PaseoProps = {
  toolName: string;
  input: unknown;
  output: unknown;
  theme: Theme;
  palette: ActivityPalette;
  styles: ActivityStyles;
};
type ToolCtx = {
  leaf: string;
  input: JsonRecord | null;
  output: JsonRecord | null;
  result: JsonRecord | null;
  rawResult: unknown;
  theme: Theme;
  palette: ActivityPalette;
  styles: ActivityStyles;
};
type ListLine = {
  text: string | undefined;
  clamp?: number;
  selectable?: boolean;
  color?: string;
  keep?: boolean;
};
type RecordListSpec = {
  prefix: string;
  empty?: string;
  section?: (count: number) => string;
  title: (r: JsonRecord | null) => string;
  titleLines?: number;
  titleColor?: (r: JsonRecord | null, p: ActivityPalette) => string | undefined;
  pill?: (r: JsonRecord | null) => string | undefined;
  trailing?: (r: JsonRecord | null, p: ActivityPalette) => { text?: string; color?: string };
  icon?: { name: "SquareTerminal"; color: CategoryKey };
  fields?: (r: JsonRecord | null) => FieldEntry[];
  lines?: (r: JsonRecord | null, p: ActivityPalette) => ListLine[];
};

/** 将 "key:Label" 简写列表解析为字段键值对，避免手写大量二元元组。 */
const pick = (r: JsonRecord | null, defs: readonly string[]): FieldEntry[] =>
  defs.map((d) => {
    const i = d.indexOf(":");
    const key = i >= 0 ? d.slice(0, i) : d;
    return [i >= 0 ? d.slice(i + 1) : humanizeKey(d), r?.[key]];
  });
const str = (r: JsonRecord | null, key: string) => fieldString(r, key);
const joinMeta = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" · ");
const l = (text: string | undefined, opts?: Omit<ListLine, "text">): ListLine => ({
  text,
  ...opts,
});
const m = (text: string | undefined, clamp?: number): ListLine => ({ text, clamp, keep: true });
const first = (r: JsonRecord | null, fallback: string, ...keys: string[]) =>
  keys.map((k) => str(r, k)).find(Boolean) ?? fallback;

function Stack({ styles, children }: { styles: ActivityStyles; children: ReactNode }) {
  return <View style={styles.paseoStack}>{children}</View>;
}

function OutputFields({
  result,
  fields,
  palette,
  styles,
}: {
  result: JsonRecord | null;
  fields: readonly string[];
  palette: ActivityPalette;
  styles: ActivityStyles;
}) {
  return (
    <Section title="Result" styles={styles}>
      <PaseoFields fields={pick(result, fields)} palette={palette} styles={styles} />
    </Section>
  );
}

function ActionResult({
  result,
  palette,
  styles,
  fields = [],
}: {
  result: JsonRecord | null;
  palette: ActivityPalette;
  styles: ActivityStyles;
  fields?: readonly string[];
}) {
  const success = result?.success;
  return (
    <Section title="Result" styles={styles}>
      <View style={styles.paseoRows}>
        {typeof success === "boolean" && (
          <StatusPill value={success ? "Success" : "Failed"} palette={palette} styles={styles} />
        )}
        <PaseoFields
          fields={pick(result, fields).filter(([, v]) => v !== undefined)}
          palette={palette}
          styles={styles}
        />
      </View>
    </Section>
  );
}

/** 通用声明式列表组件，统一 Paseo 工具的所有条目卡片、空态与分区标题。 */
function RecordList({
  items,
  spec,
  palette,
  styles,
}: {
  items: unknown[];
  spec: RecordListSpec;
  palette: ActivityPalette;
  styles: ActivityStyles;
}) {
  if (!items.length) return spec.empty ? <Text style={styles.empty}>{spec.empty}</Text> : null;
  const body = (
    <View style={styles.paseoList}>
      {items.map((item) => {
        const r = asRecord(item);
        const pill = spec.pill?.(r);
        const trail = spec.trailing?.(r, palette);
        const tColor = spec.titleColor?.(r, palette);
        const fields = spec.fields?.(r);
        return (
          <View key={stableItemKey(item, spec.prefix)} style={styles.paseoListItem}>
            <View style={styles.paseoListItemHeader}>
              <Text
                numberOfLines={spec.titleLines}
                style={
                  tColor
                    ? [styles.paseoListItemTitle, { color: tColor }]
                    : styles.paseoListItemTitle
                }
              >
                {spec.title(r)}
              </Text>
              {pill && <StatusPill value={pill} palette={palette} styles={styles} />}
              {trail?.text && (
                <Text
                  style={
                    trail.color
                      ? [styles.paseoListItemMeta, { color: trail.color }]
                      : styles.paseoListItemMeta
                  }
                >
                  {trail.text}
                </Text>
              )}
              {spec.icon && (
                <Icon
                  name={spec.icon.name}
                  color={palette.categoryColors[spec.icon.color]}
                  size={12}
                />
              )}
            </View>
            {fields && <PaseoFields fields={fields} palette={palette} styles={styles} />}
            {spec.lines?.(r, palette).map((row, i) =>
              row.text || row.keep ? (
                <Text
                  key={i}
                  numberOfLines={row.clamp}
                  selectable={row.selectable}
                  style={
                    row.color
                      ? [styles.paseoListItemMeta, { color: row.color }]
                      : styles.paseoListItemMeta
                  }
                >
                  {row.text}
                </Text>
              ) : null,
            )}
          </View>
        );
      })}
    </View>
  );
  return spec.section ? (
    <Section title={spec.section(items.length)} styles={styles}>
      {body}
    </Section>
  ) : (
    body
  );
}

const LIST_SPECS = {
  modes: {
    prefix: "mode",
    section: () => "Available modes",
    title: (r) => first(r, "Mode", "label", "id"),
    trailing: (r, p) => ({ text: str(r, "id"), color: p.categoryColors.agent }),
    lines: (r) => [l(str(r, "description"))],
  },
  permissions: {
    prefix: "permission",
    empty: "No pending permissions.",
    title: (r) => first(r, "Permission request", "title", "name"),
    pill: (r) => str(r, "kind"),
    lines: (r) => {
      const actions = fieldArray(r, "actions");
      return [
        l(str(r, "description"), { selectable: true }),
        l(
          actions.length
            ? `Actions: ${actions.map((a) => str(asRecord(a), "label") ?? "Action").join(" · ")}`
            : undefined,
        ),
      ];
    },
  },
  agents: {
    prefix: "agent",
    section: (n) => `Agents (${n})`,
    title: (r) => first(r, "Agent", "title", "shortId", "id"),
    titleLines: 1,
    pill: (r) => str(r, "status"),
    lines: (r) => [
      m(joinMeta(str(r, "provider"), str(r, "model")), 1),
      m(first(r, "", "cwd", "id"), 2),
    ],
  },
  workspaces: {
    prefix: "workspace",
    empty: "No workspaces returned.",
    section: (n) => `Workspaces (${n})`,
    title: (r) => first(r, "Workspace", "title", "workspaceId"),
    pill: (r) => str(r, "isolation"),
    lines: (r) => [m(str(r, "cwd"), 2), m(str(r, "workspaceId"))],
  },
  scripts: {
    prefix: "script",
    empty: "No workspace scripts returned.",
    section: (n) => `Scripts (${n})`,
    title: (r) => str(r, "scriptName") ?? "Script",
    pill: (r) => str(r, "lifecycle"),
    lines: (r) => [
      m(joinMeta(str(r, "type"), str(r, "health"), str(r, "port"))),
      m(first(r, "", "proxyUrl", "localProxyUrl"), 1),
    ],
  },
  terminals: {
    prefix: "terminal",
    empty: "No terminals returned.",
    section: (n) => `Terminals (${n})`,
    title: (r) => first(r, "Terminal", "name", "id"),
    icon: { name: "SquareTerminal", color: "shell" },
    lines: (r) => [m(str(r, "cwd"), 2), m(str(r, "id"))],
  },
  schedules: {
    prefix: "schedule",
    empty: "No schedules returned.",
    section: (n) => `Schedules (${n})`,
    title: (r) => first(r, "Schedule", "name", "id"),
    pill: (r) => str(r, "status"),
    lines: (r) => [
      m(str(asRecord(r?.cadence), "expression") ?? str(r, "nextRunAt")),
      m(str(r, "prompt"), 1),
    ],
  },
  runs: {
    prefix: "run",
    empty: "No schedule runs returned.",
    section: (n) => `Runs (${n})`,
    title: (r) => first(r, "Run", "scheduledFor", "id"),
    pill: (r) => str(r, "status"),
    lines: (r, p) => [
      m(joinMeta(str(r, "agentId"), str(r, "workspaceId"))),
      l(str(r, "output"), { selectable: true }),
      l(str(r, "error"), { selectable: true, color: p.statusColors.failed }),
    ],
  },
  providers: {
    prefix: "provider",
    empty: "No providers returned.",
    section: (n) => `Providers (${n})`,
    title: (r) => first(r, "Provider", "label", "id"),
    pill: (r) => str(r, "status"),
    lines: (r) => [m(str(r, "description"), 2), m(str(r, "id"))],
  },
  models: {
    prefix: "model",
    empty: "No models returned.",
    section: (n) => `Models (${n})`,
    title: (r) => first(r, "Model", "label", "id"),
    pill: (r) => (fieldBoolean(r, "isDefault") ? "Default" : undefined),
    lines: (r) => [m(str(r, "id")), l(str(r, "description"))],
  },
  profiles: {
    prefix: "profile",
    empty: "No profiles returned.",
    section: (n) => `Profiles (${n})`,
    title: (r) => first(r, "Profile", "name", "id"),
    fields: (r) =>
      pick(r, ["provider:Provider", "model:Model", "modeId:Mode", "thinkingOptionId:Thinking"]),
    lines: (r) => [l(str(r, "notes"), { selectable: true })],
  },
  features: {
    prefix: "feature",
    section: (n) => `Features (${n})`,
    title: (r) => first(r, "Feature", "label", "id"),
    pill: (r) => (r?.value !== undefined ? scalarText(r.value) : undefined),
    lines: (r) => [m(str(r, "description"))],
  },
  browserTabs: {
    prefix: "tab",
    empty: "No browser tabs returned.",
    section: (n) => `Browser tabs (${n})`,
    title: (r) => str(r, "title") ?? "Untitled page",
    titleLines: 1,
    pill: (r) => (fieldBoolean(r, "isActive") ? "Active" : undefined),
    lines: (r) => [m(str(r, "url"), 1), m(str(r, "browserId"))],
  },
  consoleLogs: {
    prefix: "console",
    section: (n) => `Console (${n})`,
    title: (r) => str(r, "level") ?? "log",
    titleColor: (r, p) => statusColor(str(r, "level") ?? "log", p),
    trailing: (r) => ({ text: str(r, "source") }),
    lines: (r) => [l(str(r, "message"), { selectable: true, keep: true })],
  },
  networkLogs: {
    prefix: "network",
    section: (n) => `Network (${n})`,
    title: (r) => `${str(r, "method") ?? "Request"} ${fieldNumber(r, "status") ?? ""}`,
    titleLines: 1,
    trailing: (r) => ({ text: `${fieldNumber(r, "duration") ?? ""} ms` }),
    lines: (r) => [m(str(r, "url"), 2)],
  },
} as Record<string, RecordListSpec>;
type ListKey = keyof typeof LIST_SPECS;

function AgentSnapshot({
  snapshot,
  palette,
  styles,
}: {
  snapshot: JsonRecord | null;
  palette: ActivityPalette;
  styles: ActivityStyles;
}) {
  if (!snapshot) return <Text style={styles.empty}>No agent snapshot returned.</Text>;
  const capabilities = asRecord(snapshot.capabilities);
  const permissions = fieldArray(snapshot, "pendingPermissions");
  return (
    <Stack styles={styles}>
      <PaseoFields
        fields={[
          ...pick(snapshot, [
            "id:Agent",
            "title:Title",
            "provider:Provider",
            "model:Model",
            "status:Status",
            "cwd:Working directory",
            "workspaceId:Workspace",
            "currentModeId:Mode",
          ]),
          ["Thinking", snapshot.effectiveThinkingOptionId ?? snapshot.thinkingOptionId],
          ["Attention", snapshot.attentionReason],
          ["Last error", snapshot.lastError],
        ]}
        palette={palette}
        styles={styles}
      />
      {typeof snapshot.status === "string" && (
        <StatusPill value={snapshot.status} palette={palette} styles={styles} />
      )}
      {capabilities && (
        <Section title="Capabilities" styles={styles}>
          <View style={styles.paseoChips}>
            {Object.entries(capabilities)
              .filter(([, v]) => v === true)
              .map(([k]) => (
                <View key={k} style={styles.paseoChip}>
                  <Text style={styles.paseoChipText}>{humanizeKey(k)}</Text>
                </View>
              ))}
          </View>
        </Section>
      )}
      <RecordList
        items={fieldArray(snapshot, "availableModes")}
        spec={LIST_SPECS.modes}
        palette={palette}
        styles={styles}
      />
      {permissions.length > 0 && (
        <Section title={`Pending permissions (${permissions.length})`} styles={styles}>
          <RecordList
            items={permissions}
            spec={LIST_SPECS.permissions}
            palette={palette}
            styles={styles}
          />
        </Section>
      )}
    </Stack>
  );
}

function ScheduleSummary({
  schedule,
  palette,
  styles,
}: {
  schedule: JsonRecord | null;
  palette: ActivityPalette;
  styles: ActivityStyles;
}) {
  if (!schedule) return <Text style={styles.empty}>No schedule returned.</Text>;
  const target = asRecord(schedule.target);
  const cfg = asRecord(target?.config);
  const status = str(schedule, "status");
  return (
    <Stack styles={styles}>
      <OutputFields
        result={schedule}
        fields={[
          "id:ID",
          "name:Name",
          "status:Status",
          "nextRunAt:Next run",
          "lastRunAt:Last run",
          "expiresAt:Expires",
          "maxRuns:Maximum runs",
        ]}
        palette={palette}
        styles={styles}
      />
      <PromptBlock text={str(schedule, "prompt")} styles={styles} />
      <Section title="Cadence and target" styles={styles}>
        <PaseoFields
          fields={[
            ["Cadence", asRecord(schedule.cadence)],
            ["Target", target?.type],
            ["Agent", target?.agentId],
            ...pick(cfg, [
              "provider:Provider",
              "model:Model",
              "modeId:Mode",
              "cwd:Working directory",
              "isolation:Isolation",
            ]),
          ]}
          palette={palette}
          styles={styles}
        />
      </Section>
      {status && <StatusPill value={status} palette={palette} styles={styles} />}
    </Stack>
  );
}

/** 统一工具详情描述符：按固定顺序渲染 Hero、Prompt、输入/输出字段、状态、代码块、列表与扩展区。 */
type ToolSpec = {
  hero?: {
    icon: string;
    cat: CategoryKey;
    title: (c: ToolCtx) => string;
    sub?: (c: ToolCtx) => string | undefined;
    status?: boolean;
  };
  prompt?: { key: string; label?: string; compact?: boolean };
  input?: readonly string[] | ((c: ToolCtx) => FieldEntry[]);
  inputTitle?: string;
  fields?: (c: ToolCtx) => FieldEntry[];
  output?: readonly string[];
  action?: true | readonly string[];
  pill?: boolean;
  summary?: "agent" | "schedule";
  code?: Array<{
    from: "input" | "result";
    key: string;
    lang: string;
    label: string;
    lines?: boolean;
    empty?: string;
  }>;
  lists?: Array<{
    spec: ListKey;
    key?: string;
    single?: (c: ToolCtx) => unknown;
    section?: string;
    empty?: string;
  }>;
  note?: string;
  extra?: (c: ToolCtx) => ReactNode;
};

const heroAct = (
  icon: string,
  cat: CategoryKey,
  key: string,
  fb: string,
  fields?: readonly string[],
): ToolSpec => ({
  hero: { icon, cat, title: ({ input }) => str(input, key) ?? fb },
  action: fields ?? true,
});
const schedCreate = (icon: string, fb: string): ToolSpec => ({
  hero: {
    icon,
    cat: "plan",
    title: ({ input }) => str(input, "name") ?? fb,
    sub: ({ input }) => str(input, "cron"),
  },
  prompt: { key: "prompt" },
  inputTitle: "Configuration",
  input: [
    "cron:Cron",
    "timezone:Timezone",
    "provider:Provider",
    "cwd:Working directory",
    "isolation:Isolation",
    "maxRuns:Maximum runs",
    "expiresIn:Expires in",
  ],
  summary: "schedule",
});
const SCRIPT_FIELDS = ["workspaceId:Workspace", "scriptName:Script"];
const SCRIPT_MUT: ToolSpec = {
  input: SCRIPT_FIELDS,
  lists: [
    {
      spec: "scripts",
      section: "Script",
      single: ({ result, rawResult }) => result?.script ?? rawResult,
    },
  ],
};
const SCHED_RUNS: ToolSpec = { summary: "schedule", lists: [{ spec: "runs", key: "runs" }] };

const TOOL_SPECS: Record<string, ToolSpec> = {
  create_agent: {
    hero: {
      icon: "Bot",
      cat: "agent",
      title: ({ input }) => str(input, "title") ?? "New agent",
      sub: ({ input }) => {
        const t = str(asRecord(input?.settings), "thinkingOptionId");
        return joinMeta(
          str(input, "provider"),
          t ? `Thinking option ${t}` : undefined,
          input?.background === true ? "Background" : undefined,
          input?.notifyOnFinish === true ? "Notify on finish" : undefined,
        );
      },
      status: true,
    },
    prompt: { key: "initialPrompt", label: "", compact: true },
    extra: ({ result, palette, styles }) => {
      const id = extractPaseoChildAgentId(result);
      return id ? <ChildAgentTimeline agentId={id} palette={palette} styles={styles} /> : null;
    },
  },
  send_agent_prompt: {
    hero: {
      icon: "Send",
      cat: "agent",
      title: ({ input }) => str(input, "agentId") ?? "Agent",
      sub: ({ input }) => str(input, "sessionMode"),
    },
    prompt: { key: "prompt" },
    inputTitle: "Delivery",
    input: ["background:Background", "notifyOnFinish:Notify on finish"],
    output: ["status:Status", "lastMessage:Last message", "guidance:Guidance"],
    pill: true,
    extra: ({ result, palette, styles }) =>
      result?.permission ? (
        <Section title="Permission" styles={styles}>
          <RecordList
            items={[result.permission]}
            spec={LIST_SPECS.permissions}
            palette={palette}
            styles={styles}
          />
        </Section>
      ) : null,
  },
  get_agent_status: {
    hero: {
      icon: "Activity",
      cat: "agent",
      title: ({ input }) => str(input, "agentId") ?? "Agent status",
    },
    summary: "agent",
  },
  list_agents: {
    input: [
      "cwd:Working directory",
      "statuses:Statuses",
      "sinceHours:Since (hours)",
      "limit:Limit",
      "includeArchived:Include archived",
    ],
    lists: [{ spec: "agents", key: "agents", empty: "No agents returned." }],
  },
  get_agent_activity: {
    fields: ({ input, result }) => [
      ["Agent", input?.agentId],
      ["Limit", input?.limit],
      ["Mode", result?.currentModeId],
      ["Updates", result?.updateCount],
    ],
    code: [{ from: "result", key: "content", lang: "markdown", label: "Activity" }],
  },
  set_agent_mode: {
    hero: {
      icon: "SlidersHorizontal",
      cat: "agent",
      title: ({ input }) => str(input, "modeId") ?? "Set mode",
      sub: ({ input }) => str(input, "agentId"),
    },
    action: ["newMode:New mode"],
  },
  update_agent: {
    input: ["agentId:Agent", "name:Name", "labels:Labels", "settings:Settings"],
    action: true,
  },
  cancel_agent: heroAct("CircleStop", "agent", "agentId", "Agent"),
  archive_agent: heroAct("Archive", "agent", "agentId", "Agent"),
  kill_agent: heroAct("CircleX", "agent", "agentId", "Agent"),
  list_pending_permissions: { lists: [{ spec: "permissions", key: "permissions" }] },
  respond_to_permission: {
    input: ["agentId:Agent", "requestId:Request", "response:Response"],
    action: true,
  },
  create_workspace: {
    hero: {
      icon: "FolderPlus",
      cat: "file",
      title: ({ input }) => str(input, "title") ?? "New workspace",
      sub: ({ input }) => str(input, "isolation"),
    },
    inputTitle: "Configuration",
    input: ({ input }) => [
      ...pick(input, [
        "isolation:Isolation",
        "path:Path",
        "projectId:Project",
        "mode:Mode",
        "worktreeSlug:Worktree",
      ]),
      ["Branch", input?.branchName ?? input?.branch],
      ...pick(input, ["baseBranch:Base branch", "prNumber:Change request", "forge:Forge"]),
    ],
    output: [
      "workspaceId:Workspace",
      "projectId:Project",
      "cwd:Working directory",
      "isolation:Isolation",
      "kind:Kind",
      "title:Title",
    ],
  },
  list_workspaces: { lists: [{ spec: "workspaces", key: "workspaces" }] },
  archive_workspace: heroAct("Archive", "file", "workspaceId", "Workspace", [
    "workspaceId:Workspace",
    "archivedAgentIds:Archived agents",
    "removedDirectory:Removed directory",
  ]),
  rename_workspace: {
    input: ["workspaceId:Workspace", "title:New title"],
    action: ["workspaceId:Workspace", "title:Title"],
  },
  list_workspace_scripts: { input: SCRIPT_FIELDS, lists: [{ spec: "scripts", key: "scripts" }] },
  start_workspace_script: SCRIPT_MUT,
  stop_workspace_script: SCRIPT_MUT,
  list_terminals: {
    input: ["cwd:Working directory", "all:All directories"],
    lists: [{ spec: "terminals", key: "terminals" }],
  },
  create_terminal: {
    input: ["cwd:Working directory", "workspaceId:Workspace", "name:Name"],
    lists: [{ spec: "terminals", section: "Terminal", single: ({ rawResult }) => rawResult }],
  },
  capture_terminal: {
    fields: ({ input, result }) => [
      ...pick(input, [
        "terminalId:Terminal",
        "start:Start",
        "end:End",
        "scrollback:Scrollback",
        "stripAnsi:Strip ANSI",
      ]),
      ["Total lines", result?.totalLines],
    ],
    code: [
      {
        from: "result",
        key: "lines",
        lang: "ansi",
        label: "Captured output",
        lines: true,
        empty: "No terminal output returned.",
      },
    ],
  },
  send_terminal_keys: {
    input: ["terminalId:Terminal", "keys:Keys", "literal:Literal"],
    action: true,
  },
  kill_terminal: heroAct("CircleX", "shell", "terminalId", "Terminal"),
  delete_heartbeat: heroAct("Trash2", "plan", "id", "Schedule"),
  delete_schedule: heroAct("Trash2", "plan", "id", "Schedule"),
  pause_schedule: heroAct("Pause", "plan", "id", "Schedule"),
  resume_schedule: heroAct("Play", "plan", "id", "Schedule"),
  list_schedules: { lists: [{ spec: "schedules", key: "schedules" }] },
  schedule_logs: { lists: [{ spec: "runs", key: "runs" }] },
  inspect_schedule: SCHED_RUNS,
  run_schedule_once: SCHED_RUNS,
  create_schedule: schedCreate("CalendarClock", "New schedule"),
  create_heartbeat: schedCreate("HeartPulse", "New heartbeat"),
  update_schedule: {
    input: [
      "id:Schedule",
      "name:Name",
      "prompt:Prompt",
      "cron:Cron",
      "timezone:Timezone",
      "provider:Provider",
      "model:Model",
      "mode:Mode",
      "cwd:Working directory",
      "maxRuns:Maximum runs",
      "expiresIn:Expires in",
      "clearExpires:Clear expiry",
    ],
    summary: "schedule",
  },
  list_providers: { lists: [{ spec: "providers", key: "providers" }] },
  list_models: {
    hero: {
      icon: "Cpu",
      cat: "agent",
      title: ({ input, result }) => str(result, "provider") ?? str(input, "provider") ?? "Models",
    },
    lists: [{ spec: "models", key: "models" }],
  },
  list_profiles: { lists: [{ spec: "profiles", key: "profiles" }] },
  inspect_provider: {
    hero: {
      icon: "ScanSearch",
      cat: "agent",
      title: ({ input, result }) =>
        str(result, "label") ?? str(result, "provider") ?? str(input, "provider") ?? "Provider",
      sub: ({ result }) => str(result, "description"),
    },
    fields: ({ input, result }) => [
      ["Provider", result?.provider ?? input?.provider],
      ["Status", result?.status],
      ["Enabled", result?.enabled],
      ["Selected model", result?.selectedModel],
    ],
    pill: true,
    lists: [
      { spec: "modes", key: "modes" },
      { spec: "features", key: "features" },
    ],
  },
  speak: {
    hero: { icon: "MicVocal", cat: "communication", title: () => "Speak" },
    prompt: { key: "text", label: "Message" },
    action: true,
  },
  browser_list_tabs: { lists: [{ spec: "browserTabs", key: "tabs" }] },
  browser_new_tab: {
    hero: {
      icon: "Globe2",
      cat: "search",
      title: ({ input, result }) => str(result, "url") ?? str(input, "url") ?? "New browser tab",
      sub: ({ result }) => str(result, "browserId"),
    },
    fields: ({ result }) =>
      pick(result, ["browserId:Browser tab", "workspaceId:Workspace", "url:URL"]),
  },
  browser_snapshot: {
    fields: ({ result }) =>
      pick(result, [
        "browserId:Browser tab",
        "url:URL",
        "title:Title",
        "format:Format",
        "truncated:Truncated",
        "stats:Statistics",
      ]),
    code: [{ from: "result", key: "snapshot", lang: "yaml", label: "Page snapshot" }],
  },
  browser_screenshot: {
    fields: ({ input, result }) => [
      ...pick(result, [
        "browserId:Browser tab",
        "mimeType:MIME type",
        "width:Width",
        "height:Height",
      ]),
      ["Full page", input?.fullPage],
    ],
    note: "Screenshot data is available to the host as an image attachment.",
  },
  browser_logs: {
    fields: ({ input, result }) => [
      ["Browser tab", result?.browserId],
      ["Maximum entries", input?.maxEntries],
    ],
    extra: ({ result, palette, styles }) => (
      <Stack styles={styles}>
        <RecordList
          items={fieldArray(result, "console")}
          spec={LIST_SPECS.consoleLogs}
          palette={palette}
          styles={styles}
        />
        <RecordList
          items={fieldArray(result, "network")}
          spec={LIST_SPECS.networkLogs}
          palette={palette}
          styles={styles}
        />
      </Stack>
    ),
  },
  browser_evaluate: {
    fields: ({ input, result }) => [
      ["Browser tab", result?.browserId],
      ["Element", input?.ref],
    ],
    code: [
      { from: "input", key: "function", lang: "javascript", label: "Function" },
      { from: "result", key: "resultJson", lang: "json", label: "Result" },
    ],
  },
};

function renderSpec(spec: ToolSpec, ctx: ToolCtx) {
  const { input, result, theme, palette, styles } = ctx;
  const status = str(result, "status");
  const inputFields = spec.input
    ? typeof spec.input === "function"
      ? spec.input(ctx)
      : pick(input, spec.input)
    : null;
  return (
    <Stack styles={styles}>
      {spec.hero && (
        <PaseoHero
          icon={spec.hero.icon}
          title={spec.hero.title(ctx)}
          subtitle={spec.hero.sub?.(ctx)}
          status={spec.hero.status ? status : undefined}
          palette={spec.hero.status ? palette : undefined}
          color={palette.categoryColors[spec.hero.cat]}
          styles={styles}
        />
      )}
      {spec.prompt && (
        <PromptBlock
          text={str(input, spec.prompt.key)}
          label={spec.prompt.label}
          compact={spec.prompt.compact}
          styles={styles}
        />
      )}
      {inputFields &&
        (spec.inputTitle ? (
          <Section title={spec.inputTitle} styles={styles}>
            <PaseoFields fields={inputFields} palette={palette} styles={styles} />
          </Section>
        ) : (
          <PaseoFields fields={inputFields} palette={palette} styles={styles} />
        ))}
      {spec.fields && <PaseoFields fields={spec.fields(ctx)} palette={palette} styles={styles} />}
      {spec.output && (
        <OutputFields result={result} fields={spec.output} palette={palette} styles={styles} />
      )}
      {spec.pill && status && <StatusPill value={status} palette={palette} styles={styles} />}
      {spec.action && (
        <ActionResult
          result={result}
          fields={Array.isArray(spec.action) ? spec.action : undefined}
          palette={palette}
          styles={styles}
        />
      )}
      {spec.summary === "agent" && (
        <AgentSnapshot
          snapshot={asRecord(result?.snapshot) ?? result}
          palette={palette}
          styles={styles}
        />
      )}
      {spec.summary === "schedule" && (
        <ScheduleSummary schedule={result} palette={palette} styles={styles} />
      )}
      {spec.code?.map((b) => {
        const src = b.from === "input" ? input : result;
        const text = b.lines ? fieldArray(src, b.key).map(scalarText).join("\n") : str(src, b.key);
        return text ? (
          <PaseoCodeBlock
            key={b.key}
            code={text}
            language={b.lang}
            label={b.label}
            theme={theme}
            styles={styles}
          />
        ) : b.empty ? (
          <Text key={b.key} style={styles.empty}>
            {b.empty}
          </Text>
        ) : null;
      })}
      {spec.lists?.map((entry, i) => {
        const items = entry.single ? [entry.single(ctx)] : fieldArray(result, entry.key!);
        const ls = LIST_SPECS[entry.spec];
        if (entry.empty) {
          return (
            <Section key={i} title={ls.section!(items.length)} styles={styles}>
              {items.length ? (
                <RecordList
                  items={items}
                  spec={{ ...ls, section: undefined }}
                  palette={palette}
                  styles={styles}
                />
              ) : (
                <Text style={styles.empty}>{entry.empty}</Text>
              )}
            </Section>
          );
        }
        const node = <RecordList items={items} spec={ls} palette={palette} styles={styles} />;
        return entry.section ? (
          <Section key={i} title={entry.section} styles={styles}>
            {node}
          </Section>
        ) : (
          <React.Fragment key={i}>{node}</React.Fragment>
        );
      })}
      {spec.note && <Text style={styles.mutedText}>{spec.note}</Text>}
      {spec.extra?.(ctx)}
    </Stack>
  );
}

const BROWSER_LABELS: Record<string, string> = {
  browserId: "Browser tab",
  ref: "Element",
  sourceRef: "Source element",
  targetRef: "Target element",
  url: "URL",
  value: "Value",
  text: "Text",
  key: "Key",
  button: "Button",
  doubleClick: "Double click",
  modifiers: "Modifiers",
  filePaths: "Files",
  fullPage: "Full page",
  maxEntries: "Maximum entries",
  timeoutMs: "Timeout",
  deltaX: "Horizontal delta",
  deltaY: "Vertical delta",
  width: "Width",
  height: "Height",
  function: "Function",
};
const BROWSER_EXCLUDED = new Set([
  "command",
  "browserId",
  "snapshot",
  "console",
  "network",
  "resultJson",
]);

function renderBrowser(ctx: ToolCtx) {
  const { leaf, input, output, result, palette, styles } = ctx;
  const br = result?.ok === true ? asRecord(result.result) : result;
  const fail = output?.ok === false ? output : result?.ok === false ? result : null;
  if (fail) {
    const err = asRecord(fail.error);
    return (
      <Stack styles={styles}>
        <PaseoFields
          fields={[
            ["Browser tab", input?.browserId],
            ["Error", err?.message],
            ["Retryable", err?.retryable],
          ]}
          palette={palette}
          styles={styles}
        />
        <StatusPill value="Failed" palette={palette} styles={styles} />
      </Stack>
    );
  }
  const spec = TOOL_SPECS[leaf];
  if (spec) return renderSpec(spec, { ...ctx, result: br });
  return (
    <Stack styles={styles}>
      <PaseoFields
        fields={
          input
            ? Object.entries(input)
                .filter(([k, v]) => v !== undefined && k !== "browserId")
                .map(([k, v]) => [BROWSER_LABELS[k] ?? humanizeKey(k), v])
            : []
        }
        palette={palette}
        styles={styles}
      />
      <PaseoFields
        fields={
          br
            ? Object.entries(br)
                .filter(([k, v]) => v !== undefined && !BROWSER_EXCLUDED.has(k))
                .map(([k, v]) => [humanizeKey(k), v])
            : []
        }
        palette={palette}
        styles={styles}
      />
    </Stack>
  );
}

export function PaseoToolDetail({ toolName, input, output, theme, palette, styles }: PaseoProps) {
  const leaf = paseoToolLeafName(toolName);
  if (!leaf) return null;
  const rawResult = paseoToolResult(output);
  const result = asRecord(rawResult);
  if (result?.ok === false) {
    const err = asRecord(result.error);
    return (
      <Stack styles={styles}>
        <StatusPill value="Failed" palette={palette} styles={styles} />
        <PaseoFields
          fields={[
            ["Code", err?.code],
            ["Error", err?.message ?? result.error],
            ["Retryable", err?.retryable],
          ]}
          palette={palette}
          styles={styles}
        />
      </Stack>
    );
  }
  const ctx: ToolCtx = {
    leaf,
    input: asRecord(input),
    output: asRecord(output),
    result,
    rawResult,
    theme,
    palette,
    styles,
  };
  if (leaf.startsWith("browser_")) return renderBrowser(ctx);
  const spec = TOOL_SPECS[leaf];
  if (spec) return renderSpec(spec, ctx);
  return (
    <Stack styles={styles}>
      <Section title="Input" styles={styles}>
        <PaseoFieldValue value={input} palette={palette} styles={styles} />
      </Section>
      <Section title="Result" styles={styles}>
        <PaseoFieldValue value={rawResult} palette={palette} styles={styles} />
      </Section>
    </Stack>
  );
}
