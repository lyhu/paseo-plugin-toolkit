import { Platform } from "react-native";
import { useContext, useState } from "react";
import { useComposer } from "@getpaseo/plugin/client";
import { Action, Modal } from "@getpaseo/plugin/client/ui";
import { subscribeLocale, tr, useLocale } from "../platform/i18n";
import type {
  PluginButtonContentProps,
  PluginClientContext,
  PluginComposerItemProps,
} from "@getpaseo/plugin/client";
import { BOT_LABEL } from "../../shared/bots/bot";
import { observeAgents } from "../platform/paseo/agent-directory";
import { NativeBotChatScope } from "../chat-view/native-chat-context";
import { createAgentPills } from "../platform/feature/agent-pills";
import { addOrderedComposerPill } from "../platform/feature/composer-pill-order";
import { createComposerOwnerLookup, useComposerOwner } from "../prompt-enhancement/owner";
import { createDraftPill } from "./draft-pill";
import { QuickQuestionsPanel } from "./panel";
import { QuickQuestionsPopover } from "./popover";

export function registerQuickQuestions(client: PluginClientContext) {
  const draftPill = Platform.OS === "web" ? createDraftPill(client) : null;
  const botComposers = createComposerOwnerLookup(client);
  let enabled = false;
  let stopped = false;
  let unobserve: (() => void) | undefined;
  const addPanel = () =>
    client.addWorkspacePanel({
      id: "quick-questions",
      title: tr("快捷提问"),
      icon: "MessageSquareText",
      Component: QuickQuestionsPanel,
    });
  const addCommand = () =>
    client.addCommandCenterItem({
      id: "quick-questions",
      title: tr("维护快捷提问"),
      icon: "MessageSquareText",
      context: "workspace",
      onSelect: ({ openPanel }) => openPanel("quick-questions"),
    });
  let removePanel: (() => void | Promise<void>) | undefined;
  let removeCommand: (() => void | Promise<void>) | undefined;
  let removeBotItem: (() => void | Promise<void>) | undefined;
  let transition: Promise<void> = Promise.resolve();
  let epoch = 0;

  const unmountEntries = async () => {
    const panel = removePanel;
    const command = removeCommand;
    removePanel = undefined;
    removeCommand = undefined;
    await Promise.all([panel?.(), command?.()]);
  };
  const mountEntries = () => {
    removePanel = addPanel();
    removeCommand = addCommand();
  };
  const enqueue = (task: () => Promise<void>) => {
    transition = transition.then(task, task);
    return transition;
  };
  const unsubscribeLocale = subscribeLocale(() => {
    if (stopped || !enabled) return;
    const current = ++epoch;
    pills.update({ title: tr("快捷提问"), label: tr("快捷提问") });
    void enqueue(async () => {
      await unmountEntries();
      if (stopped || !enabled || current !== epoch) return;
      mountEntries();
    });
  });
  const Content = (props: PluginButtonContentProps) => (
    <QuickQuestionsPopover
      {...props}
      writePrompt={
        props.context === "agent" && props.layout.platform === "web"
          ? (text) => {
              const targets = client.composers?.({ agentId: props.agentId });
              if (targets?.length !== 1) return false;
              const target = targets[0]!;
              if (target.prompt) target.insertText(text);
              else target.setPrompt(text);
              return true;
            }
          : undefined
      }
      openMaintenance={() => {
        props.close();
        client.openPanel("quick-questions", { workspaceId: props.workspaceId });
      }}
    />
  );
  function BotQuestions(props: PluginComposerItemProps) {
    useLocale();
    const composer = useComposer();
    const scope = useContext(NativeBotChatScope);
    const composerOwner = useComposerOwner(botComposers, composer);
    const owner = scope?.hostId === props.host.id ? scope : composerOwner;
    const [open, setOpen] = useState(false);
    if (!owner?.workspaceId) return null;
    const { agentId, workspaceId } = owner;
    const title = tr("快捷提问");
    return (
      <>
        <Action title={title} icon="MessageSquareText" onPress={() => setOpen(true)} />
        {open && (
          <Modal title={title} open onOpenChange={setOpen}>
            <Modal.Content contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 16 }}>
              <QuickQuestionsPopover
                {...props}
                variant="modal"
                context="agent"
                agentId={agentId}
                workspaceId={workspaceId}
                close={() => setOpen(false)}
                writePrompt={(text) => {
                  if (composer.prompt) composer.insertText(text);
                  else composer.setPrompt(text);
                  return true;
                }}
                openMaintenance={() => {
                  setOpen(false);
                  client.openPanel("quick-questions", { workspaceId, agentId });
                }}
              />
            </Modal.Content>
          </Modal>
        )}
      </>
    );
  }
  const unmountBotItem = () => {
    const remove = removeBotItem;
    removeBotItem = undefined;
    botComposers.dispose();
    return remove?.();
  };
  const pills = createAgentPills((agent) =>
    addOrderedComposerPill(client, "quick-questions", {
      id: `quick-questions-${agent.id}`,
      workspaceId: agent.workspaceId!,
      agentId: agent.id,
      button: {
        title: tr("快捷提问"),
        label: tr("快捷提问"),
        icon: "MessageSquareText",
        behavior: { kind: "popover", Content },
      },
    }),
  );
  async function dispose() {
    if (stopped) {
      await transition;
      return;
    }
    unsubscribeLocale();
    stopped = true;
    enabled = false;
    epoch++;
    unobserve?.();
    unobserve = undefined;
    draftPill?.dispose();
    pills.dispose();
    await Promise.all([unmountBotItem(), enqueue(unmountEntries)]);
  }
  return {
    setEnabled(next: boolean) {
      if (stopped || next === enabled) return;
      enabled = next;
      const current = ++epoch;
      draftPill?.setEnabled(next);
      pills.setEnabled(next);
      if (next) {
        removeBotItem = client.addComposerItem?.({
          id: "bot-quick-questions",
          Component: BotQuestions,
        });
        unobserve = observeAgents(client.paseo, {
          upsert(agent) {
            if (removeBotItem && agent.labels?.[BOT_LABEL] && !agent.archivedAt) {
              pills.unregisterAgent(agent.id);
              botComposers.register(agent);
            } else {
              botComposers.unregister(agent.id);
              pills.registerAgent(agent);
            }
          },
          remove(id) {
            botComposers.unregister(id);
            pills.unregisterAgent(id);
          },
        });
        void enqueue(async () => {
          await unmountEntries();
          if (stopped || !enabled || current !== epoch) return;
          mountEntries();
        });
      } else {
        unobserve?.();
        unobserve = undefined;
        pills.dispose();
        void unmountBotItem();
        void enqueue(unmountEntries);
      }
    },
    dispose,
  };
}
