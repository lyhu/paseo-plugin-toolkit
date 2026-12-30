# 平台层、共享内核与功能 module 的分层

**状态**　已接受。

## 背景

平台原语长期寄居在功能目录里，例如 DOM 形状类型在 `client/chat-view/dom.ts`，Web DOM 辅助在 `client/bots/web/`，Paseo 数据目录函数 `paseoHome()` 在 `server/models/storage.ts`。其他功能只能跨目录借用，形成多处反向依赖：共享的 `client/ui` 依赖机器人功能，基础设施 `server/paseo/cli` 依赖共用 AI 模型功能。客户端、服务端和 `shared/` 的根目录还混放着若干独立文件。另有两个只做转发的兼容垫片，导致同一能力存在多条导入路径。

## 决策

`client/`、`server/`、`shared/` 内部各自分为平台层与功能 module，依赖只能自上而下：

```
index.client.tsx / index.server.ts        入口与生命周期编排
client/runtime/                           功能编排（组合根）：唯一允许聚合多个功能 module 的位置
client/<功能>/  server/<功能>/             功能 module，按 GLOSSARY 术语命名
client/ui/                                共享 UI 原语（原生风格令牌、字号、Tooltip、运行中边框）
client/ui/sidebar/                        共享侧栏原语（度量与配色、Agent 实时状态、状态点、行时间、菜单）
client/platform/  server/platform/        平台层：与具体功能无关的宿主适配
shared/<功能>/                            功能契约（RPC、schema、纯函数）
shared/core/                              共享内核：i18n、清理编排、Paseo 纯函数、版本号
```

- **`client/platform/`**
  - `web/`：极简 DOM 类型（`dom-types.ts`）、Web DOM 辅助、页面可见性。
  - `host-page/`：Paseo 网页端的输入框桥接、草稿输入框与导入 pill、路由监听。
  - `paseo/`：Paseo 客户端类型、Agent 目录、宿主外观偏好。
  - `feature/`：功能域契约 `FeatureDomain` 与按 Agent 注册的 pill。
  - `i18n.ts`：客户端唯一的语言状态源。
- **`server/platform/`**
  - `paseo/`：宿主客户端、CLI 与时间线读取。
  - `storage/`：修订版 JSON 存储、键控 JSON 存储与数据根目录 `paths.ts`。
- **依赖规则**
  - 平台层与共享内核不得导入任何功能 module。
  - `client/ui` 只依赖平台层。
  - 功能 module 之间允许单向依赖，例如设置页依赖各功能的设置组件，但不得新增环。
  - 不再保留转发垫片，每种能力只有一条导入路径。
- **功能专属代码留在功能内**：例如机器人的文件选择与读取（`client/bots/files.ts`）依赖机器人文案，不进入平台层。

## 后果

- 新功能需要的平台能力先到 `platform/` 或 `shared/core/` 中查找，没有时在这里补充，不从其他功能目录借用。
- 测试随 module 一起迁移，路径与被测 module 保持一致。`tests/bots/` 继续集中存放机器人测试。
- 发布时同步的版本号文件迁移到 `shared/core/version.ts`。
- 项目树、会话列表与机器人侧栏共用的行级原语放在 `client/ui/sidebar/`，项目树只保留自身的筛选、排序与视图切换；工作台数据层（`catalog`、`native-groups`）属于 `client/workbench/`，由项目树单向依赖。
- 目录名使用 GLOSSARY 术语：提示词增强位于 `prompt-enhancement/`（与对话展示增强 `chat-view/` 分开），会话永久删除归入 `server/session-title/deletion/`。
- `tests/architecture/layering.test.ts` 持续校验上述规则（下层不导入功能 module、client 与 server 互不依赖、module 之间无依赖环），新增违规会直接导致测试失败；全部测试文件纳入 `npm run typecheck`。
