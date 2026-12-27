import { expect, it } from "vitest";
import {
  activityLayout,
  migrateActivities,
  moveActivity,
  parseActivityLayout,
  toggleActivity,
} from "./activity-layout";

const ids = ["monitor.logs", "monitor.tasks", "bots", "projects"];
const defaults = { order: [], hidden: [] };

it("损坏的设备偏好按字段恢复，不改变默认活动顺序", () => {
  for (const raw of [null, "projects", "[]", "null", '{"order":1}'])
    expect(parseActivityLayout(raw)).toEqual(defaults);
  expect(parseActivityLayout('{"order":["bots",0,"bots",""],"hidden":["absent"]}')).toEqual({
    order: ["bots"],
    hidden: ["absent"],
  });
  expect(activityLayout(ids, defaults, "unknown")).toEqual({
    ordered: ids,
    visible: ids,
    selected: "projects",
  });
});

it("隐藏、卸载与重装保留偏好；所有可见扩展离开时临时显示项目", () => {
  const layout = {
    order: ["bots", "monitor.logs", "projects", "monitor.tasks"],
    hidden: ["projects", "bots"],
  };
  expect(activityLayout(["bots", "projects"], layout, "monitor.tasks").visible).toEqual([
    "projects",
  ]);
  expect(toggleActivity(["bots", "projects"], layout, "projects")).toBe(layout);
  expect(activityLayout(ids, layout, "monitor.tasks").selected).toBe("monitor.tasks");
  expect(activityLayout(ids, layout, "projects").selected).toBe("monitor.logs");
  const next = toggleActivity(ids, layout, "monitor.logs");
  expect(toggleActivity(ids, next, "monitor.tasks")).toBe(next);
  expect(toggleActivity(ids, next, "monitor.logs")).toEqual(layout);
});

it("移动可见项时保留隐藏和未安装项位置，越界操作没有副作用", () => {
  const layout = {
    order: ["monitor.logs", "gone", "bots", "projects", "monitor.tasks"],
    hidden: ["bots"],
  };
  const moved = moveActivity(ids, layout, "monitor.logs", "monitor.tasks");
  expect(moved.order).toEqual(["projects", "gone", "bots", "monitor.tasks", "monitor.logs"]);
  expect(moveActivity(ids, moved, "monitor.logs", "projects")).toEqual(layout);
  expect(moveActivity(ids, moved, "bots", "projects")).toBe(moved);
  expect(moveActivity(ids, moved, "gone", "projects")).toBe(moved);
});

it("旧标识只在对应旧页签已离开且迁移目标唯一时迁移，内置项不参与", () => {
  const ext = { id: "monitor.logs", legacyId: "logs" };
  const current = { order: ["logs", "projects"], hidden: ["logs"], preferred: "logs" };
  const next = migrateActivities(current, [ext]);
  expect(next).toEqual({
    order: ["monitor.logs", "projects"],
    hidden: ["monitor.logs"],
    preferred: "monitor.logs",
  });
  expect(migrateActivities(next, [ext])).toBe(next);
  expect(migrateActivities(current, [ext, { id: "logs" }])).toBe(current);
  expect(migrateActivities(current, [ext, { id: "other.logs", legacyId: "logs" }])).toBe(current);
  const builtIn = { ...current, preferred: "bots" };
  expect(migrateActivities(builtIn, [{ ...ext, legacyId: "bots" }])).toBe(builtIn);
});
