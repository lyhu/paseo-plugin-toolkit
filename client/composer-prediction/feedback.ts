import type { PredictionRequestStatus } from "../../shared/composer-prediction/contracts";
import { tr } from "../platform/i18n";

/** 结果提示在按钮上停留的时间，之后恢复原文案。 */
export const FEEDBACK_MS = 2_500;

/** 未生成时按钮上的简短提示；生成成功时预测直接出现在输入框里，不额外提示。 */
export function feedbackText(status: PredictionRequestStatus | "error"): string | null {
  switch (status) {
    case "generated":
      return null;
    case "abstained":
      return tr("暂无合适预判");
    case "busy":
      return tr("会话进行中");
    case "disabled":
      return tr("输入框预测已停用");
    case "unconfigured":
      return tr("未配置模型");
    case "no-context":
      return tr("暂无可预判内容");
    case "failed":
    case "error":
      return tr("预判失败");
  }
}
