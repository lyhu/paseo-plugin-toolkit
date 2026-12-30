# 贡献指南

感谢参与 `paseo-plugin-toolkit`。本指南面向外部贡献者说明开发验证、提交信息与变更日志要求；版本号命名规则、变更日志分类细则与维护者发布流程以 [docs/release.md](docs/release.md) 为准，版本历史见 [CHANGELOG.md](CHANGELOG.md)。

## 开发与验证

仓库使用 npm 与 `package-lock.json`，请用 `npm ci` 安装依赖。本地调试方式见 [README_zh.md](README_zh.md) 的「从本地源码安装」。

提交前在仓库根目录运行以下检查并确保通过：

```bash
npm run typecheck
npm run lint
npm run format:check
npm run test -- run
```

涉及界面、交互或 Paseo 兼容范围的改动，请同步更新相关文档（`README.md` / `README_zh.md`、`docs/product/prd.md`、`OVERVIEW.md` 等）。

## 提交信息规范

提交信息采用 Conventional Commits 格式，主题与正文使用简体中文，领域术语遵循 [GLOSSARY.md](GLOSSARY.md)：

```text
<type>(<scope>): <主题>
```

- 常用类型：`feat`（新功能）、`fix`（缺陷修复）、`perf`（性能优化）、`refactor`（重构）、`docs`（文档）、`test`（测试）、`build` / `ci` / `chore`（工程与依赖）、`revert`（回滚）。
- `scope` 可省略；使用模块名或领域术语，例如 `session-title`、`chat-view`、`prompt-enhancement`、`workbench`、`models`、`project-tree`、`quick-questions`、`settings`；目录分层约定见 [ADR-0004](docs/adr/0004-platform-core-layering.md)。
- 破坏性变更在类型后加 `!`（如 `feat(workbench)!:`）或在页脚写 `BREAKING CHANGE: <升级要求>`。
- 在正文或页脚引用相关 Issue / PR，例如 `Refs #123` 或 `Closes #123`。

## 变更日志要求

- 任何面向用户的改动（新功能、行为或交互调整、缺陷修复、兼容范围变化、功能移除、安全修复）都必须随代码更新根目录 [CHANGELOG.md](CHANGELOG.md) 顶部的 `## [未发布]` 小节。
- 按 `新增`、`变更`、`修复`、`移除`、`安全` 分类记录，只保留有内容的分类；条目用简体中文从使用者视角描述行为变化，必要时在末尾加 `(#123)`。
- 已有 `## [未发布]` 时把条目合并进同一小节；不存在时在顶部新建。连续多次未发布改动合并到同一小节，同一分类下新条目放在顶部（最新在前）。
- 仅补充测试、纯内部重构、文档格式与 CI 调整通常无需记录。完整的记录范围与提交类型对应关系见 [docs/release.md](docs/release.md) 第 2、3 节。
- **不要在日常提交中修改版本号**（`package.json`、`package-lock.json`、`shared/core/version.ts`）。版本号只在维护者的发布提交中按 [docs/release.md](docs/release.md) 更新。

## Issue 与 Pull Request

- Issue 与规格文档通过 GitHub Issues 跟踪，使用 `gh` CLI 操作，约定见 [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)；分类标签见 [docs/agents/triage-labels.md](docs/agents/triage-labels.md)。
- 较大功能、行为变更或破坏性调整建议先通过 Issue 对齐方案，再提交 PR。
- PR 描述请说明：关联 Issue、动机与方案、用户可见变化、对应的 `CHANGELOG.md` 条目、已执行的验证命令与结果。
- 将代码、测试、必要文档与 `CHANGELOG.md` 改动包含在同一 PR 中；维护者会在发布时统一更新版本号、打标签并创建 GitHub Release。
