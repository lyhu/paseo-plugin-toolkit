import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { initializePersonalAI } from "../../shared/workbench/ai";
import { Action, Copy, WorkbenchTheme } from "./components";
import { tr, useLocale } from "../i18n";

export function KnowledgeSpaceEntry(props: PluginScreenProps & { client: PluginClientContext }) {
  useLocale();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const active = useRef(true);
  const busy = useRef(false);
  const open = async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      if (!props.navigation) throw new Error(tr("请更新 Paseo 后打开知行空间。"));
      const ai = await props.client.rpc(initializePersonalAI, {});
      if (!ai.serverId || !ai.workspaceId) throw new Error(tr("知行空间尚未准备好，请重试。"));
      if (active.current)
        props.navigation.openWorkspace({ serverId: ai.serverId, workspaceId: ai.workspaceId });
    } catch (cause) {
      if (active.current) setError(String(cause));
    } finally {
      busy.current = false;
      if (active.current) setPending(false);
    }
  };
  useEffect(() => {
    active.current = true;
    void open();
    return () => {
      active.current = false;
    };
  }, []);
  return (
    <WorkbenchTheme.Provider value={props.theme}>
      <View
        style={{
          flex: 1,
          padding: props.layout.compact ? 16 : 24,
          gap: 16,
          backgroundColor: props.theme.colors.surface0,
        }}
      >
        <Copy strong size={22}>
          {tr("知行空间")}
        </Copy>
        <Copy muted>{tr("正在打开原生工作区…")}</Copy>
        {!!error && <Copy danger>{error}</Copy>}
        {!!error && (
          <Action
            disabled={pending}
            onPress={() => {
              void open();
            }}
          >
            {tr("重试")}
          </Action>
        )}
      </View>
    </WorkbenchTheme.Provider>
  );
}
