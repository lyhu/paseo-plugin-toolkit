import type { ActivityBadge, ActivityContribution, ActivityMenuItem } from "./sdk";

const reservedIds = new Set(["bots", "projects"]);
const namespacedId = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;
const badgeTones = new Set(["info", "success", "warning", "danger"]);

function nonEmptyText(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function parseBadge(value: unknown): ActivityBadge | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { count, tone } = value as ActivityBadge;
  if (count !== undefined && (!Number.isSafeInteger(count) || count < 0)) return;
  if (tone !== undefined && !badgeTones.has(tone)) return;
  return { count, tone };
}

function parseMenu(value: unknown): ActivityMenuItem[] | undefined {
  if (!Array.isArray(value)) return;
  const menu: ActivityMenuItem[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { id, title, run } = item as Partial<ActivityMenuItem>;
    if (!nonEmptyText(id) || !nonEmptyText(title) || typeof run !== "function" || ids.has(id))
      continue;
    ids.add(id);
    menu.push({ id, title, run });
  }
  return menu;
}

function parseActivity(input: unknown): ActivityContribution | undefined {
  if (!input || typeof input !== "object") return;
  const { id, label, icon, Component, version } = input as Partial<ActivityContribution>;
  if (
    !nonEmptyText(id) ||
    reservedIds.has(id) ||
    !nonEmptyText(label) ||
    !nonEmptyText(icon) ||
    typeof Component !== "function"
  )
    return;
  if (version === undefined) return { id, label, icon, Component };
  if (version !== 1 || !namespacedId.test(id)) return;

  const { tooltip, badge, menu, legacyId, onSelect, claimed } =
    input as Partial<ActivityContribution>;
  return {
    id,
    label,
    icon,
    Component,
    version,
    tooltip: nonEmptyText(tooltip) ? tooltip : undefined,
    badge: parseBadge(badge),
    menu: parseMenu(menu),
    legacyId:
      nonEmptyText(legacyId) && legacyId !== id && !reservedIds.has(legacyId)
        ? legacyId
        : undefined,
    onSelect: typeof onSelect === "function" ? onSelect : undefined,
    claimed: claimed === true ? true : undefined,
  };
}

function collectActivities(target: typeof window): ActivityContribution[] {
  const items: ActivityContribution[] = [];
  const ids = new Set<string>();
  let collecting = true;
  target.dispatchEvent(
    new target.CustomEvent("paseo-activities:collect", {
      detail: {
        add(input: unknown) {
          if (!collecting) return;
          try {
            const activity = parseActivity(input);
            if (!activity || ids.has(activity.id)) return;
            ids.add(activity.id);
            items.push(activity);
          } catch {
            // 对象的 getter 也可能抛错，继续收集其余页签。
          }
        },
      },
    }),
  );
  collecting = false;
  return items;
}

export function subscribeActivityTabs(
  onChange: (items: ActivityContribution[]) => void,
  onActivate: (id: string) => boolean,
): () => void {
  if (typeof window === "undefined" || typeof window.CustomEvent !== "function") {
    onChange([]);
    return () => {};
  }
  const target = window;
  let active = true;
  let collecting = false;
  let changed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let activatable = new Map<string, ActivityContribution["Component"]>();

  const collect = (allowRetry: boolean) => {
    if (!active) return;
    if (collecting) {
      changed = true;
      return;
    }

    clearTimeout(retry);
    collecting = true;
    changed = false;
    let items = collectActivities(target);
    if (changed && active) {
      changed = false;
      items = collectActivities(target);
    }
    collecting = false;
    if (!active) return;
    // 有贡献反复触发变更时额外收集一次，避免持续安排定时器。
    if (changed && allowRetry) retry = setTimeout(() => collect(false), 0);

    activatable = new Map(
      items.filter(({ version }) => version === 1).map(({ id, Component }) => [id, Component]),
    );
    onChange(items);
  };

  const activate = (event: Event) => {
    if (!event.cancelable || event.defaultPrevented) return;
    const detail = (
      event as CustomEvent<Partial<Pick<ActivityContribution, "id" | "version" | "Component">>>
    ).detail;
    if (
      detail?.version === 1 &&
      detail.id &&
      detail.Component &&
      activatable.get(detail.id) === detail.Component &&
      onActivate(detail.id)
    ) {
      event.preventDefault();
    }
  };

  const onChanged = () => collect(true);
  target.addEventListener("paseo-activities:changed", onChanged);
  target.addEventListener("paseo-activities:activate", activate);
  collect(true);

  return () => {
    active = false;
    clearTimeout(retry);
    target.removeEventListener("paseo-activities:changed", onChanged);
    target.removeEventListener("paseo-activities:activate", activate);
  };
}
