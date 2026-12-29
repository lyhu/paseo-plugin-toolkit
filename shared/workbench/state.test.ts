import { expect, it } from "vitest";
import { defaultWorkbenchState } from "./state";
it("新工作台没有默认收藏分组或置顶", () => {
  expect(defaultWorkbenchState().preferences).toEqual({
    tabs: [],
    pinnedWorkspaces: [],
    focusTasks: [],
  });
});
