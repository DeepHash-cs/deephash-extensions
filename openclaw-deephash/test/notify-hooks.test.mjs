// Package 367: deephash-notify for Codex and Antigravity, and both programs started through npx's symlink.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { PassThrough } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  formatAntigravityPayload,
  formatClaudeHookPayload,
  formatCodexPayload,
  modeOf,
  readStdin,
  readsStdin,
  runNotify,
} from "../bin/deephash-notify.mjs";
import { isMainModule } from "../src/is-main.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const binDir = path.join(here, "..", "bin");
const KEY = "dhk_1247001_" + "a".repeat(48);

function linkDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dh-bin-"));
  fs.symlinkSync(path.join(binDir, "deephash-notify.mjs"), path.join(dir, "deephash-notify"));
  fs.symlinkSync(path.join(binDir, "deephash-mcp.mjs"), path.join(dir, "deephash-mcp"));
  return dir;
}

test("isMainModule sees through a symlink and refuses another file", () => {
  const dir = linkDir();
  const real = pathToFileURL(path.join(binDir, "deephash-notify.mjs")).href;
  assert.equal(isMainModule(real, path.join(dir, "deephash-notify")), true);
  assert.equal(isMainModule(real, path.join(binDir, "deephash-mcp.mjs")), false);
  assert.equal(isMainModule(real, undefined), false);
  assert.equal(isMainModule(real, path.join(dir, "missing")), false);
});

test("deephash-notify runs when started through npx's symlink", () => {
  const dir = linkDir();
  const res = spawnSync(process.execPath, [path.join(dir, "deephash-notify"), "--dry-run", "Build", "green"], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), { dry_run: true, title: "Build", body: "green" });
});

test("deephash-mcp answers when started through npx's symlink", async () => {
  const dir = linkDir();
  const child = spawn(process.execPath, [path.join(dir, "deephash-mcp")], { env: { ...process.env, DEEPHASH_API_KEY: KEY } });
  const line = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no answer in 5 s")), 5000);
    child.stdout.once("data", (d) => {
      clearTimeout(timer);
      resolve(String(d));
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
  });
  child.kill();
  assert.equal(JSON.parse(line).result.serverInfo.name, "@deephash/openclaw");
});

test("a direct alert never waits for stdin, even when it stays open", async () => {
  const started = Date.now();
  const child = spawn(process.execPath, [path.join(binDir, "deephash-notify.mjs"), "--dry-run", "Build", "green"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const code = await new Promise((resolve) => child.on("exit", resolve)); // stdin is never closed
  assert.equal(code, 0);
  assert.ok(Date.now() - started < 2500, "it must not wait for stdin");
  assert.equal(readsStdin(["Build", "green"]), false);
  assert.equal(readsStdin(["--codex", "{}"]), false);
  assert.equal(readsStdin(["--claude-hook"]), true);
  assert.equal(readsStdin(["--antigravity"]), true);
});

test("readStdin gives up on an input that never closes", async () => {
  const open = new PassThrough();
  open.write('{"message":"half');
  assert.equal(await readStdin(open, 50), '{"message":"half');
  assert.equal(open.destroyed, true);
});

test("Codex: its notify JSON becomes a short alert", async () => {
  const codex = {
    type: "agent-turn-complete",
    "thread-id": "t-1",
    "turn-id": "12345",
    cwd: "/Users/me/Projects/DeepHash",
    "input-messages": ["fix the tests"],
    "last-assistant-message": "All   54 tests pass.\nPushed to main.",
  };
  assert.deepEqual(formatCodexPayload(codex), { title: "Codex · DeepHash", body: "All 54 tests pass. Pushed to main." });
  assert.deepEqual(formatCodexPayload({ type: "approval-requested" }), { title: "Codex needs you", body: "Waiting for you." });

  // Codex passes the JSON as the last argument; it is recognized with or without --codex.
  assert.equal(modeOf([JSON.stringify(codex)]), "codex");
  assert.equal(modeOf(["Build", "green"]), "direct");
  const res = await runNotify({ argv: ["--dry-run", JSON.stringify(codex)] });
  assert.equal(res.title, "Codex · DeepHash");
  const res2 = await runNotify({ argv: ["--codex", "--dry-run", "--source", "Codex on Mac Mini", JSON.stringify(codex)] });
  assert.equal(res2.title, "Codex on Mac Mini · DeepHash");
});

test("Antigravity: hook JSON on stdin, titled Antigravity", async () => {
  assert.deepEqual(formatAntigravityPayload({ cwd: "/w/DeepHash", summary: "Refactor done" }), {
    title: "Antigravity · DeepHash",
    body: "Refactor done",
  });
  assert.deepEqual(formatAntigravityPayload({}), { title: "Antigravity", body: "Finished. Your turn." });
  const res = await runNotify({ argv: ["--antigravity", "--dry-run"], stdinText: '{"workspace":"/w/Shop","message":"Waiting"}' });
  assert.deepEqual(res, { dry_run: true, title: "Antigravity · Shop", body: "Waiting", source: "antigravity" });
  const text = await runNotify({ argv: ["--antigravity", "--dry-run"], stdinText: "plain words" });
  assert.equal(text.body, "plain words");
});

test("Antigravity: the Stop hook's own fields (agy 1.5 hooks.json guide)", () => {
  const stop = { hookEventName: "Stop", cwd: "/w/Shop", workspacePaths: ["/w/Shop"], lastUserInput: "Fix the failing unit test",
    terminationReason: "NO_TOOL_CALL", fullyIdle: true, continuationActive: false };
  assert.deepEqual(formatAntigravityPayload(stop), { title: "Antigravity · Shop", body: "Finished: Fix the failing unit test" });
  assert.deepEqual(formatAntigravityPayload({ workspacePaths: ["/w/Api"], terminationReason: "ERROR", error: "model unavailable" }),
    { title: "Antigravity · Api", body: "Stopped with an error: model unavailable" });
  assert.equal(formatAntigravityPayload({ terminationReason: "MAX_INVOCATIONS" }).body, "Stopped at its step limit.");
});

test("Antigravity: the hook sends, then answers {} on stdout as Antigravity requires", async () => {
  const http = await import("node:http");
  let got = null;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      got = { path: req.url, auth: req.headers.authorization, body: JSON.parse(raw) };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"outcome":"alert","sent":true}');
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const dir = linkDir();
  const stdin = JSON.stringify({ cwd: "/w/Shop", lastUserInput: "Add tests", terminationReason: "NO_TOOL_CALL" });
  const run = (key) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(dir, "deephash-notify"), "--antigravity"],
      { env: { ...process.env, DEEPHASH_API_KEY: key, DEEPHASH_API_BASE: base } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
    child.stdin.end(stdin);
  });
  try {
    const ok = await run(KEY);
    assert.equal(ok.code, 0);
    assert.equal(ok.out, "{}\n");
    assert.deepEqual(got, { path: "/api/v1/ai/agent/alerts", auth: `Bearer ${KEY}`,
      body: { title: "Antigravity · Shop", body: "Finished: Add tests", source: "antigravity" } });
    const refused = await run("not-a-key");
    assert.equal(refused.code, 1);
    assert.equal(refused.out, "{}\n", "a failed send still answers {}, so Antigravity doesn't log a broken hook");
  } finally {
    server.close();
  }
});

test("Claude Code keeps its titles; --source renames them", () => {
  assert.equal(formatClaudeHookPayload({ hook_event_name: "Notification", cwd: "/x/App" }).title, "Claude Code needs input · App");
  assert.equal(formatClaudeHookPayload({ hook_event_name: "Stop" }, "Claude on Laptop").title, "Claude on Laptop");
});

test("an alert is sent with the key; nothing to say is an error", async () => {
  let sent = null;
  const clientFactory = () => ({ sendPushAlert: async (a) => ((sent = a), { sent: true }) });
  await runNotify({ argv: ["--codex", JSON.stringify({ type: "agent-turn-complete", cwd: "/p/Web" })], clientFactory });
  assert.deepEqual(sent, { title: "Codex · Web", body: "Turn finished.", source: "codex" });
  await assert.rejects(runNotify({ argv: [], clientFactory }), /Usage/);
});

test("a refused tool or too many alerts says what to do", async () => {
  const { DeepHashClient, errorHint } = await import("../src/client.mjs");
  assert.match(errorHint("insufficient_agent_scope"), /All tools/);
  assert.match(errorHint("too_many_alerts", { retry_after: 1500 }), /30 alerts an hour: try again in 25 min/);
  assert.match(errorHint("too_many_alerts", { limit: "key_hour", retry_after: 1500 }), /30 alerts an hour: try again in 25 min/);
  // Package 377: the account's day, said as such (12-12 a run was told "30 an hour, try again in 757 min").
  assert.match(errorHint("too_many_alerts", { limit: "account_day", retry_after: 45420 }), /200 agent alerts a day: try again in 13 h/);
  assert.match(errorHint("too_many_alerts", { retry_after: 45420 }), /200 agent alerts a day/);
  assert.equal(errorHint("not_found"), "");
  const fetchImpl = async () => new Response(JSON.stringify({ error: "insufficient_agent_scope" }), { status: 403 });
  const client = new DeepHashClient({ apiKey: KEY, fetchImpl });
  await assert.rejects(client.listVoicemails(), (e) => e.status === 403 && /make a key with All tools/.test(e.message));
});

test("each hook names its tool, so the alert lands in that tool's chat in the app (package 371)", async () => {
  const claude = await runNotify({ argv: ["--claude-hook", "--dry-run"], stdinText: '{"hook_event_name":"Stop","cwd":"/w/App"}' });
  assert.equal(claude.source, "claude_code");
  const codex = await runNotify({ argv: ["--dry-run", JSON.stringify({ type: "agent-turn-complete" })] });
  assert.equal(codex.source, "codex");
  const renamed = await runNotify({ argv: ["--claude-hook", "--dry-run", "--source", "Claude on Laptop"], stdinText: "{}" });
  assert.equal(renamed.source, "claude_code", "--source renames the title, never the chat");
  const plain = await runNotify({ argv: ["--dry-run", "Build", "green"] });
  assert.equal(plain.source, undefined, "a script or a long command: Commands");
});

test("the client sends the tool's name only when there is one", async () => {
  const { DeepHashClient } = await import("../src/client.mjs");
  const bodies = [];
  const fetchImpl = async (_url, init) => (bodies.push(JSON.parse(init.body)), new Response(JSON.stringify({ sent: true }), { status: 200 }));
  const client = new DeepHashClient({ apiKey: KEY, fetchImpl });
  await client.sendPushAlert({ title: "T", body: "B", source: "codex" });
  await client.sendPushAlert({ title: "T", body: "B" });
  await client.sendPushAlert({ title: "T", body: "B", source: "  " });
  assert.deepEqual(bodies, [{ title: "T", body: "B", source: "codex" }, { title: "T", body: "B" }, { title: "T", body: "B" }]);
});
