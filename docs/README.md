# Paseo Toolkit 文档中心

欢迎查阅 `paseo-plugin-toolkit`（安装标识符 `toolkit`）的开发与规格文档体系。

## 文档索引

| **文档分类**         | **文件路径**                                                                                                  | **说明**                                                                     |
| :------------------- | :------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------- |
| **产品主 PRD**       | [docs/product/prd.md](product/prd.md)                                                                         | 业务功能全貌、交互规则、多端适配矩阵与数据持久化规范（业务变更唯一维护入口） |
| **领域词汇表**       | [GLOSSARY.md](../GLOSSARY.md)                                                                                 | 项目统一领域术语、标准英文命名、属性说明与弃用同义词对照                     |
| **变更日志**         | [CHANGELOG.md](../CHANGELOG.md)                                                                               | 面向使用者的版本变更记录（未发布条目与历史版本）                             |
| **贡献指南**         | [CONTRIBUTING.md](../CONTRIBUTING.md)                                                                         | 开发验证、提交信息规范与日常改动要求                                         |
| **版本与发布规范**   | [docs/release.md](release.md)                                                                                 | 版本号命名、Changelog 格式、提交关联与发布流程                               |
| **扩展接入指南**     | [docs/toolkit-tab.md](toolkit-tab.md)                                                                         | 独立插件接入新版侧栏活动栏的 Toolkit Tab v1 SDK 指南                         |
| **Bot 会话 SDK**     | [docs/bot-sdk.md](bot-sdk.md)                                                                                 | Toolkit Bot 会话分页查询、状态读取与空闲投递 SDK 文档                        |
| **机器人服务端**     | [server/bots/README.md](../server/bots/README.md)                                                             | 机器人服务端存储布局、回合生命周期、核心不变量与源码入口索引                 |
| **架构决策记录**     | [docs/adr/README.md](adr/README.md)                                                                           | 架构决策记录总索引（含导航置顶、活动页签及联动、代码分层、右侧活动栏等决策） |
| **意图路由示例**     | [scripts/intent/README.md](../scripts/intent/README.md)                                                       | 独立的 APUS-Reflex4 意图分类与 HTTP 后端路由示例脚本说明                     |
| **项目主页 (中/英)** | [README_zh.md](../README_zh.md) · [README.md](../README.md)                                                   | 安装指引、功能说明、各模块配置与目录结构                                     |
| **商店概览**         | [OVERVIEW.md](../OVERVIEW.md)                                                                                 | 插件商店展示摘要（中英双语）                                                 |
| **内置 Skills**      | [paseo-env-bootstrap](../skills/paseo-env-bootstrap/SKILL.md) · [paseo-tasks](../skills/paseo-tasks/SKILL.md) | 跨环境资源初始化与多 Bot 任务编排 Skill 指南                                 |
| **Agent 协作规范**   | [领域规范](agents/domain.md) · [Issue 跟踪](agents/issue-tracker.md)                                          | Agent 探索代码时的领域文档约定与 Issue / Triage 标签管理规范                 |

---

## 维护原则

1. **主 PRD 单一真理源**：所有新功能引入、交互规则调整均直接合并至 [docs/product/prd.md](product/prd.md)，严禁碎片化散落创建临时 PRD。
2. **过程记录隔离**：临时重构清单与执行计划不作为业务 PRD 提交，仅在主 PRD 维护正式产品规格。
3. **领域语言一致性**：编写代码、测试名、文档与提交信息时，严格使用 [GLOSSARY.md](../GLOSSARY.md) 规定的标准术语。
4. **变更可追溯**：面向用户的改动随代码同步写入 [CHANGELOG.md](../CHANGELOG.md) 的 `## [未发布]` 小节，日常提交不修改版本号；版本只在发布时按 [docs/release.md](release.md) 更新并打标签。
