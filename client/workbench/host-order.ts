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
