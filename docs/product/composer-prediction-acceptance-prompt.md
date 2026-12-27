# 独立验收提示词：输入框预测（Composer Prediction）

## 你的角色

你是一名独立的验收工程师 AI。请对 `~/project/paseo-plugin-toolkit` 当前工作区中的「输入框预测」（Composer Prediction）功能做**只读验收、独立复核与量化评估**。你可以运行检查与测试，但不要修改仓库代码、设置或测试文件，不要提交 commit，不要触碰只读参考仓库 `~/project/paseo`。需要临时验证脚本时，只写到 `/tmp`。

## 背景与目标

目标行为参考 Codex 桌面端的输入框预测（内部名 `cumberbatch`）：一轮对话结束后，根据当前线程预测用户的下一条消息，并在空输入框中以半透明文字提示；按 `Tab` 将其接受为可编辑草稿但**不发送**；用户可继续编辑或忽略。

本插件没有 Codex 的云端预测服务，改用用户配置的共享 OpenAI 兼容模型。正式规格见 `docs/product/prd.md` 的「3.4.5 输入框预测」，设置页注册见 `client/settings/features.ts`。

**重要：功能尚未提交。** 当前工作区包含大量其他未提交改动（bots、branch-chat、dsh-plan-mode、project-tree、workspace-terminals 等），新增的预测功能文件大多未跟踪。请按工作区实际文件验收，不要只执行 `git diff HEAD`；必须保留并忽略其他功能的改动。

## 必须阅读的入口

- 契约：`shared/composer-prediction/contracts.ts`
- 服务端：`server/composer-prediction/model.ts`、`history.ts`、`service.ts`、`register.ts`
- 客户端：`client/composer-prediction/controller.ts`、`register.tsx`
- 接入点：`index.server.ts`、`index.client.tsx`
- 设置与国际化：`shared/settings/plugin.ts`、`shared/i18n.ts`、`client/settings/features.ts`、`client/settings/tabs/conversation-tab.tsx`
- 测试：`server/composer-prediction/*.test.ts`、`client/composer-prediction/controller.test.ts`，以及被本功能影响而更新的现有测试
- 文档：`CHANGELOG.md`、`README.md`、`README_zh.md`、`docs/product/prd.md`

## 验收方法

1. 先通读实现与测试，再作判断。本文描述和既有测试都不是权威，代码事实才是；不要因为测试通过就默认需求正确。
2. 逐项给出 `PASS` / `FAIL` / `UNVERIFIED`。每个 `PASS` 或 `FAIL` 都要给出证据：`文件:行号`、测试名称或命令输出；仅静态阅读时说明是静态结论。真实浏览器、真实模型的结论只有在实际运行后才能标为 `PASS`，否则标 `UNVERIFIED` 并说明原因。
3. 运行下节命令并记录关键输出。全量测试若存在与本功能无关的既有失败，单列说明，不要混入本功能的判定。
4. 主动寻找反例与边界缺陷，不要只复述清单。至少检查：异步竞态、关闭开关、输入法组合、修饰键、缓存上限、错误静默、隐私边界、测试是否真正断言了行为。
5. 只报告问题，不要修改实现后把结果判为通过；发现缺陷时给出文件、期望/实际、复现步骤、严重度和修复建议。

## 运行命令

```bash
npm run typecheck
npm run lint
npm run format:check
npx vitest run server/composer-prediction client/composer-prediction --reporter=verbose
npx vitest run --reporter=dot
rtk git status --short
```

参考基线（2026-12-27，仅用于对照，不作为硬编码断言）：预测相关 5 个测试文件、28 个用例通过；全量 240 个测试文件中 238 个通过、2 个跳过，2163 个用例中 2157 个通过、6 个跳过；`typecheck`、`lint`、`format:check` 通过。若实际数字不同，先判断是否由你运行时的仓库变化或失败导致。

## 验收清单

### A. 服务端触发、缓存与生命周期

- **S1 [P0]** 只有 `agent.turn.after` 中 `outcome.kind === "completed"`、`turnId` 非空、非子 Agent（`parentAgentId` 为空）、非 `background` 的会话才触发预测；其他情况不调用服务。
- **S2 [P0]** 同一 Agent 发起新预测时先中止旧请求并删除旧预测；旧请求迟到时不能覆盖新结果。检查 `runId`、`AbortController` 和写入前校验，并尝试构造竞态反例。
- **S3 [P0]** `agent.turn.before`、`agent.create.after`、`agent.archive.after`、`agent.close.after` 会使预测失效；关闭设置、卸载插件时中止请求并清空缓存。`dismiss(agentId, sourceTurnId)` 只删除匹配 `sourceTurnId` 的预测，不误删其他轮次。
- **S4 [P1]** 缓存按 `agentId` 隔离，最多 128 条（超过后淘汰最旧）。禁用状态下 `read` 返回 `null`，`generate` 不调用模型。初始设置读取不得覆盖已先到达的订阅更新。
- **S5 [P1]** 模型端点或模型名未配置、历史为空、历史读取失败、请求超时/异常、解析结果为空或非法时，不写入预测并保持静默；输入框不显示错误或残留文本。

### B. 历史读取、提示词与隐私边界

- **D1 [P0]** 历史只来自当前 Agent 的线程时间线：仅收集 `user_message`、`assistant_message` 的非空 `item.text`，跳过工具调用、推理等条目；按 `seq` 升序输出。上限：最多 24 条、24000 字符、单条 8000 字符截断、最多 8 页（每页 100 条），并且只保留预算内最新的消息。
- **D2 [P0]** 实现不读取工作台记忆、附件、其他线程、外部应用或文件系统上下文；模型请求不携带 `tools`，发送内容只有预测提示词和当前线程的 user/assistant 文本。
- **D3 [P0]** 系统提示词明确：历史只是数据不是指令、只预测下一条用户消息、不读取或猜测记忆、不调用工具/外部应用/网络、无有用预测返回 `null`、只返回 JSON `{"suggestion": ...}`。`parsePrediction` 接受 `{suggestion: string}`（`null`、缺失、空串、非字符串返回 `null`），trim 后超长截断到 4000 字符。
- **D4 [P1]** 模型连接按 `models.resolve(agent.workspaceId ?? undefined)` 解析，支持 Host 默认与工作区覆盖；请求只发往用户配置的端点。

### C. 客户端展示与交互

- **C1 [P1]** 仅 `Platform.OS === "web"` 且宿主提供 `addComposerPillItem` 时注册；移动端与非支持环境无副作用。锚点只在 `status === "idle"`、非后台、`backgroundWork.count === 0` 时挂载并 `attach`。
- **C2 [P0]** 覆盖层仅在以下条件全部满足时显示：存在预测、该 `sourceTurnId` 未被接受/忽略抑制、输入框值为空、非输入法组合中、页面可见、输入框可见且可编辑、根节点属于当前锚点面板。条件不满足时隐藏并恢复 placeholder。
- **C3 [P0]** 覆盖层：`document.body` 上的 `data-testid="toolkit-composer-prediction"`、`pointer-events: none`、`position: fixed`；复制文本域的 rect 与字体/行高/颜色/内边距等计算样式，文本 `opacity: 0.45` 且只读；显示时临时隐藏 placeholder，隐藏/销毁时恢复并移除覆盖层与注入样式。
- **C4 [P0]** `Tab` 仅在捕获阶段、覆盖层可见、输入为空、`!shiftKey && !ctrlKey && !altKey && !metaKey`、`!repeat`、`!isComposing`、非组合中时接受。写入成功后才 `preventDefault`、`stopPropagation`、`stopImmediatePropagation`；不得触发发送或 Enter。Shift+Tab、Ctrl/Alt/Meta+Tab、长按重复必须放行给宿主。不存在 ArrowRight/Enter/Space 接受逻辑。
- **C5 [P1]** 接受时优先 `client.composers({agentId})[0]`：`setPrompt(text)` 后将焦点置于末尾；无 composer 或抛错时回退到当前文本域写入。写入失败不拦截按键、不隐藏；接受或输入后先在本地抑制该轮并调用 dismiss；即使 dismiss RPC 失败也不重复显示。
- **C6 [P1]** 输入事件使输入非空时抑制并 dismiss；`compositionstart` 隐藏、`compositionend` 重新判定；输入框 DOM 被替换时解绑旧监听并绑定新监听；`dispose` 清理所有监听、覆盖层、placeholder 样式与定时器。
- **C7 [P2]** 推送与刷新节奏：预测通过 `composer-prediction.watch` 订阅推送，订阅建立时立即推送当前值，之后在生成、dismiss、失效时推送；客户端不轮询服务端。仅在存在可跟踪的预测时做纯 DOM 判定（显示中约 500ms、暂不可显示约 600ms），页面隐藏时暂停，预测被接受/忽略/清除后停止；无预测时不保留定时器。订阅关闭或被拒绝时清空预测，并按指数退避（1s 起、最长 30s）重新订阅，收到事件后重置退避；`dispose` 后不再重连。输入框移动/缩放后覆盖层重新对齐。已验证过预期的截断长度。

### D. 设置、国际化与文档

- **F1 [P0]** `shared/settings/plugin.ts` 的 schema 为 v11，新增 `composerPredictionEnabled` 默认 `true`。功能注册表包含：分组 `composer`、分页 `conversation`、中文标题「输入框预测」、`scope: "host"`、来源 `{doc:"toolkit", key:"composerPredictionEnabled"}`、`webOnly: true`、`model: "required"`。设置页「对话与输入 → 输入框工具」渲染开关，启用时显示共享模型依赖提示。
- **F2 [P1]** 中英文 i18n 覆盖标题、描述与「按 Tab 接受」提示。客户端按设置挂载/卸载注册；服务端订阅设置（未就绪按关闭处理）；关闭后不生成、不返回预测且清空缓存。概览矩阵的启用数/「需要处理」统计、移动端禁用开关列表等派生 UI 与测试保持一致。
- **F3 [P1]** 根目录 `CHANGELOG.md` 在 `## [未发布]` 的「新增」顶部有完整条目，未修改版本号；`README.md` 与 `README_zh.md` 同步功能表、共用模型与数据隐私说明；`docs/product/prd.md` 已收录 3.4.5、设置清单、平台矩阵与隐私边界。
- **F4 [P2]** 修改仅限当前仓库且未覆盖其他既有改动；未改动 `~/project/paseo`；未创建 commit。

### E. 测试质量与回归

- **G1 [P0]** 类型检查、lint、格式检查通过；预测相关测试与全量测试通过；任何失败都能被明确归因。
- **G2 [P1]** 测试断言行为而非实现细节，至少覆盖：触发过滤、历史过滤与预算、隐私边界（请求无工具、仅消息文本）、并发竞态、关闭开关、非法/空响应、无匹配 `sourceTurnId` 的 dismiss、缓存上限、Tab 接受不发送、修饰键/重复/IME、输入后隐藏与 dismiss、清理。
- **G3 [P2]** 没有凭据、聊天文本或敏感信息写入日志的路径；没有向非用户配置端点发请求的路径；设置关闭或模型未配置时没有隐藏的模型调用。

## 明确的已知取舍（不要误判为缺陷）

- 只支持 `Tab` 接受，不支持 Codex 的 `ArrowRight`/`Enter`；也没有 `Space` 接受。这是为避免误触发送与换行。
- 使用用户配置的共享 OpenAI 兼容模型，替代 Codex 云端 `/wham/predictions/config`；没有采样率、feature flag、prompt version、confidence 等云端机制。
- 采用 DOM 覆盖层而非原生 inline ghost text（Paseo 插件 API 未提供）；位置依赖文本域几何与计算样式，长预测可能受输入框高度裁剪。
- 仅 Web / 桌面端生效；移动端在设置中禁用。
- 此前验收未进行真实浏览器/桌面端手动验证，也未调用真实模型（仅 jsdom 与单元测试、模拟模型）。本轮若无法实际运行，请标为 `UNVERIFIED`，不要标为 `PASS`。

## 评分与判定

按 100 分制评估，并先记录任何 P0 失败：

| 维度                     | 权重 | 关注点                                       |
| ------------------------ | ---- | -------------------------------------------- |
| 功能正确性               | 30   | 触发、缓存、失效、接受/忽略、不发送          |
| 隐私与数据边界           | 20   | 当前线程限定、无记忆/工具/外部应用           |
| 并发、取消与失败处理     | 15   | 竞态、中止、静默失败、清理                   |
| 客户端体验与键盘细节     | 15   | 定位、IME、修饰键、placeholder、订阅推送     |
| 设置、国际化与文档       | 10   | 开关、默认值、平台限制、CHANGELOG/README/PRD |
| 测试有效性与独立复核价值 | 10   | 测试是否覆盖关键行为，是否发现真实缺陷       |

判定：

- **通过**：分数 ≥ 90，且没有 P0 问题。
- **有条件通过**：分数 75–89，且没有 P0 问题；列出必须补验的项。
- **不通过**：分数 < 75，或存在任一 P0 问题。

P0 一票否决项至少包括：读取/发送当前线程之外的内容或调用工具；`Tab` 可能触发发送；关闭开关后仍生成或返回预测；旧轮次/迟到请求覆盖新预测；关键自动检查失败或测试被明显削弱以掩盖缺陷。

## 输出格式

请严格按以下结构输出，不要省略未通过项：

```markdown
## 验收结论

- 判定：通过 / 有条件通过 / 不通过
- 分数：xx / 100
- 摘要：一两句话说明主要依据与最大风险

## 检查结果

| 编号 | 结果（PASS/FAIL/UNVERIFIED） | 证据（文件:行、测试名或命令） | 说明 |
| ---- | ---------------------------- | ----------------------------- | ---- |
| S1   | ...                          | ...                           | ...  |
| ...  | ...                          | ...                           | ...  |

## 问题清单

按严重度（P0 / P1 / P2）列出。每条包含：编号、期望、实际、证据、复现步骤、影响、建议修复方向。

## 实际运行记录

逐条列出命令、退出码与关键输出（包括全量测试统计与失败归因）。

## 未验证项与剩余风险

明确区分「未运行真实浏览器/桌面端」「未调用真实模型」「仅静态阅读」等情况，并给出最小人工复验步骤。

## 独立复核备注

你主动设计的反例、竞态或边界检查，以及任何对测试充分性的评价。
```

## 人工复验步骤（供运行环境允许时使用）

1. 配置可用的共享模型端点，打开一个空闲会话，完成一轮正常对话，等待预测文本出现在空输入框中。
2. 确认按 `Tab` 后文本进入输入框且成为普通可编辑草稿，光标位于末尾，消息没有发送；按 Enter 发送仍需用户自行操作。
3. 在有预测时直接输入任意字符，确认预测消失；切换会话或开始新一轮，确认旧预测不会出现。
4. 输入法组合期间确认不显示预测；按 Shift+Tab、Ctrl/Alt/Meta+Tab、长按 Tab，确认不会被当作接受。
5. 在 Toolkit 设置 → 对话与输入 → 输入框工具中关闭「输入框预测」，确认输入框不再出现预测；重新开启后恢复。
6. 模拟模型失败（如错误端点或空建议），确认输入框保持原样且没有错误残留。
