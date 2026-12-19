import { mountDragReorder, reorderIds } from "./reorder";

export function orderedHosts<T extends { id: string }>(
  hosts: readonly T[],
  order: readonly string[] = [],
): T[] {
  const remaining = new Map(hosts.map((host) => [host.id, host]));
  const result: T[] = [];
  for (const id of order) {
    const host = remaining.get(id);
    if (host) result.push(host);
    remaining.delete(id);
  }
  return [...result, ...remaining.values()];
}

export const moveHost = reorderIds;

/** Only the title bar starts a drag; project links within a Host keep their normal behavior. */
export function mountHostReorder(
  root: unknown,
  grid: boolean,
  color: string,
  onMove: (source: string, target: string, after: boolean) => void,
): () => void {
  return mountDragReorder(root, {
    itemPrefix: "workbench-host-node:",
    handlePrefix: "workbench-host-handle:",
    horizontal: grid,
    color,
    indicator: "edge",
    onMove,
  });
}
