import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { route } from "./route.mjs";

const routes = {
  资源配额: {
    description: "额度",
    target: "quota-agent",
    endpointEnv: "QUOTA_AGENT_URL",
    tokenEnv: "QUOTA_AGENT_TOKEN",
  },
  使用咨询: {
    description: "产品用法",
    target: "help-toolkit-bot",
    endpointEnv: "HELP_BOT_URL",
    tokenEnv: "HELP_BOT_TOKEN",
  },
};

test("按标签分发，异常时交人工", async (t) => {
  let label = "资源配额";
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push([req.url, req.headers.authorization, JSON.parse(body)]);
    if (req.url === "/model") {
      res.end(
        JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: label } }] }),
      );
    } else {
      if (req.url === "/fail") res.statusCode = 503;
      res.end(JSON.stringify({ reply: req.url }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const env = {
    APUS_URL: base + "/model",
    APUS_API_KEY: "model",
    QUOTA_AGENT_URL: base + "/agent",
    QUOTA_AGENT_TOKEN: "agent",
    HELP_BOT_URL: base + "/bot",
    HELP_BOT_TOKEN: "bot",
  };
  const send = () => route("测试", routes, env);
  assert.equal((await send()).reply, "/agent");
  assert.equal(calls[0][1], "Bearer model");
  const { model, max_tokens, temperature } = calls[0][2];
  assert.deepEqual([model, max_tokens, temperature], ["APUS-Reflex4", 200, 0]);
  assert.deepEqual(calls[1], [
    "/agent",
    "Bearer agent",
    { intent: label, target: "quota-agent", text: "测试" },
  ]);
  label = "使用咨询";
  assert.equal((await send()).reply, "/bot");
  assert.equal(calls[3][1], "Bearer bot");
  for (label of ["unknown", "constructor", "标签：使用咨询", null]) {
    const before = calls.length;
    assert.equal((await send()).fallback, "manual");
    assert.equal(calls.length, before + 1);
  }
  label = "使用咨询";
  env.HELP_BOT_URL = base + "/fail";
  const before = calls.length;
  assert.equal((await send()).reason, "backend_unavailable");
  assert.equal(calls.length, before + 2);
  env.APUS_URL = base + "/fail";
  assert.equal((await send()).reason, "classifier_unavailable");
  delete env.APUS_URL;
  const unconfigured = calls.length;
  assert.equal((await send()).reason, "missing_endpoint");
  assert.equal(calls.length, unconfigured);
});
