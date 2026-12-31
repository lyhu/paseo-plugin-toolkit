# 架构决策记录 (ADR)

本目录用于存放 `paseo-plugin-toolkit` 项目的架构决策记录（Architecture Decision Records）。

## 决策索引

| 编号                                    | 标题                                            | 状态                 |
| :-------------------------------------- | :---------------------------------------------- | :------------------- |
| [0001](0001-workspace-pins.md)          | 用跨视图的项目和工作区置顶取代收藏              | 已接受（含演进修订） |
| [0002](0002-activity-tabs.md)           | 通过 Toolkit Tab API 向独立插件开放工作台活动栏 | 已接受               |
| [0003](0003-activity-workspace-sync.md) | 活动页签与右侧工作区联动                        | 已接受               |
| [0004](0004-platform-core-layering.md)  | 平台层、共享内核与功能 module 的分层            | 已接受               |
| [0005](0005-explorer-rail.md)           | 右侧 Explorer 页签改为竖向活动栏                | 已接受               |

## 规则与约定

- 格式遵循常见 ADR 模板（状态、背景、决策、后果）。
- 使用 [GLOSSARY.md](../../GLOSSARY.md) 统一的领域术语。
- 当工程实现或重构发生与既有 ADR 矛盾时，须显式声明并记录演进原因。
