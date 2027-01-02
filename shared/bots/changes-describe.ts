import type { z } from "zod";
import type { AppInputValue, BotFieldValues, Change, CreateBot, UpdateBot } from "./changes-schema";
import { describeSchedule, type ScheduleInput, scheduleFrom } from "./routines";
import { BOT_TEMPLATES } from "./templates";

// 变更提案卡片展示专用：只包含文案格式化与风险提示，不拉入服务端 applyChanges / setupOverview 逻辑。

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}

const list = (items: readonly string[]) => items.join(", ");

function appText(entry: AppInputValue): string {
  const tools =
    !entry.tools || entry.tools === "all"
      ? ""
      : entry.tools === "read"
        ? " (read-only tools)"
        : ` (${list(entry.tools)})`;
  return `${entry.app}${tools}${entry.account ? " with one account" : ""}`;
}

function agentText(fields: BotFieldValues): string[] {
  const parts: string[] = [];
  if (fields.provider !== undefined) parts.push(`provider ${fields.provider}`);
  if (fields.model !== undefined)
    parts.push(fields.model ? `model ${fields.model}` : "the default model");
  if (fields.mode !== undefined)
    parts.push(fields.mode ? `approval mode ${fields.mode}` : "the default approval mode");
  if (fields.thinking !== undefined)
    parts.push(fields.thinking ? `thinking ${fields.thinking}` : "default thinking");
  return parts;
}

function proposedPermissions(change: z.infer<typeof CreateBot> | z.infer<typeof UpdateBot>) {
  const template =
    change.type === "create_bot"
      ? BOT_TEMPLATES.find((entry) => entry.id === change.role)
      : undefined;
  return {
    fleet_admin: change.fleet_admin ?? template?.fleetAdmin,
    contact_bots: change.contact_bots ?? template?.contactBots,
  };
}

function fieldsText(fields: BotFieldValues): string[] {
  const parts: string[] = [];
  if (fields.title !== undefined) parts.push(`title "${oneLine(fields.title)}"`);
  if (fields.description !== undefined) parts.push("a new blurb");
  if (fields.instructions !== undefined) parts.push("new instructions");
  parts.push(...agentText(fields));
  if (fields.contact_bots !== undefined)
    parts.push(
      {
        ask: "asks before contacting other bots",
        allow: "contacts other bots freely",
        off: "doesn't contact other bots",
      }[fields.contact_bots],
    );
  if (fields.avatar)
    parts.push(
      fields.avatar.image_url
        ? "a picture"
        : fields.avatar.image_url === null
          ? "the pixel face back"
          : "a different face",
    );
  if (fields.working_folder !== undefined)
    parts.push(
      fields.working_folder ? `working folder ${fields.working_folder}` : "its own working folder",
    );
  if (fields.pinned !== undefined) parts.push(fields.pinned ? "pinned" : "unpinned");
  if (fields.fleet_admin !== undefined)
    parts.push(
      fields.fleet_admin
        ? "fleet admin (manages projects on every host)"
        : "no longer a fleet admin",
    );
  return parts;
}

function scheduleText(input: z.infer<typeof ScheduleInput>): string {
  try {
    return describeSchedule(scheduleFrom(input, new Date()));
  } catch {
    return input.type;
  }
}

/** One Markdown line for the card, as the user reads the change. */
export function describeChange(change: Change): string {
  switch (change.type) {
    case "create_bot": {
      const parts = [
        ...(change.role
          ? [
              `starts as ${BOT_TEMPLATES.find((template) => template.id === change.role)?.title ?? change.role}`,
            ]
          : []),
        ...fieldsText({ ...change, ...proposedPermissions(change) }),
        ...(change.skills?.length ? [`skills ${list(change.skills)}`] : []),
        ...(change.mcp_servers?.length ? [`MCP servers ${list(change.mcp_servers)}`] : []),
        ...(change.apps?.length ? [`apps ${list(change.apps.map(appText))}`] : []),
        ...(change.playbooks?.length
          ? [`playbooks ${list(change.playbooks.map((playbook) => playbook.name))}`]
          : []),
      ];
      return `**New bot ${oneLine(change.name)}**${parts.length ? `: ${parts.join("; ")}` : ""}`;
    }
    case "update_bot": {
      const parts = [
        ...(change.name !== undefined ? [`renamed to ${oneLine(change.name)}`] : []),
        ...fieldsText(change),
        ...(change.archived !== undefined ? [change.archived ? "archived" : "unarchived"] : []),
        ...(change.add_skills?.length ? [`turns on skills ${list(change.add_skills)}`] : []),
        ...(change.remove_skills?.length ? [`turns off skills ${list(change.remove_skills)}`] : []),
        ...(change.add_mcp_servers?.length
          ? [`turns on MCP servers ${list(change.add_mcp_servers)}`]
          : []),
        ...(change.remove_mcp_servers?.length
          ? [`turns off MCP servers ${list(change.remove_mcp_servers)}`]
          : []),
        ...(change.add_apps?.length ? [`may use ${list(change.add_apps.map(appText))}`] : []),
        ...(change.remove_apps?.length ? [`no longer uses ${list(change.remove_apps)}`] : []),
        ...(change.allow_tools?.length ? [`uses ${list(change.allow_tools)} without asking`] : []),
        ...(change.disallow_tools?.length
          ? [`asks again before ${list(change.disallow_tools)}`]
          : []),
        ...(change.add_playbooks?.length
          ? [`playbooks ${list(change.add_playbooks.map((playbook) => playbook.name))}`]
          : []),
        ...(change.remove_playbooks?.length
          ? [`removes playbooks ${list(change.remove_playbooks)}`]
          : []),
      ];
      return `**${change.bot}**: ${parts.join("; ") || "no changes"}`;
    }
    case "delete_bot":
      return `**Delete bot ${change.bot}**; its chats stay in Paseo's history, and its folder, memory history and chat archive stay on this computer`;
    case "add_routine":
      return `**${change.bot}**: new routine "${change.name}", ${scheduleText(change.schedule)}`;
    case "update_routine": {
      const parts = [
        ...(change.name !== undefined ? [`renamed to "${change.name}"`] : []),
        ...(change.instructions !== undefined ? ["new instructions"] : []),
        ...(change.schedule ? [scheduleText(change.schedule)] : []),
        ...(change.enabled !== undefined ? [change.enabled ? "resumed" : "paused"] : []),
      ];
      return `**${change.bot}**: routine "${change.routine}" ${parts.join("; ") || "unchanged"}`;
    }
    case "delete_routine":
      return `**${change.bot}**: delete routine "${change.routine}"`;
    case "create_team": {
      const members = (change.members ?? []).filter((member) => member !== change.lead);
      const parts = [
        ...(change.lead ? [`led by ${change.lead}`] : []),
        ...(members.length ? [`with ${list(members)}`] : []),
        ...(change.instructions?.trim() ? ["shared instructions"] : []),
      ];
      return `**New team ${oneLine(change.name)}**${parts.length ? `: ${parts.join("; ")}` : ""}`;
    }
    case "update_team": {
      const parts = [
        ...(change.name !== undefined ? [`renamed to ${oneLine(change.name)}`] : []),
        ...(change.lead !== undefined
          ? [change.lead ? `led by ${change.lead}` : "no Chief of Staff"]
          : []),
        ...(change.add_members?.length ? [`adds ${list(change.add_members)}`] : []),
        ...(change.remove_members?.length ? [`removes ${list(change.remove_members)}`] : []),
        ...(change.instructions !== undefined ? ["new shared instructions"] : []),
        ...(change.logo ? ["a new logo"] : []),
      ];
      return `**Team ${change.team}**: ${parts.join("; ") || "no changes"}`;
    }
    case "delete_team":
      return `**Delete team ${change.team}**; its bots stay, without a team`;
    case "set_skill":
      return `**Skill ${change.skill}**: ${change.enabled ? "on" : "off"} for every bot that uses it`;
    case "add_mcp_server":
      return `**New MCP server ${change.name}**: ${change.command ? `runs \`${[change.command, ...(change.args ?? [])].join(" ")}\`` : `connects to ${change.url}`}; off until it passes a test in Skills & Tools`;
    case "set_mcp_server":
      return `**MCP server ${change.server}**: ${change.enabled ? "on" : "off"}`;
    case "remove_mcp_server":
      return `**Remove MCP server ${change.server}** from Skills & Tools and every bot`;
    case "set_defaults": {
      const parts = [
        ...agentText(change),
        ...(change.contact_bots ? [`contact other bots: ${change.contact_bots}`] : []),
      ];
      return `**New bots start with** ${parts.join("; ") || "the same defaults"}`;
    }
    case "save_preset":
      return `**Save ${change.bot} as a preset**`;
    case "delete_preset":
      return `**Delete preset ${change.preset}**`;
  }
}

/** What deserves a second look before applying: more access, and anything deleted. */
export function changeWarnings(changes: readonly Change[]): string[] {
  const warnings: string[] = [];
  for (const change of changes) {
    const who = change.type === "create_bot" ? change.name : "bot" in change ? change.bot : "";
    if ((change.type === "create_bot" || change.type === "update_bot") && change.mode)
      warnings.push(`${who} runs in approval mode "${change.mode}".`);
    if (change.type === "create_bot" || change.type === "update_bot") {
      const permissions = proposedPermissions(change);
      if (permissions.fleet_admin)
        warnings.push(
          `${who} becomes a fleet admin and may create projects and workspaces on every host and manage links for other bots.`,
        );
      if (permissions.contact_bots === "allow")
        warnings.push(`${who} may ask other bots without asking you.`);
    }
    if (change.type === "update_bot" && change.allow_tools?.length)
      warnings.push(`${who} may use ${list(change.allow_tools)} without asking you.`);
    const apps =
      change.type === "create_bot"
        ? change.apps
        : change.type === "update_bot"
          ? change.add_apps
          : undefined;
    if (apps?.length)
      warnings.push(
        `${who} may use ${list(apps.map((entry) => entry.app))} with your connected accounts.`,
      );
    if ((change.type === "create_bot" || change.type === "update_bot") && change.working_folder)
      warnings.push(`${who} works in ${change.working_folder}.`);
    if (change.type === "add_mcp_server" && change.command)
      warnings.push(`The ${change.name} MCP server runs a program on this computer once it's on.`);
    if (change.type === "delete_bot") warnings.push(`Deletes the bot ${change.bot}.`);
    if (change.type === "delete_team") warnings.push(`Deletes the team ${change.team}.`);
    if (change.type === "remove_mcp_server")
      warnings.push(`Removes the MCP server ${change.server}.`);
  }
  return warnings;
}
