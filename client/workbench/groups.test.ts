import { expect, it } from "vitest";
import { translate } from "../../shared/core/i18n";
import { groupLabel, projectsInGroup, reorderIds } from "./groups";
import type { WorkbenchProject } from "./types";
const projects: WorkbenchProject[] = ["a", "b", "c"].map((id) => ({
  id,
  name: id,
  instances: [{ serverId: "host", projectId: id, path: `/${id}` }],
  workspaceCount: 1,
}));
it("uses one membership and ordering rule for manual and Host groups", () => {
  expect(
    projectsInGroup(projects, {
      id: "manual",
      name: "M",
      kind: "manual",
      projectIds: ["b", "a"],
      projectOrder: ["missing", "a", "b"],
    }).map((p) => p.id),
  ).toEqual(["a", "b"]);
  expect(
    projectsInGroup(projects, {
      id: "host",
      name: "H",
      kind: "host",
      hostId: "host",
      projectOrder: ["c", "b"],
    }).map((p) => p.id),
  ).toEqual(["c", "b", "a"]);
  expect(reorderIds(["a", "b", "c"], "c", "a", false)).toEqual(["c", "a", "b"]);
  expect(reorderIds(["a", "b"], "a", "all", false)).toEqual(["a", "b"]);
});

it("迁移生成的「原收藏」分组按当前语言显示，其他分组保持原名", () => {
  expect(groupLabel({ name: "工作" })).toBe("工作");
  expect(groupLabel({ name: "原收藏" })).toBe(translate("zh-CN", "原收藏"));
  expect(translate("en-US", "原收藏")).toBe("Former favorites");
});
