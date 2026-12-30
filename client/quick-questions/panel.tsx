import { tr, useLocale } from "../platform/i18n";
import { useEffect, useMemo, useReducer } from "react";
import { ScrollView, Text, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import {
  isWorking,
  questionKey,
  saveQuestions,
  type Question,
  type Workspace,
} from "../../shared/quick-questions/contracts";
import { useQuestions, useSummary, workspaceKey } from "./queries";
import { Library } from "./library";
import { Summary } from "./summary";
import { jobProgress } from "./summary-progress";
import { appendQuestions, diffQuestions, questionError } from "./draft";
import { Banner, Hint } from "./parts";
import {
  Button,
  Chip,
  Label,
  Switch,
  Tabs,
  ThemeProvider,
  useColors,
  type Tone,
} from "../ui/primitives";

type Tab = "library" | "summary";

interface EditorState {
  revision: number;
  /** 草稿所基于的已保存话术；用于统计改动，不受其他设备后续写入影响。 */
  base: Question[];
  questions: Question[];
  tab: Tab;
  notice: { text: string; tone: Tone } | null;
  /** 放弃修改时递增，用于重置话术库中的编辑、删除等临时状态。 */
  resetKey: number;
}

function initial(data: Workspace): EditorState {
  return {
    revision: data.revision,
    base: data.questions,
    questions: data.questions,
    tab: "library",
    notice: null,
    resetKey: 0,
  };
}

export function QuickQuestionsPanel(props: PluginWorkspacePanelProps) {
  useLocale();
  const query = useQuestions(props.host.id, props.workspaceId);
  if (query.data)
    return (
      <ThemeProvider theme={props.theme}>
        <Editor key={`${props.host.id}:${props.workspaceId}`} {...props} data={query.data} />
      </ThemeProvider>
    );
  return (
    <ThemeProvider theme={props.theme}>
      <ScrollView
        style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
      >
        {query.isPending && <Label>{tr("正在读取快捷提问…")}</Label>}
        {query.isError && (
          <>
            <Label error>{tr(query.error.message)}</Label>
            <View style={{ flexDirection: "row" }}>
              <Button
                onPress={() => {
                  void query.refetch();
                }}
              >
                {tr("重试")}
              </Button>
            </View>
          </>
        )}
      </ScrollView>
    </ThemeProvider>
  );
}

function Editor(props: PluginWorkspacePanelProps & { data: Workspace }) {
  const colors = useColors();
  const [state, patch] = useReducer(
    (previous: EditorState, update: Partial<EditorState>) => ({ ...previous, ...update }),
    props.data,
    initial,
  );
  const cache = useQueryClient();
  const queryKey = workspaceKey(props.host.id, props.workspaceId);
  const job = useSummary(props.host.id, props.workspaceId, state.tab === "summary");
  const save = useRpc(saveQuestions);

  function stored(data: Workspace) {
    cache.setQueryData(queryKey, data);
  }
  const saveMutation = useMutation({
    mutationFn: () =>
      save({
        workspaceId: props.workspaceId,
        revision: state.revision,
        enabled: props.data.enabled,
        questions: state.questions.map((q) => ({ ...q, text: q.text.trim() })),
      }),
    onSuccess: (data) => {
      patch({
        revision: data.revision,
        base: data.questions,
        questions: data.questions,
        notice: { text: tr("快捷提问已保存，各设备将同步更新。"), tone: "success" },
      });
      stored(data);
    },
  });
  // 入口开关即时生效：只提交已保存的话术，不带上未保存的草稿。
  const toggleMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      save({
        workspaceId: props.workspaceId,
        revision: state.revision,
        enabled,
        questions: props.data.questions,
      }),
    onSuccess: (data) => {
      patch({ revision: data.revision, base: data.questions });
      stored(data);
    },
  });

  const conflict = props.data.revision !== state.revision;
  const busy = saveMutation.isPending || toggleMutation.isPending;
  const changes = useMemo(
    () => diffQuestions(state.base, state.questions),
    [state.base, state.questions],
  );
  const invalidCount = useMemo(
    () => state.questions.filter((q) => questionError(q.text) !== null).length,
    [state.questions],
  );
  const existingKeys = useMemo(
    () => new Set(state.questions.map((q) => questionKey(q.text))),
    [state.questions],
  );
  const dirty = changes.total > 0;
  const enabled =
    toggleMutation.isPending && toggleMutation.variables !== undefined
      ? toggleMutation.variables
      : props.data.enabled;
  const working = isWorking(job.data);
  const candidateCount = job.data?.phase === "done" ? job.data.candidates.length : 0;

  function change(questions: Question[], notice = "") {
    patch({ questions, notice: notice ? { text: notice, tone: "neutral" } : null });
    saveMutation.reset();
  }
  function addCandidates(incoming: Question[]) {
    const result = appendQuestions(state.questions, incoming);
    patch({ questions: result.questions, notice: null });
    saveMutation.reset();
    return { added: result.added, skipped: result.skipped };
  }
  // 没有未保存修改时直接采用其他设备写入的最新版本，只有存在草稿时才提示冲突。
  useEffect(() => {
    if (!conflict || dirty || busy) return;
    patch({
      revision: props.data.revision,
      base: props.data.questions,
      questions: props.data.questions,
    });
  }, [conflict, dirty, busy, props.data]);

  function discard() {
    patch({
      questions: state.base,
      resetKey: state.resetKey + 1,
      notice: { text: tr("已放弃未保存的修改。"), tone: "neutral" },
    });
    saveMutation.reset();
  }
  function reload() {
    patch({ ...initial(props.data), tab: state.tab, resetKey: state.resetKey + 1 });
    saveMutation.reset();
    toggleMutation.reset();
  }

  const changeDetails = [
    changes.added && tr("新增 {0}", { "0": changes.added }),
    changes.edited && tr("修改 {0}", { "0": changes.edited }),
    changes.removed && tr("删除 {0}", { "0": changes.removed }),
    changes.reordered && tr("顺序已调整"),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
      >
        <View style={{ gap: 16, maxWidth: 840, width: "100%", alignSelf: "center" }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
            <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ color: colors.foreground, fontSize: 18, fontWeight: "600" }}>
                  {tr("快捷提问")}
                </Text>
                <Chip>{state.questions.length}</Chip>
              </View>
              <Hint>{tr("当前工作区的常用话术，可在输入框上方「快捷提问」中一键调用")}</Hint>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Hint>{tr("输入框快捷入口")}</Hint>
              <Switch
                label={tr("输入框快捷入口")}
                value={enabled}
                disabled={busy || conflict}
                onValueChange={(next) => toggleMutation.mutate(next)}
              />
            </View>
          </View>

          {conflict && (
            <Banner
              tone="warning"
              action={
                <Button disabled={busy} onPress={reload}>
                  {tr("载入最新版本")}
                </Button>
              }
            >
              {tr("其他设备已更新快捷提问。你的草稿仍保留，可复制需要的内容后载入最新版本。")}
            </Banner>
          )}
          {!props.data.featureEnabled && (
            <Banner tone="accent">
              {tr(
                "主机已停用快捷提问，话术仍可编辑，但输入框不会显示入口。可在 Toolkit 功能设置中启用。",
              )}
            </Banner>
          )}
          {toggleMutation.isError && (
            <Banner tone="danger">{tr(toggleMutation.error.message)}</Banner>
          )}

          <Tabs<Tab>
            value={state.tab}
            onChange={(tab) => patch({ tab, notice: null })}
            items={[
              {
                id: "library",
                label: tr("话术库"),
                accessory: (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Chip>{state.questions.length}</Chip>
                    {dirty && (
                      <View
                        accessibilityLabel={tr("有未保存修改")}
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor: colors.statusWarning,
                        }}
                      />
                    )}
                  </View>
                ),
              },
              {
                id: "summary",
                label: tr("✦ 智能总结"),
                accessory: working ? (
                  <Chip tone="accent">{`${job.data ? jobProgress(job.data) : 0}%`}</Chip>
                ) : candidateCount ? (
                  <Chip tone="success">{tr("{0} 条候选", { "0": candidateCount })}</Chip>
                ) : undefined,
              },
            ]}
          />

          {state.notice && (
            <Hint tone={state.notice.tone === "neutral" ? undefined : state.notice.tone}>
              {state.notice.text}
            </Hint>
          )}

          {state.tab === "library" ? (
            <Library
              key={state.resetKey}
              questions={state.questions}
              saved={state.base}
              busy={busy}
              onChange={change}
              onOpenSummary={() => patch({ tab: "summary", notice: null })}
            />
          ) : (
            <Summary
              {...props}
              data={props.data}
              revision={state.revision}
              locked={conflict}
              job={job}
              existingKeys={existingKeys}
              onAdd={addCandidates}
              onSettingsSaved={(data) => {
                patch({ revision: data.revision });
                stored(data);
              }}
              onGoLibrary={() => patch({ tab: "library", notice: null })}
            />
          )}
        </View>
      </ScrollView>
      {(dirty || saveMutation.isError) && (
        <View style={{ paddingHorizontal: 16, paddingBottom: 12, paddingTop: 4 }}>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 10,
              maxWidth: 840,
              width: "100%",
              alignSelf: "center",
              paddingVertical: 10,
              paddingLeft: 16,
              paddingRight: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface2,
              shadowColor: "#000",
              shadowOpacity: 0.35,
              shadowRadius: 18,
              shadowOffset: { width: 0, height: 8 },
              elevation: 8,
            }}
          >
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor:
                  invalidCount || saveMutation.isError ? colors.statusDanger : colors.statusWarning,
              }}
            />
            <View style={{ flex: 1, minWidth: 180 }}>
              {saveMutation.isError ? (
                <Label error>{tr(saveMutation.error.message)}</Label>
              ) : invalidCount ? (
                <Label>{tr("{0} 条话术有错误，修正后才能保存", { "0": invalidCount })}</Label>
              ) : (
                <Label>
                  {tr("{0} 项未保存修改", { "0": changes.total })}
                  {changeDetails ? (
                    <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
                      {" · "}
                      {changeDetails}
                    </Text>
                  ) : null}
                </Label>
              )}
            </View>
            <Button ghost disabled={busy} onPress={discard}>
              {tr("放弃修改")}
            </Button>
            <Button
              primary
              disabled={busy || conflict || invalidCount > 0 || !dirty}
              onPress={() => saveMutation.mutate()}
            >
              {saveMutation.isPending
                ? tr("正在保存…")
                : saveMutation.isError
                  ? tr("重试保存")
                  : tr("保存")}
            </Button>
          </View>
        </View>
      )}
    </View>
  );
}
