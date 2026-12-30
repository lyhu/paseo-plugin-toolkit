# 贡献指南

感谢参与 `paseo-plugin-toolkit`。本指南说明日常开发验证、协作约定与 PR 核对项；提交信息细则、版本号规则、变更日志分类与发布流程以 [docs/release.md](docs/release.md) 为准，版本历史见 [CHANGELOG.md](CHANGELOG.md)。

## 开发与验证

仓库使用 npm 与 `package-lock.json`，请用 `npm ci` 安装依赖。本地调试方式见 [README_zh.md](README_zh.md) 的「从本地源码安装」，目录分层约定见 [ADR-0004](docs/adr/0004-platform-core-layering.md)。

提交前在仓库根目录运行以下检查并确保通过：

```bash
npm run typecheck
npm run lint
npm run format:check
npm run test -- run
```

涉及界面、交互或 Paseo 兼容范围的改动，请同步更新相关文档（`README.md` / `README_zh.md`、`docs/product/prd.md`、`OVERVIEW.md` 等）。

## 提交与变更日志约束

- 提交信息采用 Conventional Commits 格式，主题与正文使用简体中文，术语遵循 [GLOSSARY.md](GLOSSARY.md)。
- 面向用户的改动需同步更新 [CHANGELOG.md](CHANGELOG.md) 顶部的 `## [未发布]` 小节；**日常提交不要修改版本号**（`package.json`、`package-lock.json`、`shared/core/version.ts`）。
- 完整的提交类型映射、`CHANGELOG.md` 分类合并规则、破坏性变更标注与发布流程见 [docs/release.md](docs/release.md) 第 2、3、4 节。

## Issue 与 Pull Request

- Issue 与规格文档通过 GitHub Issues 跟踪，使用 `gh` CLI 操作，约定见 [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)；状态与分类标签见 [docs/agents/issue-tracker.md#triage-标签](docs/agents/issue-tracker.md#triage-标签)。
- 较大功能、行为变更或破坏性调整建议先通过 Issue 对齐方案，再提交 PR。
- PR 核对项：
  - 说明关联 Issue、动机与方案、用户可见变化及已执行的验证命令与结果；
  - 代码、测试、必要文档与 `CHANGELOG.md` 未发布条目包含在同一 PR 中（未修改版本号）。
