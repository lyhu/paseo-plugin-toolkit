import { useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { z } from "zod";
import {
  readProjectTreeHistory,
  restoreProjectTreeSnapshot,
  saveProjectTreeSnapshot,
  undoProjectTree,
} from "../../shared/project-tree/contracts";
import { Action, Copy, Field, Row, WorkbenchModal } from "../workbench/components";
import type { WorkbenchModel } from "../workbench/types";
import { tr } from "../platform/i18n";

type History = z.infer<typeof readProjectTreeHistory.output>;
type Display = NonNullable<History["comparison"]>["before"];

function displayLines(model: WorkbenchModel, display: Display) {
  const names = new Map(model.projects.map((p) => [p.id, p.name]));
  for (const w of model.workspaces) names.set(JSON.stringify([w.serverId, w.id]), w.name);
  function label(id: string) {
    let host;
    try {
      const parts = JSON.parse(id);
      if (Array.isArray(parts)) host = model.hosts.find((h) => h.id === parts[0]);
    } catch {
      /* 旧分组中的不透明标识按原值展示。 */
    }
    return [names.get(id), id, host?.name, host && host.status !== "online" ? tr("离线") : ""]
      .filter(Boolean)
      .join(" · ");
  }
  const groups = display.tabs.map((t) =>
    [
      t.name,
      t.hostId,
      t.workspacesOnly ? tr("仅工作区") : "",
      ...(t.projectIds ?? []).map(label),
      ...(t.projectOrder?.length ? [tr("排序") + " " + t.projectOrder.map(label).join(" → ")] : []),
    ]
      .filter(Boolean)
      .join(" · "),
  );
  return [
    [tr("分组与项目归属"), groups.join("\n")],
    [tr("置顶顺序"), display.pinnedWorkspaces.map(label).join(" → ")],
    [tr("隐藏项目"), display.hiddenProjects?.map(label).join("\n") ?? ""],
    [
      tr("场景项目"),
      Object.entries(display.scenarioProjects ?? {})
        .map(([k, ids]) => k + " · " + ids.map(label).join("、"))
        .join("\n"),
    ],
  ];
}
export function SnapshotManager({
  model,
  client,
  onClose,
}: {
  model: WorkbenchModel;
  client: PluginClientContext;
  onClose(): void;
}) {
  const [history, setHistory] = useState<History>();
  const [selected, setSelected] = useState<string>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const alive = useRef(true);
  const load = async (snapshotId?: string, action?: "restore" | "undo" | "save") => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const latest = await client.rpc(readProjectTreeHistory, { snapshotId });
      if (!alive.current) return;
      if (action) {
        if (
          !history ||
          history.revision !== latest.revision ||
          history.workbenchRevision !== latest.workbenchRevision
        )
          throw new Error(tr("展示配置已变化，请刷新后重新预览。"));
        const version = {
          revision: history.revision,
          workbenchRevision: history.workbenchRevision,
        };
        if (action === "restore" && selected)
          await client.rpc(restoreProjectTreeSnapshot, { ...version, snapshotId: selected });
        else if (action === "undo") await client.rpc(undoProjectTree, version);
        else if (action === "save")
          await client.rpc(saveProjectTreeSnapshot, {
            revision: version.revision,
            name: name.trim(),
          });
        setName("");
        setSelected(undefined);
        setHistory(undefined);
        await model.refresh();
        setHistory(await client.rpc(readProjectTreeHistory, {}));
      } else {
        setSelected(snapshotId);
        setHistory(latest);
      }
    } catch (e) {
      setError(String(e));
      setSelected(undefined);
      setHistory(undefined);
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, []);
  const item = history?.snapshots.find((s) => s.id === selected);
  const preview = item?.preview;
  const comparison = history?.comparison;
  const before = comparison ? displayLines(model, comparison.before) : [];
  const after = comparison ? displayLines(model, comparison.after) : [];
  const blocked = pending || !model.editable;
  return (
    <WorkbenchModal title={tr("展示快照")} onClose={onClose}>
      <ScrollView contentContainerStyle={{ gap: 10 }}>
        <Copy muted>{tr("恢复前自动备份展示配置，保留个人记忆、关注任务、会话和文件。")}</Copy>
        <Row>
          <Action compact disabled={pending} onPress={() => void load()}>
            {tr("刷新")}
          </Action>
          <Action compact onPress={onClose}>
            {tr("返回")}
          </Action>
        </Row>
        {error && <Copy danger>{error}</Copy>}
        {pending && <Copy>{tr("处理中…")}</Copy>}
        {item ? (
          <>
            <Copy strong>
              {item.name} · {item.createdAt}
            </Copy>
            {preview && comparison && history?.workbenchRevision !== undefined ? (
              <>
                <Copy>
                  {tr("目录节点变化")} · {preview.nodesChanged} · {tr("工作区归属")} ·{" "}
                  {tr(preview.workspacePlacementsChanged ? "有变化" : "未变化")}
                </Copy>
                {after.map(([label, value], i) => (
                  <Copy key={label}>
                    {label} ·{" "}
                    {value === before[i]![1]
                      ? tr("未变化")
                      : (before[i]![1] || tr("无")) + " → " + (value || tr("无"))}
                  </Copy>
                ))}
                <Action
                  label={tr("确认恢复")}
                  disabled={blocked}
                  onPress={() => void load(undefined, "restore")}
                >
                  {tr("确认恢复")}
                </Action>
              </>
            ) : (
              <Copy danger>{tr("无法核对差异，请更新配置 Host 后重试。")}</Copy>
            )}
            <Action
              label={tr("取消恢复")}
              disabled={pending}
              onPress={() => setSelected(undefined)}
            >
              {tr("取消恢复")}
            </Action>
          </>
        ) : (
          history && (
            <>
              <Field label={tr("快照名称")} value={name} onChangeText={setName} />
              <Row>
                <Action
                  disabled={blocked || !name.trim() || name.trim().length > 120}
                  onPress={() => void load(undefined, "save")}
                >
                  {tr("保存快照")}
                </Action>
                {history.canUndo && (
                  <Action disabled={blocked} onPress={() => void load(undefined, "undo")}>
                    {tr("撤销展示操作")}
                  </Action>
                )}
              </Row>
              {[...history.snapshots].reverse().map((s) => (
                <Action
                  key={s.id}
                  label={tr("预览") + "：" + s.name}
                  disabled={pending}
                  onPress={() => void load(s.id)}
                >
                  {s.name} · {s.createdAt}
                </Action>
              ))}
            </>
          )
        )}
      </ScrollView>
    </WorkbenchModal>
  );
}
