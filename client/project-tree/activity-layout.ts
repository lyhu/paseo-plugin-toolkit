type Layout = { order: string[]; hidden: string[] };
export type ActivityPreferences = Layout & { preferred: string };

function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string" && !!id))];
}

export function parseActivityLayout(raw: string | null): Layout {
  try {
    const layout = raw && JSON.parse(raw);
    return { order: ids(layout?.order), hidden: ids(layout?.hidden) };
  } catch {
    return { order: [], hidden: [] };
  }
}

export function migrateActivities(
  prefs: ActivityPreferences,
  tabs: readonly { id: string; legacyId?: string }[],
): ActivityPreferences {
  const reserved = new Set(["bots", "projects", ...tabs.map((tab) => tab.id)]);
  const replacements = new Map<string, string>();
  for (const { id, legacyId } of tabs) {
    if (!legacyId || reserved.has(legacyId)) continue;
    if (replacements.has(legacyId)) {
      replacements.delete(legacyId);
      reserved.add(legacyId);
    } else replacements.set(legacyId, id);
  }
  if (![prefs.preferred, ...prefs.order, ...prefs.hidden].some((id) => replacements.has(id)))
    return prefs;
  const replace = (id: string) => replacements.get(id) ?? id;
  return {
    preferred: replace(prefs.preferred),
    order: ids(prefs.order.map(replace)),
    hidden: ids(prefs.hidden.map(replace)),
  };
}

export function activityLayout(available: string[], layout: Layout, preferred = "projects") {
  const present = new Set(available);
  const ordered = [...new Set([...layout.order, ...available])].filter((id) => present.has(id));
  const hidden = new Set(layout.hidden);
  const visible = ordered.filter((id) => !hidden.has(id));
  // 仅在扩展缺席时临时显示项目，不把临时回退写回用户偏好。
  if (!visible.length) visible.push("projects");
  const selected = visible.includes(preferred)
    ? preferred
    : visible.includes("projects")
      ? "projects"
      : visible[0];
  return { ordered, visible, selected };
}

export function toggleActivity(available: string[], layout: Layout, id: string): Layout {
  const { visible } = activityLayout(available, layout);
  if (!available.includes(id) || (visible.length === 1 && visible[0] === id)) return layout;
  const hidden = layout.hidden.includes(id)
    ? layout.hidden.filter((key) => key !== id)
    : [...layout.hidden, id];
  return { order: layout.order, hidden };
}

export function moveActivity(
  available: string[],
  layout: Layout,
  id: string,
  target: string,
): Layout {
  const { visible } = activityLayout(available, layout);
  const from = visible.indexOf(id);
  const to = visible.indexOf(target);
  if (from === to || from < 0 || to < 0) return layout;
  const slots = new Set(visible);
  visible.splice(from, 1);
  visible.splice(to, 0, id);
  let index = 0;
  const order = [...new Set([...layout.order, ...available])].map((key) =>
    slots.has(key) ? visible[index++] : key,
  );
  return { order, hidden: layout.hidden };
}
