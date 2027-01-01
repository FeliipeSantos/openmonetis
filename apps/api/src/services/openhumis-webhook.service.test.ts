import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { Hono } from "hono";
import { createOpenhumisNotifier } from "../middlewares/openhumis";
import type { ApiVariables } from "../types/context";
import { createOpenhumisWebhook } from "./openhumis-webhook.service";

const secret = "s".repeat(32);

function setup(statuses: number[] = [], files: { id: string; transactionId: string }[] = []) {
  const state = { value: 1 };
  const sent: { url: string; body: Buffer; headers: Record<string, string> }[] = [];
  const webhook = createOpenhumisWebhook({
    url: "https://openhumis.test/hook",
    secret,
    email: "me@example.com",
    findUserId: async () => "me",
    loadExport: async () => ({ value: state.value }),
    loadFile: async (id) =>
      id === "gone" ? null : { name: "nota ção.pdf", content: Buffer.from("%PDF-1") },
    fetch: (async (url: string, init: RequestInit) => {
      sent.push({
        url,
        body: init.body as Buffer,
        headers: init.headers as Record<string, string>,
      });
      return new Response(JSON.stringify({ files }), { status: statuses.shift() ?? 200 });
    }) as typeof fetch,
    retryDelaysMs: [1, 1],
    settleMs: 5,
  });
  assert.ok(webhook);
  return { state, sent, webhook };
}

test("writes close together become one signed delivery, and an unchanged state none", async () => {
  const { sent, webhook } = setup();
  webhook.notify("me");
  webhook.notify("me");
  await webhook.idle();
  assert.equal(sent.length, 1);
  const { exportedAt, ...state } = JSON.parse(gunzipSync(sent[0].body).toString());
  assert.deepEqual(state, { value: 1 });
  assert.ok(Math.abs(Date.now() - exportedAt) < 60_000);
  const expected = createHmac("sha256", secret)
    .update(`${sent[0].headers["x-openhumis-timestamp"]}.`)
    .update(sent[0].body)
    .digest("hex");
  assert.equal(sent[0].headers["x-openhumis-signature"], `sha256=${expected}`);
  webhook.notify("me");
  await webhook.idle();
  assert.equal(sent.length, 1);
});

test("files asked for in the answer follow, signed by their query and hash", async () => {
  const { sent, webhook } = setup(
    [],
    [
      { id: "gone", transactionId: "t" },
      { id: "a", transactionId: "t" },
    ],
  );
  webhook.notify("me");
  await webhook.idle();
  assert.equal(sent.length, 2);
  const { pathname, search, searchParams } = new URL(sent[1].url);
  assert.equal(pathname, "/hook/attachments");
  assert.deepEqual(
    [searchParams.get("id"), searchParams.get("transaction"), searchParams.get("name")],
    ["a", "t", "nota ção.pdf"],
  );
  const headers = sent[1].headers;
  const sha256 = createHash("sha256").update("%PDF-1").digest("hex");
  const expected = createHmac("sha256", secret)
    .update(`${headers["x-openhumis-timestamp"]}.${search}\n${sha256}`)
    .digest("hex");
  assert.equal(headers["x-openhumis-content-sha256"], sha256);
  assert.equal(headers["x-openhumis-signature"], `sha256=${expected}`);
});

test("a file that fails is tried again with the state", async () => {
  const { sent, webhook } = setup([200, 502, 200, 200], [{ id: "a", transactionId: "t" }]);
  webhook.notify("me");
  await webhook.idle();
  assert.equal(sent.length, 4);
});

test("other accounts are never sent", async () => {
  const { sent, webhook } = setup();
  webhook.notify("someone-else");
  await webhook.idle();
  assert.equal(sent.length, 0);
});

test("server failures are tried again, refusals are not", async () => {
  const failing = setup([500, 502]);
  failing.webhook.notify("me");
  await failing.webhook.idle();
  assert.equal(failing.sent.length, 3);
  const refused = setup([409]);
  refused.webhook.notify("me");
  await refused.webhook.idle();
  assert.equal(refused.sent.length, 1);
});

test("without configuration, or with a short secret, it is off", () => {
  const rest = {
    findUserId: async () => null,
    loadExport: async () => null,
    loadFile: async () => null,
  };
  assert.equal(
    createOpenhumisWebhook({ url: undefined, secret: undefined, email: undefined, ...rest }),
    null,
  );
  assert.equal(
    createOpenhumisWebhook({ url: "https://x.test", secret: "short", email: "a", ...rest }),
    null,
  );
});

test("the middleware tells only about writes that worked", async () => {
  const calls: string[] = [];
  const app = new Hono<{ Variables: ApiVariables }>();
  app.use(
    "*",
    createOpenhumisNotifier({ notify: (id) => void calls.push(id), idle: async () => {} }),
  );
  app.use("*", async (context, next) => {
    context.set("userId", "me");
    await next();
  });
  app.get("/", (context) => context.text("ok"));
  app.post("/", (context) => context.text("ok"));
  app.delete("/", (context) => context.text("no", 400));
  await app.request("/");
  await app.request("/", { method: "DELETE" });
  assert.deepEqual(calls, []);
  await app.request("/", { method: "POST" });
  assert.deepEqual(calls, ["me"]);
});
