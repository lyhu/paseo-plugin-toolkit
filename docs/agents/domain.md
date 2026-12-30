# 领域文档

各工程类 skill 在探索本仓库代码时，如何消费本仓库的领域文档。

## 探索之前，先读这些

- 仓库根目录的 **`GLOSSARY.md`**。
- **`docs/adr/`**：读取涉及当前工作区域的 ADR。

这些文件不存在时，**静默继续**。不要主动提示其缺失，也不要在一开始就建议创建。`/domain-modeling` skill（通过 `/grill-with-docs` 与 `/improve-codebase-architecture` 触达）会在术语或决策真正确定时按需创建。

## 文件结构

本仓库为 **单上下文（single-context）**：

```
/
├── GLOSSARY.md
├── docs/adr/
├── index.client.tsx      客户端入口与生命周期注册
├── index.server.ts       服务端入口与生命周期注册
├── client/               工作台导航、活动页签、机器人、会话列表、快捷提问、输入框预测、对话增强与设置 UI
│   ├── platform/         平台层：DOM 类型与 Web 辅助、宿主网页集成、Paseo 客户端适配、功能域契约、i18n
│   ├── ui/               共享 UI 原语（含 sidebar/ 共享侧栏原语）
│   ├── runtime/          功能编排（组合根）
│   └── <功能>/           功能 module
├── server/               工作台服务、机器人运行时、历史读取、摘要与预测任务、持久化与模型代理
│   ├── platform/         平台层：宿主 Paseo 适配（paseo/）与持久化（storage/）
│   └── <功能>/           功能 module
└── shared/               RPC 契约、设置 schema、领域纯函数与 i18n 词典
    ├── core/             共享内核：i18n、清理编排、Paseo 纯函数、版本号
    └── <功能>/           功能契约
```

依赖只能自上而下：平台层与共享内核不得导入功能 module，module 之间不得成环，由 `tests/architecture/layering.test.ts` 守护，详见 [ADR-0004](../adr/0004-platform-core-layering.md)。

`client/`、`server/`、`shared/` 是同一上下文内的代码分层，不是独立领域上下文：它们共享一套术语，不各自维护 glossary 或 ADR。

## 使用 glossary 的词汇

当输出中出现领域概念（issue 标题、重构提案、假设、测试名）时，使用 `GLOSSARY.md` 中定义的术语。不要漂移到 glossary 明确弃用的同义词。

如果需要的概念尚未收录，这本身是一个信号：要么你在发明项目不使用的语言（应重新考虑），要么确实存在缺口（记录下来，交给 `/domain-modeling`）。

## 标记 ADR 冲突

当输出与既有 ADR 矛盾时，显式指出，而不是悄悄覆盖：

> _与 ADR-0007（event-sourced orders）冲突，但值得重新讨论，因为……_
