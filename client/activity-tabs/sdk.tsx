import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import type { ComponentType, ReactNode } from "react";
import { Platform, Text, TextInput, View } from "react-native";

export type ActivityViewProps = Pick<PluginSidebarViewProps, "theme" | "layout" | "dismiss">;

export type ActivityBadge = {
  count?: number;
  tone?: "info" | "success" | "warning" | "danger";
};

export type ActivityMenuItem = {
  id: string;
  title: string;
  run: () => void | Promise<void>;
};

/** 用户主动切换到页签的方式：点击活动栏，或命令中心与快捷键。 */
export type ActivitySelectEvent = { reason: "click" | "command" };

export type ActivityContribution = {
  id: string;
  label: string;
  icon: string;
  Component: ComponentType<ActivityViewProps>;
  tooltip?: string;
  badge?: ActivityBadge;
  menu?: readonly ActivityMenuItem[];
  legacyId?: string;
  /** 用户主动切换到本页签且右侧不是本页签的内容时调用，由扩展恢复自己的右侧页面。 */
  onSelect?: (event: ActivitySelectEvent) => void | Promise<void>;
  /** 右侧当前是否显示本页签的内容。 */
  claimed?: boolean;
  version?: 1;
};

export type ActivityTabPresentation = Pick<
  ActivityContribution,
  "icon" | "tooltip" | "badge" | "menu"
> & {
  title: string;
};

export type ActivityTabOptions = ActivityTabPresentation &
  Pick<ActivityContribution, "id" | "Component" | "legacyId" | "onSelect">;

export type ActivityTabRegistration = {
  id: string;
  update: (patch: Partial<ActivityTabPresentation>) => void;
  activate: () => boolean;
  /** 声明右侧当前显示本页签的内容，返回撤销函数。在页面可见时调用，不可见或卸载时撤销。 */
  claim: () => () => void;
  dispose: () => void;
};

const idPart = /^[a-z][a-z0-9-]*$/;
const componentKinds = new Set([
  Symbol.for("react.memo"),
  Symbol.for("react.forward_ref"),
  Symbol.for("react.lazy"),
]);

function assertPresentation({ title, icon }: ActivityTabPresentation) {
  if (typeof title !== "string" || !title.trim() || typeof icon !== "string" || !icon.trim()) {
    throw new TypeError("活动页签需要非空的 title 和 icon");
  }
}

export function registerActivityTab(
  pluginId: string,
  { id: tabId, Component, legacyId, onSelect, ...presentation }: ActivityTabOptions,
): ActivityTabRegistration {
  if (
    typeof pluginId !== "string" ||
    !idPart.test(pluginId) ||
    typeof tabId !== "string" ||
    !idPart.test(tabId)
  ) {
    throw new TypeError("插件 ID 和页签 ID 须以小写字母开头，仅使用小写字母、数字或连字符");
  }
  const component: unknown = Component;
  if (
    typeof component !== "function" &&
    !(
      component &&
      typeof component === "object" &&
      "$$typeof" in component &&
      typeof component.$$typeof === "symbol" &&
      componentKinds.has(component.$$typeof)
    )
  ) {
    throw new TypeError("活动页签需要 React 组件");
  }
  assertPresentation(presentation);

  const id = `${pluginId}.${tabId}`;
  // Paseo 的插件模板未启用 DOM 类型，只声明需要的窗口事件接口。
  const target =
    Platform.OS === "web"
      ? (globalThis as { window?: EventTarget & { CustomEvent: typeof CustomEvent } }).window
      : undefined;
  if (!target || typeof target.CustomEvent !== "function") {
    return { id, update() {}, activate: () => false, claim: () => () => {}, dispose() {} };
  }

  // 每次注册有独立的组件身份，展示更新时保持不变，重载时释放旧面板。
  const ViewComponent = (props: ActivityViewProps) => <Component {...props} />;
  let disposed = false;
  let claims = 0;
  const notify = () => target.dispatchEvent(new target.CustomEvent("paseo-activities:changed"));
  const collect = (event: Event) => {
    const detail = (event as CustomEvent<{ add?: (item: ActivityContribution) => void }>).detail;
    if (disposed || typeof detail?.add !== "function") return;
    const { title: label, icon, tooltip, badge, menu } = presentation;
    detail.add({
      id,
      label,
      icon,
      tooltip,
      badge,
      menu,
      Component: ViewComponent,
      legacyId,
      onSelect,
      claimed: claims > 0 ? true : undefined,
      version: 1,
    });
  };

  target.addEventListener("paseo-activities:collect", collect);
  notify();

  return {
    id,
    update(patch) {
      if (disposed) return;
      const next = { ...presentation, ...patch };
      assertPresentation(next);
      if (
        next.title === presentation.title &&
        next.icon === presentation.icon &&
        next.tooltip === presentation.tooltip &&
        next.badge === presentation.badge &&
        next.menu === presentation.menu
      )
        return;
      presentation = next;
      notify();
    },
    activate() {
      return (
        !disposed &&
        !target.dispatchEvent(
          new target.CustomEvent("paseo-activities:activate", {
            cancelable: true,
            detail: { id, version: 1, Component: ViewComponent },
          }),
        )
      );
    },
    claim() {
      let released = false;
      claims++;
      if (claims === 1 && !disposed) notify();
      return () => {
        if (released) return;
        released = true;
        claims--;
        if (claims === 0 && !disposed) notify();
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      target.removeEventListener("paseo-activities:collect", collect);
      notify();
    },
  };
}

export type ActivityPanelProps = Pick<ActivityViewProps, "theme"> & {
  title?: string;
  toolbar?: ReactNode;
  search?: {
    value: string;
    onChangeText: (value: string) => void;
    accessibilityLabel: string;
    placeholder?: string;
  };
  children: ReactNode;
};

export function ActivityPanel({
  theme: { colors },
  title,
  toolbar,
  search,
  children,
}: ActivityPanelProps) {
  return (
    <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      {title || toolbar ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
            paddingHorizontal: 12,
            minHeight: 36,
            gap: 8,
          }}
        >
          {title ? (
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={{ flex: 1, color: colors.foreground, fontSize: 12, fontWeight: "600" }}
            >
              {title}
            </Text>
          ) : null}
          {toolbar}
        </View>
      ) : null}
      {search ? (
        <TextInput
          {...search}
          placeholderTextColor={colors.foregroundMuted}
          style={{
            marginHorizontal: 12,
            marginBottom: 6,
            minHeight: 28,
            paddingHorizontal: 8,
            paddingVertical: 4,
            color: colors.foreground,
            backgroundColor: colors.surface1,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 4,
            fontSize: 12,
          }}
        />
      ) : null}
      {children}
    </View>
  );
}
