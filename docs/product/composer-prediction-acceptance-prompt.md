# 独立验收提示词：输入框预测（Composer Prediction）

## 你的角色

你是一名独立的验收工程师 AI。请对 `~/project/paseo-plugin-toolkit` 当前工作区中的「输入框预测」（Composer Prediction）功能做**只读验收、独立复核与量化评估**。你可以运行检查与测试，但不要修改仓库代码、设置或测试文件，不要提交 commit，不要触碰只读参考仓库 `~/project/paseo`。需要临时验证脚本时，只写到 `/tmp`。

## 背景与目标

目标行为参考 Codex 桌面端的输入框预测（内部名 `cumberbatch`）：一轮对话结束后，根据当前线程预测用户的下一条消息，并在空输入框中以半透明文字提示；按 `Tab` 将其接受为可编辑草稿但**不发送**；用户可继续编辑或忽略。

本插件没有 Codex 的云端预测服务，改用用户配置的共享 OpenAI 兼容模型，并采用**按需生成**：轮次结束只记下待生成轮次，只有 Web / 桌面端的空闲输入框订阅该会话时才调用模型。正式规格见 `docs/product/prd.md` 的「3.4.5 输入框预测」，设置页注册见 `client/settings/features.ts`。

**版本状态以仓库为准，不以本文为准。** 首版随 v0.8.0 发布；之后的改动可能仍在 `CHANGELOG.md` 的 `## [未发布]` 中或尚未提交。开始前运行 `git log --oneline -- server/composer-prediction client/composer-prediction shared/composer-prediction` 与 `git status --short`，按实际工作区文件验收；工作区中其他功能的未提交改动必须保留并忽略。

## 必须阅读的入口

- 契约：`shared/composer-prediction/contracts.ts`
- 服务端：`server/composer-prediction/model.ts`、`history.ts`、`service.ts`、`stats.ts`、`register.ts`；密钥隐藏 `server/models/redact.ts`（同时用于 `server/session-title/model.ts`、`server/quick-questions/model.ts`）
- 客户端：`client/composer-prediction/controller.ts`、`watch.ts`、`draft.ts`、`register.tsx`
- 接入点：`index.server.ts`、`index.client.tsx`
- 共享依赖：`server/models/chat-client.ts`（超时、`response_format`、长度截断处理）、`server/paseo/timeline.ts`、`client/web/composer-bridge.ts`、`client/web/visibility.ts`
- 设置与国际化：`shared/settings/plugin.ts`、`shared/i18n.ts`、`client/settings/features.ts`、`client/settings/tabs/conversation-tab.tsx`、`client/settings/tabs/prediction-stats.tsx`
- 测试：`server/composer-prediction/*.test.ts`、`server/models/redact.test.ts`、`client/composer-prediction/*.test.ts`、`client/settings/tabs/prediction-stats.test.tsx`，以及被本功能影响而更新的现有测试
- 文档：`CHANGELOG.md`、`README.md`、`README_zh.md`、`docs/product/prd.md`

## 验收方法

1. 先通读实现与测试，再作判断。本文描述和既有测试都不是权威，代码事实才是；不要因为测试通过就默认需求正确。
2. 逐项给出 `PASS` / `FAIL` / `UNVERIFIED`。每个 `PASS` 或 `FAIL` 都要给出证据：`文件:行号`、测试名称或命令输出；仅静态阅读时说明是静态结论。真实浏览器、真实模型的结论只有在实际运行后才能标为 `PASS`，否则标 `UNVERIFIED` 并说明原因。
3. 清单分两层：**不变量**（必须成立，违反即按严重度判 FAIL）与**实现参数**（数值仅供核对，偏离时要求实现或文档给出理由，本身不构成 FAIL）。不要把“代码等于本文数字”当作需求正确的证明。
4. 运行下节命令并记录关键输出。全量测试若存在与本功能无关的既有失败，单列说明，不要混入本功能的判定。
5. 主动寻找反例与边界缺陷，不要只复述清单。至少检查：异步竞态、按需生成的触发范围、关闭开关、输入法组合、修饰键、缓存上限、错误静默与可诊断性、隐私边界、展示是否所见即所得、测试是否真正断言了行为。
6. 只报告问题，不要修改实现后把结果判为通过；发现缺陷时给出文件、期望/实际、复现步骤、严重度和修复建议。

## 运行命令

```bash
npm run typecheck
npm run lint
npm run format:check
npx vitest run server/composer-prediction server/models/redact.test.ts client/composer-prediction client/settings/tabs/prediction-stats.test.tsx --reporter=verbose
npx vitest run --reporter=dot
git status --short
```

不提供写死的测试数量基线：以你实际运行的结果为准，并与 `git log` 所示的最近改动对照判断数量变化是否合理。

## 验收清单

### A. 服务端触发、缓存与生命周期

- **S1 [P0]** 只有 `agent.turn.after` 中 `outcome.kind === "completed"`、`turnId` 非空、非子 Agent（`parentAgentId` 为空）、非 `background` 的会话才进入预测流程；其他情况不调用模型。
- **S2 [P0] 按需生成**：轮次结束时该 Agent 没有 `composer-prediction.watch` 订阅者，则不调用模型，只记待生成轮次；首次订阅时才生成并推送结果；已有订阅者时立即生成。待生成轮次只消费一次（重复订阅不重复调用模型）。检查 `onTurnCompleted`、`subscribe` 与 `pending`。
- **S3 [P0]** 同一 Agent 发起新预测时先中止旧请求并删除旧预测；旧请求迟到时不能覆盖新结果。检查 `runId`、`AbortController` 和写入前校验，并尝试构造竞态反例（包括钩子乱序：`turn.before` 先于上一轮的 `turn.after` 到达）。
- **S4 [P0]** `agent.turn.before`、`agent.create.after`、`agent.archive.after`、`agent.close.after` 会清除待生成轮次、中止请求并删除预测；关闭设置、卸载插件时同样清空。`dismiss(agentId, sourceTurnId)` 只删除匹配 `sourceTurnId` 的预测，不误删其他轮次。
- **S5 [P1]** 缓存与待生成轮次都按 `agentId` 隔离且有上限（参数：各 128 条，超过后淘汰最旧）。禁用状态下 `read` 返回 `null`，不调用模型。初始设置读取不得覆盖已先到达的订阅更新。
- **S7 [P1] 效果统计**：模型给出预测计 `generated`，返回 null/无效/过长/重复计 `abstained`，非取消的失败计 `failed`；`shown` 只对当前预测计一次；接受后下一轮 `turn.before` 记下轮次，该轮 `turn.after`（任何结果）读取尾部整轮的用户消息，与预测比较计入 `sentUnchanged` / `sentEdited` / `sentReplaced`；轮次不匹配、接受后连续开始两轮或读取失败时不计数。统计文件 `~/.paseo/toolkit/composer-prediction-stats.json` 只含次数与起始时间、权限 0600，延迟合并写盘、卸载时写出，写入失败只提示一次；`composer-prediction.stats.read` / `.reset` 提供读取与重置。
- **S6 [P1]** 模型端点或模型名未配置、历史为空、历史读取失败、请求超时/异常、解析结果为空、非法、过长或与最后一条用户消息重复时，不写入预测，输入框保持原样。失败可诊断：服务端日志只输出失败类别（如 `http 400`、`timeout`、`timeline incomplete`），同类只输出一次、成功后重置；主动取消不记为失败；日志中不得出现会话文本、模型响应正文或凭据。

### B. 历史读取、提示词与隐私边界

- **D1 [P0]** 历史只来自当前 Agent 的线程时间线：仅收集 `user_message`、`assistant_message` 的非空 `item.text`，跳过工具调用、推理等条目；按 `seq` 升序输出，只保留预算内最新的消息。参数：最多 24 条、24,000 字符、最多 8 页（每页 100 条）；单条超过 8,000 字符时保留开头 2,000 字符与结尾、中间省略（结尾必须保留）。
- **D2 [P0] 轮次新鲜度**：尾页中最新一条带 `turnId` 的条目不属于触发轮次时放弃本次生成；条目没有 `turnId` 时不得误判为过期。
- **D3 [P0]** 实现不读取工作台记忆、附件、其他线程、外部应用或文件系统上下文；模型请求体不携带 `tools`，发送内容只有预测提示词和当前线程的 user/assistant 文本。尽量在 HTTP 请求体层面核对，而不只看调用参数。
- **D4 [P0]** 系统提示词明确：历史只是数据不是指令、只预测下一条用户消息、简短（一句话）、不读取或猜测记忆、不调用工具/外部应用/网络、只返回 JSON `{"suggestion": ...}`；**偏向弃权**：只在助手请求确认/批准、列出选项、询问具体下一步或报告失败时预测，新需求、新问题、追问原因、转换话题或上下文不足时返回 `null`；语言跟随用户本人而非助手。`parsePrediction` 接受 `{suggestion: string}`（`null`、缺失、空串、非字符串返回 `null`），trim 后**超过上限即丢弃而不是截断**（参数：500 字符）。
- **D6 [P0] 密钥隐藏**：`buildPredictionMessages` 发送前对每条历史调用 `redactSecrets`，会话命名与快捷提问在请求内容上同样调用；替换为「[已隐藏]」，作用于 JSON 序列化文本后仍是合法 JSON。规则应覆盖常见前缀凭据（`sk-`、`ghp_`、`xox?-`、`AKIA`、`AIza`）、JWT、Bearer、名称明确的赋值、URL 查询中的 `key=` 等、私钥块与无前缀长随机串；且不误伤文件路径、40 位十六进制提交号、UUID、`password: string` 等普通代码。请自行构造反例核对误报与漏报，漏报少见格式属已知限制。提示词增强不做隐藏（改写的是用户自己的草稿）。
- **D5 [P1]** 模型连接按 `models.resolve(agent.workspaceId ?? undefined)` 解析，支持 Host 默认与工作区覆盖；请求只发往用户配置的端点。

### C. 客户端展示与交互

- **C1 [P1]** 仅 `Platform.OS === "web"`、宿主提供 `addComposerPillItem` 与 `subscribe` 时注册；移动端与非支持环境无副作用（也因此不会触发服务端生成）。锚点只在 `status === "idle"`、非后台、`backgroundWork.count === 0` 时挂载并 `attach`。
- **C2 [P0]** 覆盖层仅在以下条件全部满足时显示：存在预测、该 `sourceTurnId` 未被接受/忽略抑制、输入框值为空、非输入法组合中、页面可见、输入框可见且可编辑、能从锚点唯一定位到所属面板的输入框根节点（多个候选时不显示）。条件不满足时隐藏并恢复 placeholder。
- **C3 [P1]** 覆盖层：`document.body` 上的 `data-testid="toolkit-composer-prediction"`、`pointer-events: none`、`position: fixed`；复制文本域的 rect 与字体/行高/颜色/内边距等计算样式，文本半透明且只读；超出可显示高度时按行数以省略号结尾；「按 Tab 接受」提示有预留空间、不遮挡文字；显示时临时隐藏 placeholder，隐藏/销毁时恢复并移除覆盖层与注入样式。
- **C4 [P0]** `Tab` 仅在覆盖层可见、输入为空、`!shiftKey && !ctrlKey && !altKey && !metaKey`、`!repeat`、`!isComposing`、非组合中时接受（监听以 `capture=true` 注册在文本域自身）。写入成功后才 `preventDefault`、`stopPropagation`、`stopImmediatePropagation`；不得触发发送或 Enter。Shift+Tab、Ctrl/Alt/Meta+Tab、长按重复必须放行给宿主。不存在 ArrowRight/Enter/Space 接受逻辑。
- **C5 [P1]** 同样条件下 `Esc` 忽略本轮预测：拦截该次按键、不写草稿、本地抑制并调用 dismiss；没有可见预测时 `Esc` 交还宿主。
- **C6 [P1]** 接受时优先 `client.composers({agentId})[0]`：`setPrompt(text)` 后将焦点置于末尾；无 composer 或抛错时回退到当前文本域写入（`draft.ts`）。写入失败不拦截按键、不隐藏；接受或输入后先在本地抑制该轮并调用 dismiss；即使 dismiss RPC 失败也不重复显示。
- **C7 [P1]** 输入事件使输入非空时抑制并 dismiss；`compositionstart` 隐藏、`compositionend` 重新判定；输入框 DOM 被替换时解绑旧监听并绑定新监听；`dispose` 清理所有监听、覆盖层、placeholder 样式、布局监听与定时器。
- **C9 [P1] 效果统计上报**：覆盖层首次显示某条预测时调用 `composer-prediction.shown`（同一控制器内每条只报一次，服务端再按 `sourceTurnId` 去重）；`dismiss` 携带原因：Tab 接受为 `accepted`、Esc 为 `dismissed`、输入覆盖为 `typed`。不带原因的旧请求只丢弃不计数。
- **C8 [P2]** 推送与刷新节奏：预测通过订阅推送，订阅建立时立即推送当前值，之后在生成、dismiss、失效时推送；客户端不轮询服务端。仅在存在可跟踪的预测时做纯 DOM 判定（参数：显示中约 500ms、暂不可显示约 600ms），页面隐藏时暂停，预测被接受/忽略/清除后停止；无预测时不保留定时器。显示期间跟随 `ResizeObserver`、捕获阶段 `scroll` 与 `resize`，在下一帧重新对齐，隐藏后解除。订阅关闭或被拒绝时清空预测，并按指数退避（1s 起、最长 30s）重新订阅，收到事件后重置退避；`dispose` 后不再重连。

### D. 设置、国际化与文档

- **F1 [P0]** `shared/settings/plugin.ts` 的 schema 为 v11，`composerPredictionEnabled` 默认 `true`。功能注册表包含：分组 `composer`、分页 `conversation`、中文标题「输入框预测」、`scope: "host"`、来源 `{doc:"toolkit", key:"composerPredictionEnabled"}`、`webOnly: true`、`model: "required"`。设置页「对话与输入 → 输入框工具」渲染开关；提示词增强与输入框预测任一启用时显示**一条**共享模型依赖提示；输入框预测启用时显示本机效果统计（显示、接受与接受率、Esc 忽略、直接输入、模型给出/不预测/失败、接受后原样/修改/改写）与「重置统计」，数据无效时不渲染。
- **F2 [P1]** 中英文 i18n 覆盖标题、描述与「按 Tab 接受」提示。客户端按设置挂载/卸载注册；服务端订阅设置（未就绪按关闭处理）；关闭后不生成、不返回预测且清空缓存与待生成轮次。概览矩阵的启用数/「需要处理」统计、移动端禁用开关列表等派生 UI 与测试保持一致。
- **F3 [P1]** `CHANGELOG.md`：已发布内容位于对应版本小节，未发布改动位于 `## [未发布]`，未修改版本号；条目描述与实现一致（例如忽略方式、按需生成）。`README.md` 与 `README_zh.md` 同步功能表、共用模型与数据隐私说明；`docs/product/prd.md` 3.4.5、设置清单、平台矩阵与隐私边界与实现一致。
- **F4 [P2]** 验收过程未产生新的提交或代码改动；未改动 `~/project/paseo`。

### E. 测试质量与回归

- **G1 [P0]** 类型检查、lint、格式检查通过；预测相关测试与全量测试通过；任何失败都能被明确归因。
- **G2 [P1]** 测试断言行为而非实现细节，至少覆盖：触发过滤、按需生成（无订阅不调用、订阅后生成、只消费一次）、历史过滤与预算、头尾截断、轮次新鲜度、隐私边界、并发竞态与在途取消、关闭开关、非法/空/过长/重复响应、失败日志不含正文、无匹配 `sourceTurnId` 的 dismiss、缓存上限、Tab 接受不发送、修饰键/重复/IME、Esc 忽略、写入失败不拦截、DOM 替换重绑、布局跟随、placeholder 恢复、清理、`draft.ts` 的宿主 API 与回退路径。
- **G3 [P2]** 没有凭据、聊天文本或敏感信息写入日志的路径；没有向非用户配置端点发请求的路径；设置关闭、模型未配置或无人订阅时没有隐藏的模型调用。

## 明确的已知取舍（不要误判为缺陷）

- 只支持 `Tab` 接受、`Esc` 忽略，不支持 Codex 的 `ArrowRight`/`Enter`；也没有 `Space` 接受。这是为避免误触发送与换行。
- 使用用户配置的共享 OpenAI 兼容模型，替代 Codex 云端 `/wham/predictions/config`；没有采样率、feature flag、prompt version、confidence 等云端机制，用按需生成控制调用量。
- 采用 DOM 覆盖层而非原生 inline ghost text（Paseo 插件 API 未提供）；覆盖层不撑高输入框，长预测只显示可容纳的行数并以省略号结尾，接受时写入全文。
- 仅 Web / 桌面端生效；移动端在设置中禁用。
- 不做 `response_format` 降级重试：它属于共享模型层（与会话命名、提示词增强一致），兼容问题通过失败类别日志排查。
- 显示率明显低于 100% 是设计结果：提示词偏向弃权，以减少错误提示；回测中约四成切点给出预测。
- 「接受后发送」的分类基于字符二元组相似度阈值（0.5），是近似指标；接受后用户先发送了别的内容也会被计为「改写」。
- 预测没有过期时间：会话没有新轮次时线程未变，预测仍是当前最佳猜测；任何新轮次、归档、关闭都会使其失效。

## 量化评估

在条件允许时（有可用模型端点），用真实模型对 10–20 段固定的真实会话片段调用一次预测流程（可在 `/tmp` 写脚本直接调用 `buildPredictionMessages` 与 `createChatClient`），记录：

| 指标           | 说明                                                             |
| -------------- | ---------------------------------------------------------------- |
| 有效 JSON 率   | `parsePrediction` 非 `null` 或明确 `{"suggestion":null}` 的比例  |
| 有效预测率     | 通过长度与重复过滤后得到预测的比例（即显示率，偏向弃权时约 40%） |
| 显示后命中率   | 给出的预测中与真实下一条消息意图相同的比例                       |
| P50 / P95 延迟 | 从请求到返回                                                     |
| 平均输入字符数 | 衡量单次外发量                                                   |
| 人工有用率     | 你判断“用户大概率会接受或稍改即用”的比例                         |
| 错误显示数     | 给出了预测但与真实下一条消息无关的次数（越少越好）               |

无法运行时整节标为 `UNVERIFIED`，不得估算。

## 评分与判定

按 100 分制评估，并先记录任何 P0 失败：

| 维度                     | 权重 | 关注点                                              |
| ------------------------ | ---- | --------------------------------------------------- |
| 功能正确性               | 30   | 触发、按需生成、缓存、失效、接受/忽略、不发送       |
| 隐私与数据边界           | 20   | 当前线程限定、无人订阅不外发、无记忆/工具/外部应用  |
| 并发、取消与失败处理     | 15   | 竞态、轮次新鲜度、中止、静默失败与可诊断性、清理    |
| 客户端体验与键盘细节     | 15   | 定位与跟随、截断提示、IME、修饰键、Esc、placeholder |
| 设置、国际化与文档       | 10   | 开关、默认值、平台限制、CHANGELOG/README/PRD 一致性 |
| 测试有效性与独立复核价值 | 10   | 测试是否覆盖关键行为，是否发现真实缺陷              |

扣分细则：每个 P1 问题在所属维度扣 3–5 分，每个 P2 问题扣 1–2 分，同一根因只扣一次；`UNVERIFIED` 不扣分，但须在“未验证项”中列出。

判定：

- **通过**：分数 ≥ 90，且没有 P0 问题。
- **有条件通过**：分数 75–89，且没有 P0 问题；列出必须补验的项。
- **不通过**：分数 < 75，或存在任一 P0 问题。

P0 一票否决项至少包括：读取/发送当前线程之外的内容或调用工具；统计文件或日志中出现会话文本；无人订阅时仍调用模型；`Tab` 可能触发发送；关闭开关后仍生成或返回预测；旧轮次/迟到请求覆盖新预测；日志泄露会话内容或凭据；关键自动检查失败或测试被明显削弱以掩盖缺陷。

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

## 量化评估

按上节表格填写，或标明 UNVERIFIED 及原因。

## 未验证项与剩余风险

明确区分「未运行真实浏览器/桌面端」「未调用真实模型」「仅静态阅读」等情况，并给出最小人工复验步骤。

## 独立复核备注

你主动设计的反例、竞态或边界检查，以及任何对测试充分性的评价。
```

## 人工复验步骤（供运行环境允许时使用）

1. 配置可用的共享模型端点，打开一个空闲会话，完成一轮正常对话，等待预测文本出现在空输入框中。
2. 确认按 `Tab` 后文本进入输入框且成为普通可编辑草稿，光标位于末尾，消息没有发送；按 Enter 发送仍需用户自行操作。
3. 在有预测时直接输入任意字符，确认预测消失；再完成一轮后按 `Esc`，确认预测消失且输入框保持为空；切换会话或开始新一轮，确认旧预测不会出现。
4. 输入法组合期间确认不显示预测；按 Shift+Tab、Ctrl/Alt/Meta+Tab、长按 Tab，确认不会被当作接受。
5. 拖动侧栏宽度、滚动页面、缩放窗口，确认预测文字与输入框保持对齐；预测较长时末尾显示省略号，「按 Tab 接受」不遮挡文字。
6. 只在移动端或通过 CLI 让会话完成一轮（不在网页/桌面端打开该会话），确认模型端点没有收到请求；随后在桌面端打开该会话，确认此时才生成预测。
7. 在 Toolkit 设置 → 对话与输入 → 输入框工具中关闭「输入框预测」，确认输入框不再出现预测；重新开启后恢复。
8. 模拟模型失败（如错误端点或空建议），确认输入框保持原样且没有错误残留，服务端日志只出现一条不含会话内容的失败类别。
