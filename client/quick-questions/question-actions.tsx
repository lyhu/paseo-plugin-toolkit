import { tr } from "../platform/i18n";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Button } from "../ui/primitives";
import { IconAction } from "./parts";

/** 删除确认前的强制等待秒数，防止连点误删。 */
const CONFIRM_DELAY_SECONDS = 2;

export function QuestionActions({
  index,
  confirming,
  busy,
  onEdit,
  onRequestDelete,
  onCancel,
  onConfirm,
}: {
  index: number;
  confirming: boolean;
  busy: boolean;
  onEdit(): void;
  onRequestDelete(): void;
  onCancel(): void;
  onConfirm(): void;
}) {
  const [remaining, setRemaining] = useState(CONFIRM_DELAY_SECONDS);
  useEffect(() => {
    setRemaining(CONFIRM_DELAY_SECONDS);
    if (!confirming) return;
    const deadline = Date.now() + CONFIRM_DELAY_SECONDS * 1000;
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemaining(seconds);
      if (seconds === 0) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [confirming]);
  if (confirming)
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Button
          compact
          danger
          disabled={busy || remaining > 0}
          accessibilityLabel={
            remaining
              ? tr("确认删除第 {0} 条（{1} 秒后可用）", { "0": index + 1, "1": remaining })
              : tr("确认删除第 {0} 条", { "0": index + 1 })
          }
          onPress={onConfirm}
        >
          {remaining ? tr("确认删除 ({0})", { "0": remaining }) : tr("确认删除")}
        </Button>
        <Button
          compact
          ghost
          disabled={busy}
          accessibilityLabel={tr("取消删除第 {0} 条", { "0": index + 1 })}
          onPress={onCancel}
        >
          {tr("取消")}
        </Button>
      </View>
    );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
      <IconAction
        icon="Pencil"
        label={tr("{0}第 {1} 条", { "0": tr("编辑"), "1": index + 1 })}
        tooltip={tr("编辑")}
        disabled={busy}
        onPress={onEdit}
      />
      <IconAction
        icon="Trash2"
        label={tr("删除第 {0} 条", { "0": index + 1 })}
        tooltip={tr("删除")}
        disabled={busy}
        onPress={onRequestDelete}
      />
    </View>
  );
}
