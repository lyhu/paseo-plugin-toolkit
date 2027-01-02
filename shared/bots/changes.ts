import type { z } from "zod";
import { randomSeed } from "./avatar";
import {
  DEFAULT_BOT_DEFAULTS,
  EMPTY_LIBRARY,
  newGroupId,
  newPlaybookId,
  newRoutineId,
  presetFromBot,
  pushHistory,
  RESERVED_MCP_NAMES,
  type Bot,
  type BotAvatar,
  type BotDefaults,
  type BotGroup,
  type BotSettingsValues,
  type Library,
  type McpServerConfig,
  type TeamLogo,
} from "./bot";
import {
  APP_SLUG,
  type AppInputValue,
  type AvatarInput,
  type BotFieldValues,
  type Change,
  ChangeSchema,
  ChangesSchema,
  IMAGE_URL,
  type LogoInput,
  type PlaybookInput,
  TOOL_GRANT,
} from "./changes-schema";
import { changeWarnings, describeChange } from "./changes-describe";
import { saveTeam, teamLogoOf, withoutBot } from "./groups";
import { addMcpServers, forgetItem, mcpServerTested, setBotUses } from "./library";
import { describeSchedule, scheduleFrom } from "./routines";
import { BOT_TEMPLATES, newBot } from "./templates";

export { ChangeSchema, ChangesSchema, changeWarnings, describeChange, type Change };

// Changes a bot proposes to the setup (bots, teams, the library, defaults and
// presets) with propose_changes. They wait on a card in its chat, and the app
// applies them all at once when the user presses Apply. Nothing here writes
// anything: `applyChanges` returns the new settings, and throws a message the
// bot can act on when a change doesn't fit the setup.

const list = (items: readonly string[]) => items.join(", ");

// ---------------------------------------------------------------- lookups

/** A provider as get_setup lists it: its models (with their thinking options) and approval modes. */
export interface ProviderInfo {
  id: string;
  models: { id: string; label: string; isDefault: boolean; thinking: string[] }[];
  modes: { id: string; label: string }[];
  defaultModeId: string | null;
}

/** A connected app account, for resolving `account` names. */
export interface AppAccountInfo {
  id: string;
  slug: string;
  names: string[];
}

/** Paseo's provider snapshot entry, as far as changes need it. */
interface ProviderEntry {
  provider: string;
  enabled: boolean;
  status: string;
  models?: readonly {
    id: string;
    label: string;
    isDefault?: boolean;
    isSelectable?: boolean;
    thinkingOptions?: readonly { id: string }[];
  }[];
  modes?: readonly { id: string; label: string }[];
  defaultModeId?: string | null;
}

/** The enabled providers from Paseo's provider snapshot. */
export function providerInfo(entries: readonly ProviderEntry[]): ProviderInfo[] {
  return entries
    .filter((entry) => entry.enabled)
    .map((entry) => ({
      id: entry.provider,
      models: (entry.models ?? [])
        .filter((model) => model.isSelectable !== false)
        .map((model) => ({
          id: model.id,
          label: model.label,
          isDefault: !!model.isDefault,
          thinking: (model.thinkingOptions ?? []).map((option) => option.id),
        })),
      modes: (entry.modes ?? []).map((mode) => ({ id: mode.id, label: mode.label })),
      defaultModeId: entry.defaultModeId ?? null,
    }));
}

/** The provider a new bot gets when nothing names one: Claude when it's ready, else the first ready one. */
export function readyProvider(entries: readonly ProviderEntry[]): string {
  const ready = entries.filter((entry) => entry.enabled && entry.status === "ready");
  return (ready.find((entry) => entry.provider === "claude") ?? ready[0])?.provider ?? "";
}

export interface ApplyContext {
  now: string;
  /** Provider for new bots when neither the change nor the defaults name one. */
  provider: string;
  /** Checks provider, model, mode and thinking ids when known. */
  providers?: readonly ProviderInfo[] | null;
  /** Resolves app account names when known. */
  accounts?: readonly AppAccountInfo[] | null;
}

function byRef<T>(
  items: readonly T[],
  ref: string,
  id: (item: T) => string,
  name: (item: T) => string,
  what: string,
): T {
  const wanted = ref.trim();
  const exact = items.find((item) => id(item) === wanted);
  if (exact) return exact;
  const key = wanted.toLowerCase();
  const named = items.filter((item) => name(item).trim().toLowerCase() === key);
  if (named.length === 1) return named[0]!;
  if (named.length > 1)
    throw new Error(`${named.length} ${what}s are called "${wanted}". Use the id.`);
  const known = items.map(name).filter(Boolean);
  throw new Error(
    `There's no ${what} called "${wanted}".${known.length ? ` There are: ${known.slice(0, 30).join(", ")}.` : ""}`,
  );
}

const findBot = (values: BotSettingsValues, ref: string) =>
  byRef(
    values.bots,
    ref,
    (bot) => bot.id,
    (bot) => bot.name,
    "bot",
  );
/**
 * 一组变更会删除哪些 Bot，按应用前的设置解析引用。
 * 解析不到的引用直接跳过（例如同一提案里新建又删除的 Bot），应用时会由 applyChanges 报错。
 */
export function botsDeletedBy(values: BotSettingsValues, changes: readonly Change[]): Bot[] {
  const found = new Map<string, Bot>();
  for (const change of changes) {
    if (change.type !== "delete_bot") continue;
    try {
      const bot = findBot(values, change.bot);
      found.set(bot.id, bot);
    } catch {
      // 引用无效时不提供清理，交给应用阶段报告。
    }
  }
  return [...found.values()];
}
const findTeam = (values: BotSettingsValues, ref: string) =>
  byRef(
    values.groups ?? [],
    ref,
    (group) => group.id,
    (group) => group.name,
    "team",
  );
const findSkill = (library: Library, ref: string) =>
  byRef(
    library.skills,
    ref,
    (skill) => skill.id,
    (skill) => skill.id,
    "skill",
  );
const findServer = (library: Library, ref: string) =>
  byRef(
    library.mcpServers,
    ref,
    (server) => server.id,
    (server) => server.name,
    "MCP server",
  );

function checkAgent(
  context: ApplyContext,
  fields: {
    provider: string;
    model: string | null;
    modeId: string | null;
    thinkingOptionId: string | null;
  },
): void {
  const providers = context.providers;
  if (!providers || !fields.provider) return;
  const provider = providers.find((entry) => entry.id === fields.provider);
  if (!provider)
    throw new Error(
      `There's no provider "${fields.provider}". Use one of: ${providers.map((entry) => entry.id).join(", ")}.`,
    );
  const model = fields.model ? provider.models.find((entry) => entry.id === fields.model) : null;
  if (fields.model && !model)
    throw new Error(
      `${provider.id} has no model "${fields.model}". Use one of: ${provider.models.map((entry) => entry.id).join(", ")}.`,
    );
  if (fields.modeId && !provider.modes.some((mode) => mode.id === fields.modeId)) {
    throw new Error(
      `${provider.id} has no mode "${fields.modeId}". Use one of: ${provider.modes.map((mode) => mode.id).join(", ") || "none"}.`,
    );
  }
  const thinking = (model ?? provider.models.find((entry) => entry.isDefault))?.thinking ?? [];
  if (fields.thinkingOptionId && !thinking.includes(fields.thinkingOptionId)) {
    throw new Error(
      `That model has no thinking option "${fields.thinkingOptionId}". Use one of: ${thinking.join(", ") || "none"}.`,
    );
  }
}

function imageUrl(value: string | null): string | null {
  if (value !== null && !IMAGE_URL.test(value.trim()))
    throw new Error("A picture needs an https:// or data:image URL.");
  return value?.trim() ?? null;
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}

// ---------------------------------------------------------------- bots

function withAvatar(avatar: BotAvatar, input: z.infer<typeof AvatarInput> | undefined): BotAvatar {
  if (!input) return avatar;
  return {
    seed: input.new_face ? randomSeed() : avatar.seed,
    palette: input.colour !== undefined ? input.colour : avatar.palette,
    shape: input.shape ?? avatar.shape,
    imageUrl:
      input.image_url !== undefined
        ? imageUrl(input.image_url)
        : input.new_face
          ? null
          : avatar.imageUrl,
  };
}

function withAgent(bot: Bot, fields: BotFieldValues, context: ApplyContext): Bot {
  const provider = fields.provider ?? bot.provider;
  const switched = provider !== bot.provider;
  // A model, mode or thinking level belongs to the provider it was picked for.
  const defaultMode =
    context.providers?.find((entry) => entry.id === provider)?.defaultModeId ?? null;
  const next = {
    ...bot,
    provider,
    model: fields.model !== undefined ? fields.model : switched ? null : bot.model,
    modeId: fields.mode !== undefined ? fields.mode : switched ? defaultMode : bot.modeId,
    thinkingOptionId:
      fields.thinking !== undefined ? fields.thinking : switched ? null : bot.thinkingOptionId,
  };
  if (
    fields.provider !== undefined ||
    fields.model !== undefined ||
    fields.mode !== undefined ||
    fields.thinking !== undefined
  )
    checkAgent(context, next);
  return next;
}

function withFields(bot: Bot, fields: BotFieldValues, context: ApplyContext): Bot {
  const next: Bot = withAgent(
    { ...bot, avatar: withAvatar(bot.avatar, fields.avatar) },
    fields,
    context,
  );
  if (fields.title !== undefined) next.title = oneLine(fields.title);
  if (fields.description !== undefined) next.description = fields.description.trim();
  if (fields.instructions !== undefined) next.soul = fields.instructions.trim();
  if (fields.contact_bots !== undefined) next.contactBots = fields.contact_bots;
  if (fields.working_folder !== undefined) {
    const folder = fields.working_folder?.trim() || null;
    if (folder && !folder.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(folder))
      throw new Error("A working folder needs an absolute path.");
    next.cwd = folder;
  }
  if (fields.pinned !== undefined) next.pinned = fields.pinned;
  if (fields.fleet_admin !== undefined) {
    if (fields.fleet_admin) next.fleetAdmin = true;
    else delete next.fleetAdmin;
  }
  return next;
}

function withLibraryItems(
  bot: Bot,
  library: Library,
  kind: "skill" | "mcp",
  add: readonly string[] = [],
  remove: readonly string[] = [],
): Bot {
  let next = bot;
  const id = (ref: string) =>
    kind === "skill" ? findSkill(library, ref).id : findServer(library, ref).id;
  for (const ref of add) next = setBotUses(next, kind, id(ref), true);
  for (const ref of remove) next = setBotUses(next, kind, id(ref), false);
  return next;
}

function withApps(
  bot: Bot,
  add: readonly AppInputValue[] = [],
  remove: readonly string[] = [],
  context: ApplyContext,
): Bot {
  const apps = [...bot.apps];
  const appRules = { ...bot.appRules };
  for (const entry of add) {
    const slug = entry.app.trim().toLowerCase();
    if (!APP_SLUG.test(slug)) throw new Error(`"${entry.app}" isn't an app slug, like gmail.`);
    if (!apps.includes(slug)) apps.push(slug);
    const account = entry.account ? accountId(slug, entry.account, context) : null;
    const tools = entry.tools ?? "all";
    if (tools === "all" && !account) delete appRules[slug];
    else appRules[slug] = { tools, account };
  }
  for (const ref of remove) {
    const slug = ref.trim().toLowerCase();
    const index = apps.indexOf(slug);
    if (index === -1) throw new Error(`${bot.name} doesn't use ${ref}.`);
    apps.splice(index, 1);
    delete appRules[slug];
  }
  return { ...bot, apps, appRules };
}

function accountId(slug: string, ref: string, context: ApplyContext): string {
  const accounts = context.accounts;
  // Proposals store the id once the host resolved it.
  if (!accounts) return ref;
  const mine = accounts.filter((account) => account.slug === slug);
  const key = ref.trim().toLowerCase();
  const found =
    mine.find((account) => account.id === ref.trim()) ??
    mine.find((account) => account.names.some((name) => name.toLowerCase() === key));
  if (!found)
    throw new Error(
      mine.length
        ? `${slug} has no account called "${ref}". Its accounts: ${mine.flatMap((account) => account.names.slice(0, 1)).join(", ")}.`
        : `${slug} isn't connected yet.`,
    );
  return found.id;
}

function withGrants(
  bot: Bot,
  allow: readonly string[] = [],
  disallow: readonly string[] = [],
): Bot {
  const grants = new Set(bot.alwaysAllow);
  for (const grant of allow) {
    if (!TOOL_GRANT.test(grant.trim()))
      throw new Error(`"${grant}" isn't a tool as "server/tool".`);
    grants.add(grant.trim());
  }
  for (const grant of disallow) grants.delete(grant.trim());
  return { ...bot, alwaysAllow: [...grants] };
}

function withPlaybooks(
  bot: Bot,
  add: readonly z.infer<typeof PlaybookInput>[] = [],
  remove: readonly string[] = [],
): Bot {
  let playbooks = [...bot.playbooks];
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  for (const ref of remove) {
    if (!playbooks.some((playbook) => same(playbook.name, ref)))
      throw new Error(`${bot.name} has no playbook called "${ref}".`);
    playbooks = playbooks.filter((playbook) => !same(playbook.name, ref));
  }
  for (const input of add) {
    const existing = playbooks.find((playbook) => same(playbook.name, input.name));
    const playbook = {
      id: existing?.id ?? newPlaybookId(),
      name: input.name.trim(),
      triggers: [...new Set(input.triggers.map((trigger) => trigger.trim()).filter(Boolean))],
      instructions: input.instructions.trim(),
    };
    playbooks = existing
      ? playbooks.map((entry) => (entry === existing ? playbook : entry))
      : [...playbooks, playbook];
  }
  return { ...bot, playbooks };
}

function withBot(values: BotSettingsValues, bot: Bot, context: ApplyContext): BotSettingsValues {
  const previous = values.bots.find((entry) => entry.id === bot.id);
  const updated = { ...bot, updatedAt: context.now };
  return {
    ...values,
    bots: previous
      ? values.bots.map((entry) => (entry.id === bot.id ? updated : entry))
      : [...values.bots, updated],
    // Edits can be undone from the bot's History, as the user's own edits can.
    history: previous
      ? pushHistory(values.history, previous, new Date(context.now))
      : values.history,
  };
}

function uniqueBotName(values: BotSettingsValues, name: string, except?: string): string {
  const trimmed = oneLine(name);
  if (
    values.bots.some(
      (bot) => bot.id !== except && bot.name.trim().toLowerCase() === trimmed.toLowerCase(),
    )
  )
    throw new Error(`There's already a bot called "${trimmed}".`);
  return trimmed;
}

// ---------------------------------------------------------------- teams

function withLogo(logo: TeamLogo, input: z.infer<typeof LogoInput> | undefined): TeamLogo {
  if (!input) return logo;
  return {
    seed: input.new_logo ? randomSeed() : logo.seed,
    palette: input.colour !== undefined ? input.colour : logo.palette,
    imageUrl:
      input.image_url !== undefined
        ? imageUrl(input.image_url)
        : input.new_logo
          ? null
          : logo.imageUrl,
  };
}

function teamMembers(group: BotGroup | null): string[] {
  return group ? [...new Set([...(group.leadId ? [group.leadId] : []), ...group.memberIds])] : [];
}

// ---------------------------------------------------------------- apply

function applyChange(
  values: BotSettingsValues,
  change: Change,
  context: ApplyContext,
): BotSettingsValues {
  const library = values.library ?? EMPTY_LIBRARY;
  const groups = values.groups ?? [];
  switch (change.type) {
    case "create_bot": {
      const defaults = values.defaults ?? DEFAULT_BOT_DEFAULTS;
      const template = BOT_TEMPLATES.find((entry) => entry.id === change.role);
      const base = newBot(defaults.provider || context.provider, template);
      let bot: Bot = {
        ...base,
        name: uniqueBotName(values, change.name),
        model: defaults.provider ? defaults.model : null,
        modeId: defaults.provider ? defaults.modeId : null,
        thinkingOptionId: defaults.provider ? defaults.thinkingOptionId : null,
        contactBots: template?.contactBots ?? defaults.contactBots,
        createdAt: context.now,
      };
      bot = withFields(bot, change, context);
      if (template?.appendCustomInstructions && change.instructions !== undefined) {
        bot.soul = [template.soul, bot.soul].filter(Boolean).join("\n\n");
      }
      bot = withLibraryItems(bot, library, "skill", change.skills);
      bot = withLibraryItems(bot, library, "mcp", change.mcp_servers);
      bot = withApps(bot, change.apps, [], context);
      bot = withPlaybooks(bot, change.playbooks);
      return withBot(values, bot, context);
    }
    case "update_bot": {
      let bot = findBot(values, change.bot);
      if (change.name !== undefined)
        bot = { ...bot, name: uniqueBotName(values, change.name, bot.id) };
      bot = withFields(bot, change, context);
      if (change.archived !== undefined) bot = { ...bot, archived: change.archived };
      bot = withLibraryItems(bot, library, "skill", change.add_skills, change.remove_skills);
      bot = withLibraryItems(
        bot,
        library,
        "mcp",
        change.add_mcp_servers,
        change.remove_mcp_servers,
      );
      bot = withApps(bot, change.add_apps, change.remove_apps, context);
      bot = withGrants(bot, change.allow_tools, change.disallow_tools);
      bot = withPlaybooks(bot, change.add_playbooks, change.remove_playbooks);
      return withBot(values, bot, context);
    }
    case "delete_bot": {
      const bot = findBot(values, change.bot);
      const ui = values.ui;
      const { [bot.id]: _order, ...chatOrder } = ui?.chatOrder ?? {};
      return {
        ...values,
        bots: values.bots.filter((entry) => entry.id !== bot.id),
        history: values.history.filter((entry) => entry.botId !== bot.id),
        bookmarks: values.bookmarks?.filter((entry) => entry.botId !== bot.id),
        groups: withoutBot(groups, bot.id, context.now),
        ui: ui && {
          ...ui,
          collapsed: ui.collapsed.filter((id) => id !== bot.id),
          pinnedChats: ui.pinnedChats.filter((pin) => pin.botId !== bot.id),
          chatOrder,
        },
      };
    }
    case "add_routine": {
      const bot = findBot(values, change.bot);
      const routine = {
        id: newRoutineId(),
        name: change.name.trim(),
        prompt: change.instructions.trim(),
        enabled: true,
        schedule: scheduleFrom(change.schedule, new Date(context.now)),
        resultsChatId: null,
        createdAt: context.now,
      };
      return withBot(values, { ...bot, routines: [...bot.routines, routine] }, context);
    }
    case "update_routine": {
      const bot = findBot(values, change.bot);
      const routine = byRef(
        bot.routines,
        change.routine,
        (entry) => entry.id,
        (entry) => entry.name,
        "routine",
      );
      const updated = {
        ...routine,
        name: change.name?.trim() ?? routine.name,
        prompt: change.instructions?.trim() ?? routine.prompt,
        schedule: change.schedule
          ? scheduleFrom(change.schedule, new Date(context.now))
          : routine.schedule,
        enabled: change.enabled ?? routine.enabled,
      };
      return withBot(
        values,
        {
          ...bot,
          routines: bot.routines.map((entry) => (entry.id === routine.id ? updated : entry)),
        },
        context,
      );
    }
    case "delete_routine": {
      const bot = findBot(values, change.bot);
      const routine = byRef(
        bot.routines,
        change.routine,
        (entry) => entry.id,
        (entry) => entry.name,
        "routine",
      );
      return withBot(
        values,
        { ...bot, routines: bot.routines.filter((entry) => entry.id !== routine.id) },
        context,
      );
    }
    case "create_team": {
      const lead = change.lead ? findBot(values, change.lead) : null;
      const members = [
        ...new Set([
          ...(lead ? [lead.id] : []),
          ...(change.members ?? []).map((ref) => findBot(values, ref).id),
        ]),
      ];
      const logo = withLogo({ seed: randomSeed(), palette: null, imageUrl: null }, change.logo);
      const draft = {
        name: oneLine(change.name),
        logo,
        leadId: lead?.id ?? null,
        memberIds: members,
        instructions: change.instructions?.trim() ?? "",
      };
      return { ...values, groups: saveTeam(groups, null, draft, newGroupId(), context.now) };
    }
    case "update_team": {
      const group = findTeam(values, change.team);
      const removed = new Set((change.remove_members ?? []).map((ref) => findBot(values, ref).id));
      const lead =
        change.lead === undefined
          ? group.leadId
          : change.lead === null
            ? null
            : findBot(values, change.lead).id;
      const members = [
        ...new Set([
          ...teamMembers(group),
          ...(change.add_members ?? []).map((ref) => findBot(values, ref).id),
          ...(lead ? [lead] : []),
        ]),
      ].filter((id) => !removed.has(id) || id === lead);
      const draft = {
        name: change.name !== undefined ? oneLine(change.name) : group.name,
        logo: withLogo(teamLogoOf(group), change.logo),
        leadId: lead && members.includes(lead) ? lead : null,
        memberIds: members,
        instructions: change.instructions?.trim() ?? group.instructions,
      };
      return { ...values, groups: saveTeam(groups, group.id, draft, group.id, context.now) };
    }
    case "delete_team": {
      const group = findTeam(values, change.team);
      return { ...values, groups: groups.filter((entry) => entry.id !== group.id) };
    }
    case "set_skill": {
      const skill = findSkill(library, change.skill);
      if (change.enabled && skill.reviewedSha === null)
        throw new Error(
          `${skill.id} needs a review before it can be on. The user reviews it in Skills & Tools.`,
        );
      return {
        ...values,
        library: {
          ...library,
          skills: library.skills.map((entry) =>
            entry.id === skill.id
              ? { ...entry, enabled: change.enabled, updatedAt: context.now }
              : entry,
          ),
        },
      };
    }
    case "add_mcp_server": {
      const name = change.name.trim();
      if (RESERVED_MCP_NAMES.includes(name))
        throw new Error(`"${name}" is taken by Paseo or this plugin. Pick another name.`);
      if (library.mcpServers.some((server) => server.name === name))
        throw new Error(`There's already an MCP server called "${name}".`);
      if (!change.command === !change.url)
        throw new Error("Give either a command (a local server) or a URL (a remote one).");
      const config: McpServerConfig = change.command
        ? {
            type: "stdio",
            command: change.command.trim(),
            args: change.args ?? [],
            env: change.env ?? {},
          }
        : {
            type: change.transport ?? "http",
            url: change.url!.trim(),
            headers: change.headers ?? {},
          };
      const added = addMcpServers(library, [{ name, enabled: true, config }], { now: context.now });
      const id = added.ids[0]!;
      return {
        ...values,
        library: {
          ...added.library,
          mcpServers: added.library.mcpServers.map((server) =>
            server.id === id
              ? { ...server, description: change.description?.trim() ?? "" }
              : server,
          ),
        },
      };
    }
    case "set_mcp_server": {
      const server = findServer(library, change.server);
      if (change.enabled && !mcpServerTested(server))
        throw new Error(
          `${server.name} hasn't passed a connection test. The user tests it in Skills & Tools, which turns it on.`,
        );
      return {
        ...values,
        library: {
          ...library,
          mcpServers: library.mcpServers.map((entry) =>
            entry.id === server.id
              ? { ...entry, enabled: change.enabled, updatedAt: context.now }
              : entry,
          ),
        },
      };
    }
    case "remove_mcp_server": {
      const server = findServer(library, change.server);
      return {
        ...values,
        library: {
          ...library,
          mcpServers: library.mcpServers.filter((entry) => entry.id !== server.id),
        },
        bots: forgetItem(values.bots, "mcp", server.id),
      };
    }
    case "set_defaults": {
      const current = values.defaults ?? DEFAULT_BOT_DEFAULTS;
      const provider = change.provider !== undefined ? change.provider.trim() : current.provider;
      const switched = provider !== current.provider;
      const defaults: BotDefaults = {
        provider,
        model: change.model !== undefined ? change.model : switched ? null : current.model,
        modeId: change.mode !== undefined ? change.mode : switched ? null : current.modeId,
        thinkingOptionId:
          change.thinking !== undefined
            ? change.thinking
            : switched
              ? null
              : current.thinkingOptionId,
        contactBots: change.contact_bots ?? current.contactBots,
      };
      checkAgent(context, {
        provider: defaults.provider,
        model: defaults.model,
        modeId: defaults.modeId,
        thinkingOptionId: defaults.thinkingOptionId,
      });
      return { ...values, defaults };
    }
    case "save_preset": {
      const bot = findBot(values, change.bot);
      return { ...values, presets: [...(values.presets ?? []), presetFromBot(bot, context.now)] };
    }
    case "delete_preset": {
      const presets = values.presets ?? [];
      const preset = byRef(
        presets,
        change.preset,
        (entry) => entry.id,
        (entry) => entry.name,
        "preset",
      );
      return { ...values, presets: presets.filter((entry) => entry.id !== preset.id) };
    }
  }
}

/** The settings with every change applied in order; throws naming the first change that doesn't fit. */
export function applyChanges(
  values: BotSettingsValues,
  changes: readonly Change[],
  context: ApplyContext,
): BotSettingsValues {
  return changes.reduce((current, change, index) => {
    try {
      return applyChange(current, change, context);
    } catch (error) {
      throw new Error(
        `Change ${index + 1} (${change.type}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }, values);
}

/** Swaps app account names, which only the host can look up, for their ids, so the app applies the changes as they are. */
export function resolveChanges(changes: readonly Change[], context: ApplyContext): Change[] {
  const resolveApps = (apps: readonly AppInputValue[] | undefined) =>
    apps?.map((entry) =>
      entry.account
        ? { ...entry, account: accountId(entry.app.trim().toLowerCase(), entry.account, context) }
        : entry,
    );
  return changes.map((change) => {
    if (change.type === "create_bot") return { ...change, apps: resolveApps(change.apps) };
    if (change.type === "update_bot") return { ...change, add_apps: resolveApps(change.add_apps) };
    return change;
  });
}

// ---------------------------------------------------------------- setup text

function botLine(bot: Bot, values: BotSettingsValues): string {
  const library = values.library ?? EMPTY_LIBRARY;
  const team = (values.groups ?? []).find(
    (group) => group.leadId === bot.id || group.memberIds.includes(bot.id),
  );
  const name = (ids: readonly string[], items: readonly { id: string; name?: string }[]) =>
    ids.map((id) => items.find((item) => item.id === id)?.name ?? id);
  const parts = [
    [
      bot.provider || "no provider",
      bot.model ?? "default model",
      bot.modeId ? `mode ${bot.modeId}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
    team ? `team ${team.name}${team.leadId === bot.id ? " (Chief of Staff)" : ""}` : null,
    bot.skillIds.length ? `skills ${list(bot.skillIds)}` : null,
    bot.mcpServerIds.length
      ? `MCP servers ${list(name(bot.mcpServerIds, library.mcpServers))}`
      : null,
    bot.apps.length ? `apps ${list(bot.apps)}` : null,
    bot.routines.length
      ? `${bot.routines.length} routine${bot.routines.length === 1 ? "" : "s"}`
      : null,
    `contact other bots: ${bot.contactBots}`,
    bot.archived ? "archived" : null,
  ].filter(Boolean);
  return `- ${bot.name} (id ${bot.id})${bot.title ? `: ${bot.title}` : ""}. ${parts.join("; ")}.`;
}

/** get_setup's overview: bots, teams, the library, defaults, presets and providers. */
export function setupOverview(
  values: BotSettingsValues,
  providers: readonly ProviderInfo[] | null,
  apps: readonly AppAccountInfo[] | null,
): string {
  const library = values.library ?? EMPTY_LIBRARY;
  const groups = values.groups ?? [];
  const defaults = values.defaults ?? DEFAULT_BOT_DEFAULTS;
  const byId = new Map(values.bots.map((bot) => [bot.id, bot.name]));
  const sections = [
    `Bots (${values.bots.length}):\n${values.bots.map((bot) => botLine(bot, values)).join("\n") || "- none"}`,
    `Teams (${groups.length}):\n${
      groups
        .map((group) => {
          const members = teamMembers(group)
            .filter((id) => id !== group.leadId)
            .map((id) => byId.get(id) ?? id);
          return `- ${group.name} (id ${group.id}): Chief of Staff ${group.leadId ? (byId.get(group.leadId) ?? group.leadId) : "none"}; members ${list(members) || "none"}${group.instructions.trim() ? "; has shared instructions" : ""}.`;
        })
        .join("\n") || "- none"
    }`,
    `Library skills (${library.skills.length}):\n${library.skills.map((skill) => `- ${skill.id}: ${skill.description || "no description"} [${skill.reviewedSha === null ? "needs review" : skill.enabled ? "on" : "off"}]`).join("\n") || "- none"}`,
    `Library MCP servers (${library.mcpServers.length}):\n${library.mcpServers.map((server) => `- ${server.name}${server.description ? `: ${server.description}` : ""} [${server.enabled ? "on" : mcpServerTested(server) ? "off" : "off, untested"}]`).join("\n") || "- none"}`,
    apps
      ? `Connected apps:\n${[...new Set(apps.map((account) => account.slug))].map((slug) => `- ${slug}: accounts ${list(apps.filter((account) => account.slug === slug).map((account) => account.names[0] ?? account.id))}`).join("\n") || "- none"}`
      : "Connected apps: not set up.",
    `New bots start with: provider ${defaults.provider || "any ready one"}, ${defaults.model ?? "default model"}, contact other bots: ${defaults.contactBots}.`,
    `Presets: ${list((values.presets ?? []).map((preset) => preset.name)) || "none"}.`,
    providers
      ? `Providers:\n${providers
          .map(
            (provider) =>
              `- ${provider.id}: models ${list(provider.models.map((model) => `${model.id}${model.isDefault ? " (default)" : ""}${model.thinking.length ? ` [thinking: ${list(model.thinking)}]` : ""}`)) || "none"}; modes ${list(provider.modes.map((mode) => `${mode.id}${mode.id === provider.defaultModeId ? " (default)" : ""}`)) || "none"}`,
          )
          .join("\n")}`
      : "Providers: unknown right now.",
    `Roles for new bots: ${list(BOT_TEMPLATES.map((template) => `${template.id} (${template.title})`))}.`,
  ];
  return sections.join("\n\n");
}

/** get_setup for one bot: everything the settings panel shows. */
export function botDetails(values: BotSettingsValues, ref: string): string {
  const bot = findBot(values, ref);
  const library = values.library ?? EMPTY_LIBRARY;
  const block = (title: string, text: string) => `${title}:\n${text.trim() || "(none)"}`;
  return [
    botLine(bot, values),
    block("Blurb", bot.description),
    block("Instructions (Soul)", bot.soul),
    block(
      "Playbooks",
      bot.playbooks
        .map(
          (playbook) =>
            `- ${playbook.name} (triggers: ${list(playbook.triggers)}):\n${playbook.instructions}`,
        )
        .join("\n\n"),
    ),
    block(
      "Routines",
      bot.routines
        .map(
          (routine) =>
            `- ${routine.name} (id ${routine.id}, ${routine.enabled ? describeSchedule(routine.schedule) : "paused"}):\n${routine.prompt}`,
        )
        .join("\n\n"),
    ),
    block(
      "MCP servers",
      bot.mcpServerIds
        .map((id) => library.mcpServers.find((server) => server.id === id)?.name ?? id)
        .join(", "),
    ),
    block("Tools allowed without asking", bot.alwaysAllow.join(", ")),
    block(
      "Connected apps",
      bot.apps
        .map((slug) => {
          const rule = bot.appRules[slug];
          return `${slug}${rule ? ` (tools: ${Array.isArray(rule.tools) ? list(rule.tools) : rule.tools}${rule.account ? "; one account" : ""})` : ""}`;
        })
        .join(", "),
    ),
    block("Working folder", bot.cwd ?? "its own folder in the Bots project"),
  ].join("\n\n");
}
