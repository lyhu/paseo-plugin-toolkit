# 版本管理与发布规范

本文件是 `paseo-plugin-toolkit` 版本号、变更日志与发布流程的单一规范来源。机制延续 `g-proxy` 的「日常只写未发布小节，发布时才更新版本号」约定，并按开源仓库的贡献与发布场景补充了提交关联、分类、标签与 Release 要求。

规范对象是插件自身版本，即 `package.json` 的 `version` 字段。以下版本不属于本规范，不要混用：

- Paseo 宿主最低兼容版本：`paseo-plugin.json` 的 `requirements.paseo` 与 `@getpaseo/*` 依赖版本；
- 数据契约 / schema 版本：`shared/*/contracts.ts` 等文件中的 `version`；
- MCP server 标识版本：`server/workbench/tools.ts` 中的 `1.0.0`；
- 产品 PRD 修订版本：`docs/product/prd.md` 头部版本独立维护，但正文中「插件 X.Y.Z 起」必须与真实插件版本一致。

## 1. 版本号命名规则

- 采用语义化版本（[SemVer 2.0.0](https://semver.org/lang/zh-CN/)）`MAJOR.MINOR.PATCH`：`package.json`、`shared/core/version.ts` 与界面展示使用不带前缀的数字，例如 `0.4.0`。
- Git 标签与 GitHub Release 标题使用 `v` 前缀，例如 `v0.4.0`。
- 不使用日期前缀（如 `2026.11.28`）或自定义前缀；不跳号、不重编已发布版本。

### 1.1 版本位选择

项目当前处于 `0.x` 开发阶段，按以下规则递增：

| 变更性质           | 递增位           | 说明                                                                       |
| ------------------ | ---------------- | -------------------------------------------------------------------------- |
| 不兼容变更         | MINOR（`0.Y.0`） | 提高最低 Paseo 版本要求、移除已有功能或配置项、修改不兼容的数据 / 接口行为 |
| 向后兼容的新功能   | MINOR（`0.Y.0`） | 新增模块、设置项、视图或交互能力                                           |
| 向后兼容的修复改进 | PATCH（`0.Y.Z`） | 缺陷修复、性能优化、文案与样式调整、不提高最低 Paseo 版本要求的宿主适配    |

`1.0.0` 及以后遵循标准 SemVer：不兼容变更递增 MAJOR，向后兼容的新功能递增 MINOR，向后兼容的修复递增 PATCH。

### 1.2 宿主兼容与预发布

- 提高 `paseo-plugin.json` 中 `requirements.paseo` 的最低版本时，必须视为不兼容变更，至少递增 MINOR；同时更新 SDK 依赖版本、`README.md` / `README_zh.md` 的环境要求与设置页门槛文案，并在 `CHANGELOG.md` 中明确标注「**不兼容**」。
- 仅扩大已验证的 Paseo 版本范围、不提高最低版本要求时，按 PATCH 处理。
- 预发布版本可选使用 `X.Y.Z-rc.N` 或 `X.Y.Z-beta.N`（如 `0.5.0-rc.1`），用于发布前验证；不作为默认安装版本，验证通过后发布对应正式版本，不重用已推送的预发布标签。

### 1.3 版本号同步点

`package.json` 的 `version` 是插件版本号的唯一书写来源，以下位置必须与它一致：

| 位置                                                       | 说明                                                             |
| ---------------------------------------------------------- | ---------------------------------------------------------------- |
| `package.json` 的 `version`                                | 版本号真理源                                                     |
| `package-lock.json` 根 `version` 与 `packages[""].version` | 使用 `npm version x.y.z --no-git-tag-version` 自动同步，不要手改 |
| `shared/core/version.ts` 的 `TOOLKIT_VERSION`              | 界面、日志与测试展示使用；发布时同步                             |
| `CHANGELOG.md`                                             | 必须包含当前版本的 `## [x.y.z]` 小节                             |

- `shared/core/version.test.ts` 校验版本号格式、`TOOLKIT_VERSION`、lockfile 与 `CHANGELOG.md` 中当前版本小节的一致性；`client/chat-view/registration.test.ts` 通过 `TOOLKIT_VERSION` 断言设置页版本文案。
- 新增显示或记录插件版本的位置时，必须引用 `TOOLKIT_VERSION`，不要复制字面量。
- 不要向 `paseo-plugin.json` 添加插件版本字段，它只声明插件清单与宿主需求。

## 2. 变更日志格式与分类

变更日志位于仓库根目录 [`CHANGELOG.md`](../CHANGELOG.md)，面向使用者与贡献者记录所有值得注意的变更。

### 2.1 小节结构与顺序

- 顶部为 `## [未发布]` 小节，汇总自上次发布以来的所有未发布改动。没有未发布改动时不保留空小节，下一次改动时再在顶部新建。
- 连续多次未发布改动合并到同一个 `## [未发布]` 小节，不拆成多个未发布小节；同一分类下新条目添加到列表顶部，保持最新在前。
- 已发布版本小节格式为 `## [x.y.z] - YYYY-MM-DD`，按版本发布时间从新到旧倒序排列；日期使用发布当天日期。
- 文件底部维护引用链接：`[未发布]` 指向上次发布标签以来的对比页，`[x.y.z]` 指向该版本的标签或对比页。每次发布在打标签前先更新链接，确保发布后链接有效。

### 2.2 分类

分类名称与顺序固定如下，只保留有内容的小节，不创建空分类或自创分类：

| 分类 | 英文对照 | 记录内容                                                       |
| ---- | -------- | -------------------------------------------------------------- |
| 新增 | Added    | 面向用户的新功能、新设置项、新视图、新宿主或平台支持           |
| 变更 | Changed  | 已有行为、交互、界面、兼容范围、性能与依赖升级带来的可感知变化 |
| 修复 | Fixed    | 缺陷修复、兼容性修复、性能问题修复                             |
| 移除 | Removed  | 已删除的功能、设置项、兼容别名或依赖                           |
| 安全 | Security | 凭据脱敏、权限、隐私与安全相关修复                             |

涉及最低 Paseo 版本提升或功能移除等不兼容变化时，在「变更」或「移除」条目开头加粗标注 `**不兼容**：`，并在正文写清升级要求，不另设分类。

### 2.3 条目写法

- 使用简体中文，领域术语遵循 [GLOSSARY.md](../GLOSSARY.md)，专有名词保留英文原文。
- 每条以 `- ` 开头，从使用者视角描述做了什么与影响范围，不写内部文件名、函数名或提交哈希。
- 一个条目只描述一个独立可见变化；同一功能在多个未发布提交中迭代时，发布前合并为最终用户可见结果。
- 涉及 Issue 或 PR 时在条目末尾追加引用，例如 `(#123)`。

示例：

```markdown
## [未发布]

### 新增

- 新增项目优先的四维侧栏导航，支持范围切换与搜索。

### 修复

- 修复归档新建在宿主发送按钮文案随状态变化时提交失败的问题。

## [0.4.0] - 2026-11-28

### 变更

- **不兼容**：最低兼容 Paseo 版本提升至 `>=0.18.0`。
```

### 2.4 记录范围

必须记录：

- 新功能、新设置项、新模块或新宿主支持；
- 用户可感知的行为、交互、界面或文案变化；
- 缺陷修复与用户可感知的性能改进；
- 依赖升级导致的兼容范围或最低 Paseo 版本变化；
- 移除已有功能、设置项或兼容别名；
- 数据存储、迁移或 schema 行为变化；
- 安全与隐私相关修复。

通常不记录（在提交信息中体现即可）：

- 仅补充测试、测试重构；
- 不改变外部行为与兼容性的纯内部重构；
- 文档修订、格式整理、CI 配置与无关构建脚本调整。

## 3. 日常提交与版本更新的关联

### 3.1 提交信息规范

提交信息采用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/v1.0.0/) 格式，主题与正文使用简体中文：

```text
<type>(<scope>): <主题>

<可选正文：动机、行为变化与影响范围>

<可选页脚：Refs #123 / Closes #123 / BREAKING CHANGE: ...>
```

- `scope` 可省略；包含时优先使用模块名或领域术语，例如 `session-title`、`chat-view`、`workbench`、`models`、`project-tree`、`quick-questions`、`settings`。
- 主题描述改动结果而非过程；一次提交聚焦一个逻辑改动。
- 在提交正文或页脚引用相关 Issue / PR，例如 `Refs #123` 或 `Closes #123`。
- 破坏性变更在类型后加 `!`（如 `feat(workbench)!:`）或在页脚写 `BREAKING CHANGE: <升级要求>`，并确保 `CHANGELOG.md` 中有对应的 `**不兼容**` 条目。

### 3.2 提交类型与变更日志分类

| 提交类型                 | 典型内容             | 与 `CHANGELOG.md` 的关联                                           |
| ------------------------ | -------------------- | ------------------------------------------------------------------ |
| `feat`                   | 新功能               | 必须写入「新增」                                                   |
| `fix`                    | 缺陷修复             | 必须写入「修复」                                                   |
| `perf`                   | 性能优化             | 用户可感知时写入「变更」                                           |
| `refactor`               | 重构                 | 影响行为、兼容性或配置时写入「变更」，纯内部重构不写               |
| `build` / `ci` / `chore` | 依赖、构建与工程配置 | 影响插件行为、兼容范围或发布产物时写入「变更」或「移除」，否则不写 |
| `docs` / `test`          | 文档与测试           | 通常不写；若变更属于用户迁移说明，可在对应功能条目中体现           |
| `revert`                 | 回滚                 | 按被回滚内容归入对应分类；若回滚了已发布版本的功能，需明确说明     |

### 3.3 日常改动流程

1. 从 `main` 创建分支，完成代码、测试与必要的文档更新。
2. 同步更新 `CHANGELOG.md` 顶部的 `## [未发布]` 小节：已有该小节则按分类追加或合并条目，没有则在顶部新建并补齐分类标题。
3. **不要修改版本号**：日常提交不改动 `package.json`、`package-lock.json` 与 `shared/core/version.ts`。版本号只在发布提交中递增。
4. 本地运行检查并通过：

   ```bash
   npm run typecheck
   npm run lint
   npm run format:check
   npm run test -- run
   ```

5. 将代码与 `CHANGELOG.md` 改动放在同一提交或同一 PR 中合并；若拆分为多个提交，PR 合并前必须补齐未发布条目。
6. PR 描述写明关联 Issue、用户可见变化、`CHANGELOG.md` 对应条目与验证方式。
7. 合并到 `main` 后版本号保持为上一个已发布版本；发布由维护者按下一节流程执行。

日常改动提交与发布提交的职责对照：

| 动作           | 日常改动提交                | 版本发布提交                                                       |
| -------------- | --------------------------- | ------------------------------------------------------------------ |
| 变更日志       | 追加到 `## [未发布]`        | 将 `## [未发布]` 改为 `## [x.y.z] - YYYY-MM-DD`                    |
| 版本号         | 不修改                      | 同步 `package.json`、`package-lock.json`、`shared/core/version.ts` |
| 提交信息       | `feat` / `fix` / `chore` 等 | `chore(release): 发布 vx.y.z`                                      |
| Git 与托管平台 | 普通提交或 PR               | 发布提交 + annotated tag + 推送 + GitHub Release                   |

### 3.4 紧急修复

紧急缺陷修复同样先走日常流程：在 `## [未发布]` 的「修复」分类记录后发布 PATCH 版本；不要把版本号修改混入修复提交。

## 4. 版本发布流程

版本发布由维护者执行。发布前 `CHANGELOG.md` 的 `## [未发布]` 内容就是本次发布的变更集合。

### 4.1 发布前准备

1. 确定发布范围与版本号：阅读 `## [未发布]` 与 `git log`，按 1.1 节选择 `x.y.z`。若 `## [未发布]` 为空或没有值得发版的改动，本次不发版。
2. 同步远端并确认基线：

   ```bash
   git fetch origin main
   git status
   git merge-base --is-ancestor origin/main HEAD
   ```

   确保当前分支包含远端最新提交，工作区没有与本次发布无关的未提交修改；若远端有新提交，先合入并重新核对变更日志。

3. 核对兼容性相关文档：涉及最低 Paseo 版本或依赖升级时，确认 `paseo-plugin.json`、SDK 依赖、`README.md`、`README_zh.md` 与 `docs/product/prd.md` 已同步，并在 `CHANGELOG.md` 中标注兼容性变化。

### 4.2 更新版本号与变更日志

在单一发布提交中完成以下改动，不要混入功能变更：

1. 使用命令同步 `package.json` 与 `package-lock.json`（不自动提交、不打标签）：

   ```bash
   npm version x.y.z --no-git-tag-version
   ```

2. 将 `shared/core/version.ts` 的 `TOOLKIT_VERSION` 改为 `"x.y.z"`。
3. 编辑 `CHANGELOG.md`：
   - 将顶部 `## [未发布]` 改为 `## [x.y.z] - YYYY-MM-DD`（发布当天日期）；
   - 核对分类顺序、合并重复条目并保持条目不遗漏；
   - 更新底部引用链接，并新增 `[x.y.z]` 的标签或对比链接；
   - 发布后不保留空的 `## [未发布]` 小节。
4. 运行全部检查并确认通过：

   ```bash
   npm run typecheck
   npm run lint
   npm run format:check
   npm run test -- run
   ```

5. 只暂存发布相关文件并提交：

   ```bash
   git add CHANGELOG.md package.json package-lock.json shared/core/version.ts
   git commit -m "chore(release): 发布 vx.y.z"
   ```

### 4.3 打标签、推送与创建 Release

1. 在发布提交上创建 annotated tag：

   ```bash
   git tag -a vx.y.z -m "vx.y.z"
   ```

2. 推送分支与标签：

   ```bash
   git push origin main
   git push origin vx.y.z
   ```

3. 基于 `vx.y.z` 创建 GitHub Release：标题为 `vx.y.z`，正文直接使用 `CHANGELOG.md` 中对应的 `## [x.y.z]` 小节（含不兼容与升级提示），不要在 Release 中编写与 CHANGELOG 不一致的内容。可使用 GitHub 页面，或使用 `gh` CLI：

   ```bash
   gh release create vx.y.z --title "vx.y.z" --notes "<CHANGELOG 中对应版本小节>"
   ```

4. 发布后验证：
   - 确认标签指向发布提交，GitHub Release 的标签与正文正确；
   - 在可用的 Paseo 环境使用发布标签验证安装或更新（例如 `paseo plugin install github:lyhu/paseo-plugin-toolkit --ref vx.y.z`），确认插件状态与界面显示的版本号一致；
   - 下一次开发改动时在 `CHANGELOG.md` 顶部重新创建 `## [未发布]` 小节。

> Paseo 的 `--ref` 只决定首次安装的引用，后续 `paseo plugin update` 按远端默认 HEAD 解析。发布标签与 GitHub Release 是版本追溯和验证基准，不应视为长期版本锁定机制。

### 4.4 已发布版本不可变

- 已推送的标签与 GitHub Release 不得移动、删除或重用版本号。
- 已发布小节只允许修正明显的文字笔误，不得事后追加、删除或改写变更事实；遗漏的变更在下一版本补记，并在对应 Release 说明中注明。
- 已发布版本存在缺陷时，按日常流程在 `## [未发布]` 记录修复并发布新的 PATCH 版本，不回改旧标签。

### 4.5 历史状态说明

- 早期版本中仅 `v0.2.1`（2026-10-22）创建了 Git 标签，且其提交不在当前 `main` 的祖先链中；`0.2.2`、`0.3.0`、`0.3.1`、`0.4.0` 当时未打标签、未创建 GitHub Release，`CHANGELOG.md` 中对应小节依据 Git 提交与 `package.json` 版本变更重建，供追溯使用。
- 自 `v0.5.0`（2026-12-19）起，仓库已严格按本规范在 `main` 上提交发布提交并创建正式标签（已发布 `v0.5.0`、`v0.6.0`、`v0.7.0`、`v0.7.1`、`v0.8.0`、`v0.8.1`、`v0.9.0`）。
- 如需为 `0.4.0` 及更早的历史版本补建标签或 Release，维护者必须先核对真实发布范围与提交，不得将新提交标记为旧版本。

### 4.6 发布检查清单

发布前：

- [ ] `## [未发布]` 非空，分类与条目准确，涉及不兼容时已加粗标注
- [ ] 新版本号按 1.1 节规则确定，未重用历史版本号
- [ ] 兼容性文件与文档已同步
- [ ] `typecheck`、`lint`、`format:check` 与测试全部通过

发布中：

- [ ] `## [未发布]` 已改为 `## [x.y.z] - YYYY-MM-DD`，底部链接已更新
- [ ] `package.json`、`package-lock.json`、`shared/core/version.ts` 版本号一致
- [ ] 发布改动集中在 `chore(release): 发布 vx.y.z` 提交中
- [ ] annotated tag `vx.y.z` 指向该发布提交
- [ ] `main` 与标签已推送
- [ ] 基于标签创建 GitHub Release，正文与 `CHANGELOG.md` 对应小节一致

发布后：

- [ ] 已通过发布标签验证安装或更新，界面版本显示正确
- [ ] 未移动或重用已发布标签
- [ ] 下一次改动时重新创建 `## [未发布]` 小节
