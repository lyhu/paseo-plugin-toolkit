import { usePaseo, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { deviceStorage } from "../../../../shared/bots/device-storage";
import { DeviceStore } from "../../device-store";
import { useHostSettingsRaw } from "../../../platform/paseo/host-prefs";
import { readWebStorage } from "../../../platform/web";
import { parseSendBehavior, type SendBehavior } from "./logic";

// The public plugin API retains one Paseo object per installation across surfaces.
// Each host installation keeps a separate, device-only draft document.
const stores = new WeakMap<object, DeviceStore>();

function createDeviceStore(): DeviceStore {
  return new DeviceStore((key) => (key.startsWith("@paseo-bots:") ? readWebStorage(key) : null));
}

export function useDeviceStorage(): DeviceStore {
  const paseo = usePaseo();
  const settings = useSettings(deviceStorage);
  const toast = useToast();
  const [localStore] = useState<DeviceStore>(() => stores.get(paseo) ?? createDeviceStore());
  const [activeStore, setActiveStore] = useState<DeviceStore>(localStore);

  // 避免在 render 期写 WeakMap：在 effect 中登记并收敛到每个宿主对象唯一实例。
  useEffect(() => {
    const existing = stores.get(paseo);
    if (existing) {
      if (existing !== activeStore) setActiveStore(existing);
      return;
    }
    stores.set(paseo, activeStore);
  }, [paseo, activeStore]);

  useEffect(
    () =>
      activeStore.subscribe(() => {
        const error = activeStore.takeError();
        if (error) toast.error(error);
      }),
    [activeStore, toast],
  );
  useEffect(() => {
    activeStore.update(settings);
  }, [activeStore, settings]);
  return activeStore;
}

/** Follow Paseo's “When the agent is working” preference, including later changes. */
export function useSendBehavior(): SendBehavior {
  const raw = useHostSettingsRaw();
  return useMemo(() => parseSendBehavior(raw), [raw]);
}
