/**
 * Paseo 会把草稿里用过的 provider 选项记为「上次使用」，新建草稿时自动带回。
 * DSH（paseo-dsh-direct）把 Plan mode 暴露为 provider 选项 `planMode`，于是上一次
 * 打开过 Plan mode 后，每次新建 DSH 对话都会默认打开它。
 *
 * 插件在草稿 metadata 上记一枚内部标记：某个草稿已经对哪个 DSH provider 判断过「默认关闭」
 * （无论当时 Plan mode 是否开启）。有标记后同样的输入框（工具栏 / 选项浮层）与之后的
 * 用户操作都不再自动干预。
 */
export const DSH_PLAN_MODE_OPTION = "planMode";

/**
 * 草稿（随创建带给新 Agent，创建前由 server 钩子清掉）metadata 上的内部标记。
 * 值为已处理的 provider ID；早期版本写入的 `true` 同样视为已处理。
 */
export const DSH_PLAN_MODE_DEFAULT_APPLIED = "toolkit.dsh-plan-mode.default-applied";
