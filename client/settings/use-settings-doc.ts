import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { settingsRpc, type SettingsDefinition } from "@getpaseo/plugin";
import { z, type ZodType } from "zod";
import { tr } from "../platform/i18n";

/** Host 文档保留 SDK 订阅，写入通过公开 RPC 区分冲突和校验失败，并直接采用返回的版本。 */
export function useSettingsDoc<Schema extends ZodType>(
  definition: SettingsDefinition<Schema>,
  onSaved?: (values: z.output<Schema>) => void,
) {
  type Values = z.output<Schema>;
  type Patch = Partial<Values> | ((values: Values) => Partial<Values>);
  type Operation = { kind: "update"; patch: Patch } | { kind: "reset" | "reload" };
  const settings = useSettings(definition);
  const rpc = useMemo(() => settingsRpc(definition.id), [definition.id]);
  const read = useRpc(rpc.read);
  const write = useRpc(rpc.write);
  const reset = useRpc(rpc.reset);
  const toast = useToast();
  const mounted = useRef(true);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [pending, setPending] = useState<Operation[]>([]);
  const [failure, setFailure] = useState<{ message: string; operation: Operation } | null>(null);
  const revision = "revision" in settings ? settings.revision : null;
  const observed = {
    status: settings.status,
    revision,
    values: settings.status === "ready" ? settings.values : null,
    loadError: settings.status === "invalid" || settings.status === "error" ? settings.error : null,
  };
  const [snapshot, setSnapshot] = useState(observed);
  const latest = useRef(snapshot);
  const accept = (next: typeof snapshot) => {
    latest.current = next;
    if (mounted.current) setSnapshot(next);
  };
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // SDK 每次渲染都重新解析 values，只在订阅版本或读取状态变化时同步。
  // 已知取舍：若本地 RPC 已确认更新版本后，SDK 才送达较早一次重新拉取的旧快照，界面会短暂回到旧值；
  // revision 是内容哈希，无法安全判定新旧（A→B→A 会得到相同 revision），而 SDK 随后的推送或下一次
  // 写入的冲突重放都会收敛到服务端最新值，因此这里不做过滤。
  useLayoutEffect(() => {
    accept(observed);
  }, [revision, settings.status, observed.loadError]);

  function merge(values: Values, patch: Patch): Values {
    return {
      ...(values as object),
      ...(typeof patch === "function" ? patch(values) : patch),
    } as Values;
  }

  // 运行时同步失败不能把已持久化的保存报告为失败，否则重试只会产生多余的写入。
  function notifySaved(values: Values) {
    try {
      onSaved?.(values);
    } catch (error) {
      console.error("[Toolkit] Failed to apply saved settings", error);
    }
  }

  async function execute(operation: Operation) {
    if (!mounted.current) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (operation.kind === "reload" || attempt === 1 || latest.current.revision === null) {
        const result = await read({});
        if (!mounted.current) return false;
        if (result.status === "invalid") {
          accept({
            status: "invalid",
            revision: result.revision,
            values: null,
            loadError: result.error,
          });
          if (operation.kind !== "reset") throw new Error(result.error);
        } else {
          const values = definition.schema.parse(result.values);
          accept({ status: "ready", revision: result.revision, values, loadError: null });
          if (operation.kind === "reload") {
            notifySaved(values);
            return true;
          }
        }
      }
      const current = latest.current;
      if (current.revision === null) throw new Error(tr("保存失败，请重试。"));
      const input = { revision: current.revision };
      if (operation.kind === "update" && !current.values) throw new Error(tr("保存失败，请重试。"));
      const result =
        operation.kind === "update"
          ? await write({
              ...input,
              values: z
                .json()
                .parse(definition.schema.parse(merge(current.values!, operation.patch))),
            })
          : await reset(input);
      if (
        result.status === "conflict" &&
        operation.kind === "update" &&
        attempt === 0 &&
        mounted.current
      )
        continue;
      if (result.status === "conflict") throw new Error(tr("设置已在其他客户端更改，请重试。"));
      if (result.status !== "saved") throw new Error(result.error);
      const values = definition.schema.parse(result.values);
      accept({ status: "ready", revision: result.revision, values, loadError: null });
      notifySaved(values);
      return true;
    }
    return false;
  }

  function enqueue(operation: Operation) {
    if (!mounted.current) return Promise.resolve(false);
    setPending((previous) => [...previous, operation]);
    const result = queue.current
      .then(() => execute(operation))
      .then((success) => {
        if (success && mounted.current) setFailure(null);
        return success;
      })
      .catch((cause: unknown) => {
        if (mounted.current) {
          const message = cause instanceof Error ? cause.message : tr("保存失败，请重试。");
          setFailure({ operation, message });
          toast.error(message);
        }
        return false;
      })
      .finally(() => {
        if (mounted.current) setPending((previous) => previous.slice(1));
      });
    queue.current = result;
    return result;
  }
  let values = snapshot.values;
  for (const operation of pending) {
    if (values && operation.kind === "update") values = merge(values, operation.patch);
  }
  return {
    ...snapshot,
    values,
    saving: pending.length > 0,
    error: failure?.message ?? null,
    retry: () =>
      failure && failure.operation.kind === "update"
        ? enqueue(failure.operation)
        : Promise.resolve(false),
    canRetry: failure?.operation.kind === "update" && pending.length === 0,
    update: (patch: Patch) => enqueue({ kind: "update", patch }),
    reload: () => enqueue({ kind: "reload" }),
    reset: () => enqueue({ kind: "reset" }),
  };
}
