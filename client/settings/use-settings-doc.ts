import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import type { SettingsDefinition } from "@getpaseo/plugin";
import type { ZodType, z } from "zod";
import { tr } from "../i18n";

/** 等待宿主把新的 revision / values 提交到 React 状态；最长等待 150ms 作为兜底。 */
function nextSnapshot(waiters: Set<() => void>): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(guard);
      waiters.delete(finish);
      resolve();
    };
    const guard = setTimeout(finish, 150);
    waiters.add(finish);
  });
}

/**
 * 设置文档的统一读写封装（设置页专用）：
 * - `values` 叠加乐观更新：切换开关立即反映，保存失败时回滚；
 * - 写入串行排队，每次按执行时的最新 revision 合并补丁；revision 冲突时重新加载后重放一次；
 * - 最终失败时以 Toast 提示，并通过 `error` 暴露给分区内联展示。
 */
export function useSettingsDoc<Schema extends ZodType>(
  definition: SettingsDefinition<Schema>,
  onSaved?: (values: z.output<Schema>) => void,
) {
  type Values = z.output<Schema>;
  const settings = useSettings(definition);
  const toast = useToast();
  const latest = useRef(settings);
  latest.current = settings;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiters = useRef(new Set<() => void>());
  const [overlay, setOverlay] = useState<Partial<Values> | null>(null);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const revision = settings.status === "ready" ? settings.revision : null;
  useEffect(() => {
    const current = [...waiters.current];
    waiters.current.clear();
    for (const resolve of current) resolve();
  }, [settings.status, revision]);
  useEffect(
    () => () => {
      const current = [...waiters.current];
      waiters.current.clear();
      for (const resolve of current) resolve();
    },
    [],
  );

  const update = useCallback(
    (patch: Partial<Values>): Promise<boolean> => {
      if (latest.current.status !== "ready") return Promise.resolve(false);
      setOverlay((previous) => ({ ...previous, ...patch }));
      setPending((count) => count + 1);
      setError(null);
      const run = async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          const current = latest.current;
          if (current.status !== "ready") break;
          const merged = { ...(current.values as object), ...patch } as Values;
          const previousRevision = current.revision;
          if (await current.save(merged, previousRevision)) {
            await nextSnapshot(waiters.current);
            onSavedRef.current?.(merged);
            return true;
          }
          if (attempt === 0) {
            await current.reload();
            await nextSnapshot(waiters.current);
          }
        }
        const message = latest.current.saveError ?? tr("保存失败，请重试。");
        setError(message);
        toast.error(message);
        return false;
      };
      const result = queue.current.then(run).catch((cause: unknown) => {
        const message = cause instanceof Error ? cause.message : tr("保存失败，请重试。");
        setError(message);
        toast.error(message);
        return false;
      });
      queue.current = result.then(
        () => {
          setPending((count) => {
            const next = count - 1;
            // 所有排队写入完成后再撤掉乐观层：成功时与宿主新值一致，失败时自然回滚。
            if (next === 0) setOverlay(null);
            return next;
          });
        },
        () => undefined,
      );
      return result;
    },
    [toast],
  );

  const values = useMemo<Values | null>(
    () =>
      settings.status === "ready"
        ? overlay
          ? ({ ...(settings.values as object), ...overlay } as Values)
          : settings.values
        : null,
    [settings, overlay],
  );

  return {
    status: settings.status,
    values,
    revision,
    saving: pending > 0 || settings.saving,
    error,
    loadError: settings.status === "error" || settings.status === "invalid" ? settings.error : null,
    update,
    reload: settings.reload,
    reset: settings.reset,
  };
}

export type SettingsDoc<Values> = {
  status: "loading" | "error" | "invalid" | "ready";
  values: Values | null;
  revision: string | null;
  saving: boolean;
  error: string | null;
  loadError: string | null;
  update(patch: Partial<Values>): Promise<boolean>;
  reload(): Promise<void>;
  reset(): Promise<boolean>;
};
