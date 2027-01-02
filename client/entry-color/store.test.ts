import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  applyEntryMarkColor,
  botEntryMarkKey,
  findEntryMarkColor,
  projectEntryMarkKeys,
  sessionEntryMarkKey,
  workspaceEntryMarkKey,
  type EntryMarkColor,
} from "../../shared/entry-marks/contracts";
import {
  configureEntryMarks,
  getEntryMarkColor,
  getEntryMarksSnapshot,
  refreshEntryMarks,
  resetEntryMarks,
  setEntryMark,
} from "./store";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeServer(initial: Record<string, EntryMarkColor> = {}) {
  let values = { marks: { ...initial } };
  let revision = "rev-1";
  let seq = 1;
  let failWrite = false;
  let failRead = false;
  let conflictOnce = false;
  const reads: unknown[] = [];
  const writes: Array<{ revision: string; values: { marks: Record<string, EntryMarkColor> } }> = [];
  const rpc = vi.fn(async (contract: { name: string }, input: unknown) => {
    if (contract.name === "settings.entry-marks.read") {
      reads.push(input);
      if (failRead) {
        failRead = false;
        return { status: "unavailable", error: "无法读取" };
      }
      return { status: "ready", revision, values };
    }
    if (contract.name === "settings.entry-marks.write") {
      const write = input as {
        revision: string;
        values: { marks: Record<string, EntryMarkColor> };
      };
      writes.push(write);
      if (failWrite) {
        failWrite = false;
        return { status: "invalid", error: "无法保存" };
      }
      if (conflictOnce) {
        conflictOnce = false;
        return { status: "conflict", error: "修订号过期" };
      }
      if (write.revision !== revision) return { status: "conflict", error: "修订号过期" };
      revision = `rev-${++seq}`;
      values = write.values;
      return { status: "saved", revision, values };
    }
    throw new Error(`unexpected rpc ${contract.name}`);
  });
  return {
    rpc: rpc as unknown as PluginClientContext["rpc"],
    reads,
    writes,
    values: () => values,
    revision: () => revision,
    failNextWrite: () => {
      failWrite = true;
    },
    failNextRead: () => {
      failRead = true;
    },
    conflictNextWrite: () => {
      conflictOnce = true;
    },
    /** 模拟另一台设备或窗口写入。 */
    externalWrite: (marks: Record<string, EntryMarkColor>) => {
      revision = `rev-${++seq}`;
      values = { marks: { ...marks } };
    },
  };
}

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  resetEntryMarks();
  vi.restoreAllMocks();
});

describe("条目颜色标记契约", () => {
  it("按键顺序查找颜色，并在写入时清理别名键", () => {
    const keys = projectEntryMarkKeys("current", ["current", "alias", "older"]);
    expect(keys).toEqual([
      projectEntryMarkKeys("current")[0],
      projectEntryMarkKeys("alias")[0],
      projectEntryMarkKeys("older")[0],
    ]);
    const marks = { [keys[2]!]: "teal" as EntryMarkColor };
    expect(findEntryMarkColor(marks, keys)).toBe("teal");
    const next = applyEntryMarkColor(marks, keys, "pink");
    expect(next[keys[0]!]).toBe("pink");
    expect(next[keys[2]!]).toBeUndefined();
    const cleared = applyEntryMarkColor(next, keys, null);
    expect(Object.keys(cleared)).toEqual([]);
  });

  it("不同类型的键互不冲突", () => {
    expect(workspaceEntryMarkKey("h", "w")).not.toBe(sessionEntryMarkKey("h", "w"));
    expect(sessionEntryMarkKey("h", "a")).not.toBe(botEntryMarkKey("h", "a"));
  });
});

describe("条目颜色标记共享存储", () => {
  it("启动时读取已保存标记", async () => {
    const server = fakeServer({ [sessionEntryMarkKey("h", "a")]: "blue" });
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();
    expect(server.reads).toHaveLength(1);
    expect(getEntryMarkColor([sessionEntryMarkKey("h", "a")])).toBe("blue");
  });

  it("乐观更新并提交到设置文档，清除后删除键", async () => {
    const server = fakeServer();
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();
    const keys = [sessionEntryMarkKey("h", "a")];

    const saving = setEntryMark(keys, "pink");
    // 写入完成前即可读到新颜色。
    expect(getEntryMarkColor(keys)).toBe("pink");
    await expect(saving).resolves.toBe(true);
    expect(server.writes).toHaveLength(1);
    expect(server.writes[0]!.revision).toBe("rev-1");
    expect(server.values().marks[keys[0]!]).toBe("pink");

    await expect(setEntryMark(keys, null)).resolves.toBe(true);
    expect(getEntryMarkColor(keys)).toBeUndefined();
    expect(server.values().marks[keys[0]!]).toBeUndefined();
    expect(server.writes[1]!.revision).toBe("rev-2");
  });

  it("连续快速操作串行写入，最终保留最后一次选择", async () => {
    const server = fakeServer();
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();
    const keys = [botEntryMarkKey("h", "b")];
    const first = setEntryMark(keys, "blue");
    const second = setEntryMark(keys, "green");
    expect(getEntryMarkColor(keys)).toBe("green");
    await Promise.all([first, second]);
    expect(server.writes).toHaveLength(2);
    expect(server.writes[0]!.values.marks[keys[0]!]).toBe("blue");
    expect(server.writes[1]!.values.marks[keys[0]!]).toBe("green");
    expect(server.values().marks[keys[0]!]).toBe("green");
  });

  it("修订号冲突时读取最新值并重放本次修改", async () => {
    const server = fakeServer({ [sessionEntryMarkKey("h", "other")]: "teal" });
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();
    const keys = [sessionEntryMarkKey("h", "a")];
    server.conflictNextWrite();

    await expect(setEntryMark(keys, "coral")).resolves.toBe(true);
    expect(server.reads).toHaveLength(2);
    expect(server.writes).toHaveLength(2);
    // 合并另一设备的改动并保留本次选择。
    expect(server.values().marks[sessionEntryMarkKey("h", "other")]).toBe("teal");
    expect(server.values().marks[keys[0]!]).toBe("coral");
    expect(getEntryMarkColor(keys)).toBe("coral");
  });

  it("保存失败时回退到已保存状态，记录写入失败（而非读取失败）并打印告警", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer({ [sessionEntryMarkKey("h", "a")]: "blue" });
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();
    const keys = [sessionEntryMarkKey("h", "a")];
    server.failNextWrite();

    await expect(setEntryMark(keys, "orange")).resolves.toBe(false);
    expect(getEntryMarkColor(keys)).toBe("blue");
    expect(getEntryMarksSnapshot()).toMatchObject({ saveFailed: true, loadFailed: false });
    expect(warn).toHaveBeenCalled();
    // 失败后仍可再次保存，成功后清除写入失败状态。
    await expect(setEntryMark(keys, "yellow")).resolves.toBe(true);
    expect(getEntryMarkColor(keys)).toBe("yellow");
    expect(getEntryMarksSnapshot()).toMatchObject({ saveFailed: false, loadFailed: false });

    // 保存失败后调用 refreshEntryMarks 成功读取，也应复位 saveFailed。
    server.failNextWrite();
    await expect(setEntryMark(keys, "pink")).resolves.toBe(false);
    expect(getEntryMarksSnapshot()).toMatchObject({ saveFailed: true, loadFailed: false });
    await refreshEntryMarks();
    expect(getEntryMarksSnapshot()).toMatchObject({ saveFailed: false, loadFailed: false });
  });

  it("并发触发多次 refreshEntryMarks 时复用同一次在途读取", async () => {
    const server = fakeServer({ [sessionEntryMarkKey("h", "a")]: "blue" });
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();
    server.externalWrite({ [sessionEntryMarkKey("h", "a")]: "teal" });

    await Promise.all([refreshEntryMarks(), refreshEntryMarks()]);
    expect(server.reads).toHaveLength(2);
    expect(getEntryMarkColor([sessionEntryMarkKey("h", "a")])).toBe("teal");
  });

  it("读取失败时标记读取失败并记录告警，刷新成功后恢复且不误报保存失败", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer({ [sessionEntryMarkKey("h", "a")]: "blue" });
    server.failNextRead();
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();

    expect(getEntryMarksSnapshot()).toMatchObject({
      ready: true,
      loadFailed: true,
      saveFailed: false,
    });
    expect(warn).toHaveBeenCalled();

    await refreshEntryMarks();
    expect(getEntryMarksSnapshot()).toMatchObject({ loadFailed: false, saveFailed: false });
    expect(getEntryMarkColor([sessionEntryMarkKey("h", "a")])).toBe("blue");
  });

  it("刷新读取失败时只标记读取失败", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();
    server.failNextRead();

    await refreshEntryMarks();
    expect(getEntryMarksSnapshot()).toMatchObject({ loadFailed: true, saveFailed: false });
    expect(warn).toHaveBeenCalled();
  });

  it("项目标记按别名匹配并写回当前主键", async () => {
    const current = projectEntryMarkKeys("host:1/project");
    const aliasKeys = projectEntryMarkKeys("host:1/project", ["host:1/project", "host:2/project"]);
    const server = fakeServer({ [aliasKeys[1]!]: "violet" });
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();
    expect(getEntryMarkColor(aliasKeys)).toBe("violet");

    await setEntryMark(aliasKeys, "green");
    expect(server.values().marks[current[0]!]).toBe("green");
    expect(server.values().marks[aliasKeys[1]!]).toBeUndefined();
    expect(getEntryMarkColor(current)).toBe("green");
  });

  it("刷新时合并其他设备的外部改动", async () => {
    const server = fakeServer();
    cleanup = configureEntryMarks({ rpc: server.rpc });
    await flush();
    const keys = [workspaceEntryMarkKey("h", "w")];
    server.externalWrite({ [keys[0]!]: "yellow" });
    await refreshEntryMarks();
    expect(getEntryMarkColor(keys)).toBe("yellow");
  });

  it("没有 RPC 时退化为内存状态，清理后重置", async () => {
    cleanup = configureEntryMarks({});
    const keys = [sessionEntryMarkKey("h", "a")];
    await expect(setEntryMark(keys, "teal")).resolves.toBe(true);
    expect(getEntryMarkColor(keys)).toBe("teal");
    cleanup();
    cleanup = undefined;
    expect(getEntryMarkColor(keys)).toBeUndefined();
  });
});
