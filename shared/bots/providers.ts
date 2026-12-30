import type { CompactProviderSnapshot } from "@getpaseo/protocol/provider-snapshot-codec";
import { expandProviderSnapshot } from "../core/paseo-helpers";

export interface ProviderSnapshotLike<Entry = unknown> {
  entries?: readonly Entry[];
  compactSnapshot?: CompactProviderSnapshot;
}

/** Returns provider entries from either an expanded snapshot or a Paseo desktop wire snapshot. */
export function providerEntries<Entry>(
  snapshot: ProviderSnapshotLike<Entry> | null | undefined,
): Entry[] {
  if (!snapshot) return [];
  if (snapshot.entries && snapshot.entries.length > 0) return [...snapshot.entries];
  if (snapshot.compactSnapshot) return expandProviderSnapshot(snapshot.compactSnapshot) as Entry[];
  return [];
}
