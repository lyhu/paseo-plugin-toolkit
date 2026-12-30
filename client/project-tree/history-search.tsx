import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { Action, Copy, Field, Row, WorkbenchModal } from "../workbench/components";
import type { WorkbenchModel, WorkbenchSearchResult } from "../workbench/types";
import type { IndexStatus } from "../../shared/workbench/search";
import type { LiveAgent } from "../ui/sidebar/agent-state";
import { tr } from "../platform/i18n";

const labels = {
  queued: "排队中",
  indexing: "索引中",
  failed: "失败",
  cancelled: "已取消",
  ready: "已索引",
};

export function HistorySearch({
  model,
  agents,
  query,
  onClose,
  onOpen,
}: {
  model: WorkbenchModel;
  agents: ReadonlyMap<string, LiveAgent>;
  query: string;
  onClose(): void;
  onOpen(agent: LiveAgent): void;
}) {
  const [text, setText] = useState(query);
  const [filter, setFilter] = useState("");
  const [statuses, setStatuses] = useState<IndexStatus[]>([]);
  const [results, setResults] = useState<WorkbenchSearchResult[]>();
  const [confirm, setConfirm] = useState<IndexStatus>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const run = async (task: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    setConfirm(undefined);
    setResults(undefined);
    try {
      await task();
      setStatuses(await model.readIndexStatus!());
    } catch (cause) {
      setError(String(cause));
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  const refresh = () => void run(async () => {});
  useEffect(refresh, []);
  const key = (host: string, id: string) => JSON.stringify([host, id]);
  const host = (id: string) => model.hosts.find((h) => h.id === id)?.name ?? id;
  const live = (serverId: string, agentId: string, workspaceId: string) => {
    const agent = agents.get(key(serverId, agentId));
    return agent?.workspaceId === workspaceId ? agent : undefined;
  };
  const index = (agent: LiveAgent) =>
    void run(() =>
      model.indexSession!({
        id: agent.id,
        serverId: agent.hostId,
        workspaceId: agent.workspaceId,
        title: agent.title || tr("未命名会话"),
      }),
    );
  const known = new Set(statuses.map((s) => key(s.serverId, s.agentId)));
  const candidates = [...agents.values()].filter(
    (a) =>
      !known.has(key(a.hostId, a.id)) &&
      [a.title, host(a.hostId), a.workspaceId, a.id]
        .join(" ")
        .toLocaleLowerCase()
        .includes(filter.trim().toLocaleLowerCase()),
  );
  return (
    <WorkbenchModal title={tr("搜索历史正文")} onClose={onClose}>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        <Copy muted>{tr("仅检索已选择会话的历史快照，不含工具输出。新消息需重新索引。")}</Copy>
        <Field
          label={tr("正文关键词")}
          value={text}
          editable={!pending}
          onChangeText={(v) => {
            setText(v);
            setResults(undefined);
          }}
        />
        {text.trim().length > 500 && <Copy danger>{tr("关键词不能超过 500 个字符。")}</Copy>}
        <Row>
          <Action
            label={tr("检索正文")}
            primary
            disabled={pending || !text.trim() || text.trim().length > 500}
            onPress={() =>
              void run(async () => setResults((await model.search(text, "history")).results))
            }
          >
            {tr("检索正文")}
          </Action>
          <Action label={tr("刷新")} disabled={pending} onPress={refresh}>
            {tr("刷新")}
          </Action>
          <Action label={tr("返回")} onPress={onClose}>
            {tr("返回")}
          </Action>
        </Row>
        {pending && <Copy>{tr("正在读取…")}</Copy>}
        {error && <Copy danger>{error}</Copy>}
        {results?.length === 0 && <Copy>{tr("没有匹配的快照")}</Copy>}
        {results?.map((hit) => {
          const agent = live(hit.serverId!, hit.agentId!, hit.workspaceId!);
          return (
            <View key={hit.id}>
              <Action
                label={tr("打开会话：{0}", { "0": hit.title })}
                disabled={!agent}
                onPress={() => {
                  try {
                    onOpen(agent!);
                  } catch (e) {
                    setError(String(e));
                  }
                }}
              >
                {hit.title} · {host(hit.serverId!)} {!agent && tr("离线或已过期")}
              </Action>
              <Copy>{hit.detail}</Copy>
            </View>
          );
        })}
        <Copy strong>
          {tr("索引范围")} · {statuses.length} · {tr("失败")}{" "}
          {statuses.filter((s) => s.status === "failed").length}
        </Copy>
        {statuses.map((s) => {
          const agent = live(s.serverId, s.agentId, s.workspaceId);
          const outdated =
            agent?.lastActiveAt &&
            s.indexedAt &&
            Date.parse(agent.lastActiveAt) > Date.parse(s.indexedAt);
          const ongoing = s.status === "queued" || s.status === "indexing";
          const action = ongoing ? "取消索引" : s.status === "failed" ? "重试" : "重新索引";
          return (
            <View key={key(s.serverId, s.agentId)} style={{ gap: 4 }}>
              <Copy>
                {s.title} · {host(s.serverId)} · {s.workspaceId}
              </Copy>
              <Copy muted>
                {tr(labels[s.status])} · {s.count} {s.indexedAt}{" "}
                {!agent ? tr("离线或已过期") : outdated && tr("快照已过期")}
              </Copy>
              {s.error && <Copy danger>{s.error}</Copy>}
              {confirm === s ? (
                <>
                  <Copy danger>{tr("仅清除此会话的正文快照，保留会话和原始历史。")}</Copy>
                  <Row>
                    <Action
                      compact
                      label={tr("确认清除")}
                      disabled={pending}
                      onPress={() => void run(() => model.clearSearchIndex!(s))}
                    >
                      {tr("确认清除")}
                    </Action>
                    <Action compact label={tr("取消清除")} onPress={() => setConfirm(undefined)}>
                      {tr("取消清除")}
                    </Action>
                  </Row>
                </>
              ) : (
                <Row>
                  <Action
                    compact
                    label={tr(action) + "：" + s.title}
                    disabled={pending || (!ongoing && !agent)}
                    onPress={() =>
                      ongoing ? void run(() => model.cancelIndex!(s)) : index(agent!)
                    }
                  >
                    {tr(action)}
                  </Action>
                  {!ongoing && (
                    <Action
                      compact
                      label={tr("清除索引") + "：" + s.title}
                      disabled={pending}
                      onPress={() => setConfirm(s)}
                    >
                      {tr("清除索引")}
                    </Action>
                  )}
                </Row>
              )}
            </View>
          );
        })}
        <Field label={tr("选择会话建立索引")} value={filter} onChangeText={setFilter} />
        {candidates.slice(0, 50).map((a) => {
          const title = a.title || tr("未命名会话");
          return (
            <Action
              compact
              key={key(a.hostId, a.id)}
              label={tr("索引") + "：" + title}
              disabled={pending}
              onPress={() => index(a)}
            >
              {tr("索引")} · {title} · {host(a.hostId)} · {a.workspaceId}
            </Action>
          );
        })}
        {candidates.length > 50 && (
          <Copy muted>{tr("仅显示前 50 条，请输入关键词缩小范围。")}</Copy>
        )}
      </ScrollView>
    </WorkbenchModal>
  );
}
