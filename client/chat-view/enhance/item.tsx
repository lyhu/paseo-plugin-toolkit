import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator } from "react-native";
import {
  useComposer,
  type PluginClientContext,
  type PluginComposerItemProps,
  type PluginIcon,
  type PluginIconProps,
} from "@getpaseo/plugin/client";
import {
  Action,
  Modal,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import type { TranslationKey } from "../../../shared/chat-view/i18n";
import { t } from "../../../shared/chat-view/i18n";
import { useLocale } from "../locale";
import { enhanceProblem, enhanceProblemMessage, submitEnhanceIntent } from "./intent";
import { useComposerOwner, type ComposerOwnerLookup } from "./owner";
import { enhanceReasonMessage } from "./present";
import { createEnhanceSession, type EnhanceSession, type EnhanceStatus } from "./session";
import { attachToast } from "./toast";
import {
  enhancePromptRpc,
  previewEnhanceRpc,
  type EnhancePreview,
  type EnhanceRequest,
} from "../../../shared/chat-view/enhance";

export interface EnhanceItemDependencies {
  client: Pick<PluginClientContext, "rpc" | "composers">;
  lookup: ComposerOwnerLookup;
  /** 每个 Agent 一份共享会话：输入框操作与 `/enhance` 用的是同一份状态。 */
  sessionForAgent(agentId: string): EnhanceSession;
}

function EnhanceLoadingIcon({ size, color }: PluginIconProps) {
  return <ActivityIndicator size={size} color={color} />;
}

const STATUS_VIEW: Record<EnhanceStatus, { titleKey: TranslationKey; icon: PluginIcon }> = {
  idle: { titleKey: "enhance.actionTitle", icon: "Sparkles" },
  loading: { titleKey: "enhance.loadingTitle", icon: EnhanceLoadingIcon },
  applied: { titleKey: "enhance.undoTitle", icon: "Undo2" },
  error: { titleKey: "enhance.retryTitle", icon: "RotateCcw" },
};

/**
 * 每个输入框一个常驻操作。宿主会在每个带输入框的界面重新挂载本组件；
 * Agent 输入框通过 owner lookup 共享 agent/workspace 范围与 `/enhance` 的会话，
 * 草稿输入框拿不到身份，只能用组件内的一份会话并省略工作区。
 */
export function createEnhanceComposerItem({
  client,
  lookup,
  sessionForAgent,
}: EnhanceItemDependencies) {
  return function EnhanceComposerItem({ host }: PluginComposerItemProps) {
    const composer = useComposer();
    const locale = useLocale();
    const toast = useToast();
    const owner = useComposerOwner(lookup, composer);

    const latestComposer = useRef(composer);
    latestComposer.current = composer;
    const [draftSession] = useState(() =>
      createEnhanceSession({
        rpc: (input) => client.rpc(enhancePromptRpc, input),
        getComposer: () => latestComposer.current,
      }),
    );
    const session = owner ? sessionForAgent(owner.agentId) : draftSession;
    useSyncExternalStore(session.subscribe, session.getState, session.getState);
    const status = session.view(composer.prompt);

    // 文本一变就作废挂起的加载/失败态与还原态，迟到的响应也不会再落地。
    useEffect(() => {
      session.sync(composer.prompt);
    }, [session, composer.prompt]);

    // 斜杠命令的 onSubmit 拿不到 useToast，这里把句柄借给它。
    useEffect(() => attachToast(toast), [toast]);

    const problem = enhanceProblem(composer.prompt);
    const view = STATUS_VIEW[status];
    const title =
      status === "idle" && problem === "tooLong"
        ? enhanceProblemMessage(locale, problem)
        : t(locale, view.titleKey);
    const disabled =
      status === "loading" || ((status === "idle" || status === "error") && problem !== undefined);

    const [preview, setPreview] = useState<EnhancePreview>();
    const [exclude, setExclude] = useState<string[]>([]);
    const [draftOnly, setDraftOnly] = useState(false);
    const request = useRef(0);
    useEffect(() => {
      setPreview(undefined);
      return () => {
        request.current++;
      };
    }, [composer.prompt, owner?.agentId, owner?.workspaceId, host.id, status]);
    const showPreview = async () => {
      const token = ++request.current;
      try {
        const data = await client.rpc(previewEnhanceRpc, { workspaceId: owner?.workspaceId });
        if (token !== request.current) return;
        setExclude([]);
        setDraftOnly(false);
        setPreview(data);
      } catch {
        if (token === request.current) toast.error(t(locale, "enhance.unavailable"));
      }
    };
    const onPress = async (selection?: EnhanceRequest["preview"]) => {
      setPreview(undefined);
      if (status === "loading") return;
      if (status === "applied") {
        const undo = session.undo();
        if (undo.kind === "failed") toast.error(enhanceReasonMessage(locale, undo.reason));
        return;
      }
      await submitEnhanceIntent(
        { kind: "button", prompt: composer.prompt },
        {
          session,
          locale,
          scope: owner,
          preview: selection,
          notify: (level, message) => {
            if (level === "info") toast.show(message, { variant: "info" });
            else toast.error(message);
          },
        },
      );
    };

    const material = (path: string, label: string) => (
      <SettingsSwitch
        key={path}
        label={label}
        disabled={draftOnly}
        value={!draftOnly && !exclude.includes(path)}
        onValueChange={(include) =>
          setExclude((previous) =>
            include ? previous.filter((item) => item !== path) : [...previous, path],
          )
        }
      />
    );
    return (
      <>
        <Action
          title={title}
          icon={view.icon}
          disabled={disabled}
          onPress={() => {
            void onPress();
          }}
        />
        {!disabled && status !== "applied" && (
          <Action
            title={t(locale, "enhance.preview")}
            icon="Eye"
            onPress={() => void showPreview()}
          />
        )}
        {preview && (
          <Modal
            open
            title={t(locale, "enhance.preview")}
            onOpenChange={(open) => {
              if (!open) setPreview(undefined);
            }}
          >
            <Modal.Content>
              <SettingsCard>
                <SettingsSwitch
                  label={t(locale, "enhance.draftOnly")}
                  value={draftOnly}
                  onValueChange={setDraftOnly}
                />
                {preview.profileBytes > 0 &&
                  material("profile", t(locale, "enhance.facts", { bytes: preview.profileBytes }))}
                {preview.references.map(({ path, bytes }) =>
                  material(path, path + " (" + bytes + " B)"),
                )}
                {preview.skipped?.length ? (
                  <SettingsRow
                    label={t(locale, "enhance.skipped", { files: preview.skipped.join("、") })}
                    hint={t(locale, "enhance.skippedHint")}
                  />
                ) : null}
                <SettingsAction
                  label={t(locale, "enhance.model", { model: preview.model })}
                  hint={host.label}
                  actionLabel={t(locale, "enhance.actionTitle")}
                  onPress={() =>
                    void onPress({ fingerprint: preview.fingerprint, exclude, draftOnly })
                  }
                />
              </SettingsCard>
            </Modal.Content>
          </Modal>
        )}
      </>
    );
  };
}
