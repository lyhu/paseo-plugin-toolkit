# Toolkit Tab v1 接入指南

Toolkit Tab 为独立的 Paseo 客户端插件在桌面端和网页端的新版侧栏添加活动页签。用户在 Toolkit 设置中启用工作台和本设备的新版侧栏，再在 Paseo **设置 → 侧边栏 → 侧边栏视图** 选择对应的工作台视图。启用扩展插件后，Toolkit 会在当前窗口发现它提供的页签。

## 运行示例

1. 在 daemon 所在机器上运行 `paseo plugin init /absolute/path/to/activity-tab-example`，在生成的目录中运行 `npm install`。确认 `paseo-plugin.json` 的 `id` 是 `activity-tab-example`。
2. 将 [SDK 源文件](../client/activity-tabs/sdk.tsx) 复制为插件的 `client/sdk.tsx`，将 [巡检清单示例](../examples/activity-tabs/example.tsx) 复制为同目录下的 `client/example.tsx`。将插件根目录的 `index.client.tsx` 改为以下内容。

   ```tsx
   export { default } from "./client/example";
   ```

3. 在插件目录运行 `npm run typecheck`，再通过 `paseo plugin install /absolute/path/to/activity-tab-example` 安装。若需要启用插件功能或批准客户端插件，按 Paseo 的安装流程操作。[Paseo 插件入门](https://paseo.sh/docs/plugins)
4. 在工作台活动栏打开「巡检清单」，尝试搜索和清空搜索。右键点击页签并执行「清除巡检提醒」可清掉角标。也可以从 Paseo 命令中心运行「打开巡检清单」。停用或重新加载示例插件时，页签会随客户端入口释放和重新注册。

`sdk.tsx` 随插件客户端代码一起编译。它只使用 Paseo 提供的 React 运行时和 React Native 组件。注册调用放在客户端入口或由入口管理的生命周期内，并在入口清理函数中调用 `dispose()`。如果注册页签之后还有可能抛错的初始化步骤，在 `catch` 中释放已注册的页签，再抛出异常。示例中的命令注册演示了这种清理方式。

## 用户操作与命令

- 拖动或在右键菜单中上移、下移可见页签。右键菜单也可以用 Shift+F10 打开。按设备和配置 Host 保存选择、显隐和顺序。至少保留一个可见入口。「重置活动栏布局」恢复默认顺序与显隐，保留单独设置的快捷键。
- 选中页签被隐藏时，优先改选可见的项目，其次选第一项。扩展暂时离开时保留原选择，若没有其他可见项则临时显示项目。插件恢复后，用户后续的主动选择优先。隐藏的扩展不会因激活请求而自行显示。
- 新版侧栏挂载期间，命令中心可运行「切换到上一个页签」「切换到下一个页签」或「切换到页签」。对应的动作标识为 `activity.previous`、`activity.next` 和 `activity.select.<完整页签标识>`，由 Paseo 添加 Toolkit 命名空间。只循环可见项。Paseo 0.22.1 和 0.22.4 的命令中心按当前工作区所在 Host 读取命令，无工作区时使用当前路由的 Host。如果工作区与提供侧栏的 Toolkit 位于不同 Host，切换命令可能未列出，仍可直接点击页签。
- 右键点击可见页签，在「设置页签快捷键」中为当前页签或前后切换填写 Paseo 组合键，例如 `Mod+Alt+J`。初始全部留空，不占用任何组合键。编辑器同时列出其他已绑定的页签，清空并保存可移除绑定，包括已卸载插件保留的快捷键。请避免与其他命令冲突。宿主不支持快捷键时仍能点击页签。
- Paseo 0.22.1 和 0.22.4 无法通过公开接口单独收起导航树并保留活动栏。重复点击当前项保留原有导航树；右侧不属于该页签时按下文「联动右侧工作区」恢复右侧。

## 联动右侧工作区

桌面端与 Web 端新版侧栏（非紧凑布局）中，点击活动页签会同时把右侧切回该页签上次显示的内容；右侧内容的归属变化时，左侧也跟随切换。可在「设置 → 工作台」关闭「切换活动页签时同步右侧工作区」，按设备保存，默认开启。

- **点击其他页签**：恢复该页签上次的右侧内容。项目记到工作区一级（记忆失效时取最近活跃且可达的工作区），并在导航树中定位；机器人记到具体页面（失效时取侧栏选中的会话，再退回机器人首页）；扩展页签调用其 `onSelect`，未提供时只切换左侧。
- **按住 ⌥/Alt 点击**，或右键选择「仅切换导航」：只切换左侧。
- **反向联动**：只在右侧归属变化的那一刻触发；归属未知、恢复后 2 秒内尚未到达预期归属、正在侧栏搜索框输入时不触发。
- 启动、隐藏或卸载页签导致的自动改选不导航。紧凑布局与经典侧栏不联动。
- Paseo 打开页面会新增一条浏览历史，后退时会经过联动产生的页面。

扩展页签通过两个可选接口参与联动：

```tsx
const tab = registerActivityTab("monitor", {
  id: "status",
  title: "服务状态",
  icon: "Activity",
  Component: StatusView,
  // 用户点击或用命令切到本页签、且右侧不属于本页签时调用，用于打开本页签上次的右侧页面。
  onSelect: ({ reason }) => client.openScreen({ screenId: "status" }),
});

// 右侧页面可见时声明归属，不可见或卸载时撤销。
useEffect(() => (visible ? tab.claim() : undefined), [visible]);
```

- `onSelect({ reason })`：`reason` 为 `"click"` 或 `"command"`。可返回 Promise，抛错或拒绝只影响右侧恢复。不提供时保持只切换左侧。
- `claim()`：返回撤销函数，可重复调用并分别撤销。声明期间右侧归属本页签：再次点击本页签不重复打开页面，用户从别处打开该页面时左侧跟随切到本页签。未声明的页面归属未知，不触发反向联动。

## 注册与生命周期

```tsx
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Text } from "react-native";
import { registerActivityTab, type ActivityViewProps } from "./client/sdk";

function StatusView({ theme }: ActivityViewProps) {
  return <Text style={{ color: theme.colors.foreground }}>所有服务正常</Text>;
}

export default function contribute(_client: PluginClientContext) {
  const tab = registerActivityTab("monitor", {
    id: "status",
    title: "服务状态",
    icon: "Activity",
    Component: StatusView,
  });
  return tab.dispose;
}
```

传入 `paseo-plugin.json` 中的插件 ID，再为页签选一个稳定的 ID。两段都以小写字母开头，可以包含小写字母、数字或连字符。例中的完整标识是 `monitor.status`，另一插件的 `database.status` 可以同时注册。多个 Host 在同一窗口提供相同标识时，活动栏只显示第一个有效实例。其余实例的 `activate()` 返回 `false`。首个实例注销后，下一项自动接替。图标使用 Paseo `Icon` 组件支持的名称。

| 返回值          | 用法                                                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | 完整页签标识。Toolkit 使用它关联当前设备的排列、显隐和选中偏好。                                                                                   |
| `update(patch)` | 更新 `title`、`icon`、`tooltip`、`badge` 或 `menu`，保留面板类型和已挂载状态。要清除可选值，将对应字段显式设为 `undefined`。                       |
| `activate()`    | 从点击、命令等用户操作中请求显示本页签，返回当前活动栏是否接受。没有匹配的活动栏或注册已释放时返回 `false`。后台事件可直接调用 `update` 更新角标。 |
| `claim()`       | 声明右侧当前显示本页签的内容，返回撤销函数。见「联动右侧工作区」。                                                                                 |
| `dispose()`     | 注销页签，多次调用只释放一次。重新运行插件客户端入口时可以使用原标识注册。                                                                         |

### 角标、提示与菜单

```ts
tab.update({
  tooltip: "有待确认的状态变更",
  badge: { count: 3, tone: "warning" },
  menu: [{ id: "clear", title: "清除提醒", run: () => tab.update({ badge: undefined }) }],
});
```

- `tooltip` 是可选的悬停提示，省略时使用页签标题。
- `badge` 支持整数计数和语义颜色 `info`、`success`、`warning`、`danger`。省略 `count` 显示状态点，大于 `99` 的计数显示 `99+`。
- `menu` 各项提供本页签内唯一的 `id`、`title` 和同步或异步的 `run`。插件操作显示在右键菜单上部，Toolkit 的显隐和重置操作显示在下部。

### 面板组件

`ActivityViewProps` 含 Paseo 侧边栏的 `theme`、`layout` 和 `dismiss`。`Component` 可以使用 SDK 的 `ActivityPanel` 布局，或用插件自己的组件构建内容。`ActivityPanel` 接收 `theme`、`children`，可选 `title`、`toolbar` 和 `search`。`toolbar` 接收任意 React 节点，`search` 接收 `value`、`onChangeText`、`accessibilityLabel` 和可选的 `placeholder`，由面板管理搜索和过滤状态。

在插件客户端入口获取业务上下文，按需传给面板。要打开右侧页面，使用 Paseo 的 `addScreen`、`addWorkspacePanel` 等接口注册，由插件管理这些资源与页签的清理。[Paseo 插件 API](https://paseo.sh/docs/reference/plugins)

## 从未版本化的页签迁移

Toolkit 继续发现旧格式 `id`、`label`、`icon`、`Component`。现有插件改用 SDK 时，在注册中传入 `legacyId` 指向原有的完整标识，例如 `legacyId: "monitor-status"`，旧标识已空闲且只有一个迁移目标时，Toolkit 将它解析为 `monitor.status`。为避免分批加载时过早迁移，只有用户选择页签或更改布局后才保存新标识。升级后，后续变更标题和图标时继续使用原插件 ID 和页签 ID。

SDK 使用活动发现事件发布 v1 记录。Toolkit 跳过未知主版本和无效记录，每个活动标识保留第一个有效贡献，`projects` 和 `bots` 留给内置页签。活动标识用于匹配贡献和偏好，所有扩展仍在 Paseo 客户端的插件环境中执行。
