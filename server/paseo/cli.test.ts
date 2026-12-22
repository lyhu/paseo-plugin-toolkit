import { describe, expect, it, vi } from "vitest";
import { createPaseoCli } from "./cli";

describe("createPaseoCli", () => {
  it("isolates listen cache per adapter instance and supports injected execFile/home", async () => {
    const execA = vi
      .fn()
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          home: "/home-a",
          listen: "0.0.0.0:1111",
          connectedDaemon: "reachable",
        }),
        stderr: "",
      })
      .mockResolvedValue({ stdout: JSON.stringify({ ok: "a" }), stderr: "" });
    const execB = vi
      .fn()
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          home: "/home-b",
          listen: "[::]:2222",
          connectedDaemon: "reachable",
        }),
        stderr: "",
      })
      .mockResolvedValue({ stdout: JSON.stringify({ ok: "b" }), stderr: "" });

    const cliA = createPaseoCli({ execFile: execA, home: () => "/home-a", binary: () => "paseo" });
    const cliB = createPaseoCli({ execFile: execB, home: () => "/home-b", binary: () => "paseo" });

    expect(await cliA.localAgentCommand(["list"], new AbortController().signal)).toEqual({
      ok: "a",
    });
    expect(await cliB.localAgentCommand(["list"], new AbortController().signal)).toEqual({
      ok: "b",
    });
    expect(execA.mock.calls[1]![1]).toEqual([
      "--host",
      "127.0.0.1:1111",
      "agent",
      "list",
      "--json",
    ]);
    expect(execB.mock.calls[1]![1]).toEqual(["--host", "[::1]:2222", "agent", "list", "--json"]);

    // 第二次调用应命中各自缓存。
    await cliA.localAgentCommand(["list"], new AbortController().signal);
    expect(execA).toHaveBeenCalledTimes(3);
  });

  it("rethrows AbortError without wrapping or clearing cached listen address", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    const exec = vi
      .fn()
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          home: "/home-a",
          listen: "127.0.0.1:3333",
          connectedDaemon: "reachable",
        }),
        stderr: "",
      })
      .mockResolvedValueOnce({ stdout: JSON.stringify({ ok: 1 }), stderr: "" })
      .mockRejectedValueOnce(abortError)
      .mockResolvedValueOnce({ stdout: JSON.stringify({ ok: 2 }), stderr: "" });

    const cli = createPaseoCli({ execFile: exec, home: () => "/home-a", binary: () => "paseo" });
    await cli.localAgentCommand(["list"], new AbortController().signal);
    const controller = new AbortController();
    controller.abort();
    await expect(cli.localAgentCommand(["list"], controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    // 若未传入已中止 signal，而是底层抛出 AbortError，同样不能清缓存。
    await expect(cli.localAgentCommand(["list"], new AbortController().signal)).rejects.toBe(
      abortError,
    );
    expect(await cli.localAgentCommand(["list"], new AbortController().signal)).toEqual({ ok: 2 });
    // status 仍只调用了 1 次，说明 AbortError 未清缓存。
    expect(exec.mock.calls.filter((call) => call[1].includes("status"))).toHaveLength(1);
  });
});
