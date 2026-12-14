import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import plugin, { DeepHashClient, DEEPHASH_TOOLS, register } from "../src/index.mjs";
import { handleMcpRequest } from "../bin/deephash-mcp.mjs";
import { sourceForMcpClient } from "../src/tools.mjs";
import { formatClaudeHookPayload, runNotify } from "../bin/deephash-notify.mjs";

const VALID_KEY = `dhk_1247001_${"a".repeat(48)}`;

function startStubServer() {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : null;
      seen.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        ua: req.headers["user-agent"],
        body,
      });

      const send = (status, obj) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(obj));
      };

      if (req.headers.authorization !== `Bearer ${VALID_KEY}`) {
        return send(401, { error: "unauthorized" });
      }
      if (req.method === "GET" && req.url.startsWith("/api/v1/directory/search")) {
        return send(200, { results: [{ name: "Pacific Dental", phone: "+16265550199" }] });
      }
      if (req.method === "GET" && req.url.startsWith("/api/v1/voicemail/list")) {
        return send(200, { voicemails: [{ voicemail_id: 6, caller_address: "13235550177", created_at: "2026-12-12 13:38:43", transcript: "Please call back about Friday." }] });
      }
      if (req.method === "GET" && req.url === "/api/v1/ai/agent/memories") {
        return send(200, { memories: [{ id: "m-1", title: "Dentist", content: "Friday 2pm" }] });
      }
      if (req.method === "POST" && req.url === "/api/v1/ai/agent/memories") {
        return send(201, { memory: { id: "m-2", title: body.title, content: body.content } });
      }
      if (req.method === "GET" && req.url === "/api/v1/ai/agent/skills") {
        return send(200, { skills: [], builtin_skills: [{ slug: "missed-call-triage" }] });
      }
      if (req.method === "POST" && req.url === "/api/v1/ai/agent/skills/import") {
        return send(201, { skill: { id: "s-1", slug: "custom-skill" } });
      }
      if (req.method === "POST" && req.url === "/api/v1/ai/agent/alerts") {
        return send(200, { outcome: "alert", sent: true, title: body.title, body: body.body });
      }
      return send(404, { error: "not_found" });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        apiBase: `http://127.0.0.1:${addr.port}/api/v1`,
        seen,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test("rejects missing or malformed dhk_ keys with setup hint", () => {
  assert.throws(() => new DeepHashClient({ apiKey: "" }), /DeepHash iOS/);
  assert.throws(() => new DeepHashClient({ apiKey: "sk_live_not_valid" }), /dhk_/);
  assert.throws(() => new DeepHashClient({ apiKey: "dhk_1247001_short" }), /dhk_/);
});

test("OpenClaw register() exposes all 8 tools and executes against DeepHash API", async () => {
  const stub = await startStubServer();
  try {
    const registered = new Map();
    const api = {
      pluginConfig: { apiKey: VALID_KEY, apiBase: stub.apiBase },
      registerTool(def) {
        registered.set(def.name, def);
      },
    };
    assert.equal(plugin.id, "deephash");
    register(api);
    assert.equal(registered.size, DEEPHASH_TOOLS.length);
    assert.equal(registered.size, 8);

    // 1. Directory lookup
    const dirRes = await registered.get("deephash_lookup_business").execute("c1", { query: "Pacific Dental", city: "Pasadena", region: "CA" });
    const dirJson = JSON.parse(dirRes.content[0].text);
    assert.equal(dirJson.results[0].name, "Pacific Dental");
    // The server limits a search by city, region and country (DirectoryPlace); a free-text `area` was ignored, so "dentists in
    // Pasadena" and "in Seattle" gave the same dentists (12-12). A state needs its country: the US unless another is named.
    const asked = (n) => Object.fromEntries(new URL(stub.seen[n].url, "http://x").searchParams);
    assert.deepEqual(asked(0), { q: "Pacific Dental", city: "Pasadena", region: "CA", country: "US", limit: "5" });
    await registered.get("deephash_lookup_business").execute("c1b", { query: "dentist", city: "London", country: "GB", limit: 3 });
    assert.deepEqual(asked(1), { q: "dentist", city: "London", country: "GB", limit: "3" });
    await registered.get("deephash_lookup_business").execute("c1c", { query: "626-449-0000" });
    assert.deepEqual(asked(2), { q: "626-449-0000", limit: "5" }, "no place named: everywhere");

    // 2. Push alert
    const alertRes = await registered.get("deephash_push_alert").execute("c3", {
      title: "Match found",
      body: "New Mac Studio listing in Pasadena",
    });
    const alertJson = JSON.parse(alertRes.content[0].text);
    assert.equal(alertJson.sent, true);
    // Package 371: the plugin's alerts land in OpenClaw's chat in the app.
    const alertCall = stub.seen.find((r) => r.method === "POST" && r.url === "/api/v1/ai/agent/alerts");
    assert.equal(alertCall.body.source, "openclaw");

    // Verify User-Agent (Cloudflare BIC safe) and Authorization header
    assert.equal(stub.seen[0].ua, "DeepHash-OpenClaw/0.1.0");
    assert.equal(stub.seen[0].auth, `Bearer ${VALID_KEY}`);
  } finally {
    await stub.close();
  }
});

test("MCP stdio handler supports initialize, tools/list, tools/call, and unknown tool error", async () => {
  const stub = await startStubServer();
  try {
    const clientFactory = () => new DeepHashClient({ apiKey: VALID_KEY, apiBase: stub.apiBase });

    const init = await handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize" }, clientFactory);
    assert.equal(init.result.serverInfo.name, "@deephash/openclaw");

    const list = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, clientFactory);
    assert.equal(list.result.tools.length, 8);

    const vm = await handleMcpRequest(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "deephash_list_voicemails", arguments: { unread_only: true } } },
      clientFactory
    );
    const vmJson = JSON.parse(vm.result.content[0].text);
    assert.equal(vmJson.voicemails[0].id, 6);
    assert.equal(vmJson.voicemails[0].words, "Please call back about Friday.");

    const mem = await handleMcpRequest(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "deephash_memory_save", arguments: { title: "Hours", content: "Open 9-5" } } },
      clientFactory
    );
    assert.equal(JSON.parse(mem.result.content[0].text).memory.title, "Hours");

    const unknown = await handleMcpRequest(
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "shell_exec", arguments: {} } },
      clientFactory
    );
    assert.equal(unknown.result.isError, true);
  } finally {
    await stub.close();
  }
});

test("deephash-notify formats Claude Code Stop/Notification hooks and sends iPhone alerts", async () => {
  const stop = formatClaudeHookPayload({
    hook_event_name: "Stop",
    cwd: "/Users/dev/DeepHash",
    last_assistant_message: "Deployed Track B to staging.",
  });
  assert.equal(stop.title, "Claude Code · DeepHash");
  assert.equal(stop.body, "Deployed Track B to staging.");

  const notif = formatClaudeHookPayload({
    hook_event_name: "Notification",
    cwd: "/Users/dev/DeepHash",
    message: "Permission needed to run migration",
  });
  assert.equal(notif.title, "Claude Code needs input · DeepHash");
  assert.equal(notif.body, "Permission needed to run migration");

  const stub = await startStubServer();
  try {
    const res = await runNotify({
      argv: ["--claude-hook"],
      stdinText: JSON.stringify({ hook_event_name: "Stop", cwd: "/tmp/app", message: "Done!" }),
      clientFactory: () => new DeepHashClient({ apiKey: VALID_KEY, apiBase: stub.apiBase }),
    });
    assert.equal(res.sent, true);
    assert.equal(res.title, "Claude Code · app");
    assert.equal(res.body, "Done!");
  } finally {
    await stub.close();
  }
});


test("an MCP client's alerts land in its own chat in the app (package 371)", async () => {
  assert.equal(sourceForMcpClient("claude-code"), "claude_code");
  assert.equal(sourceForMcpClient("codex-mcp-client"), "codex");
  assert.equal(sourceForMcpClient("Visual Studio Code"), "vscode");
  assert.equal(sourceForMcpClient("antigravity"), "antigravity");
  assert.equal(sourceForMcpClient("openclaw"), "openclaw");
  assert.equal(sourceForMcpClient("cursor"), undefined);
  assert.equal(sourceForMcpClient(undefined), undefined);

  const stub = await startStubServer();
  try {
    const clientFactory = () => new DeepHashClient({ apiKey: VALID_KEY, apiBase: stub.apiBase });
    const session = { clientName: "" };
    await handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "claude-code", version: "2.1" } } },
      clientFactory, session);
    await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "deephash_push_alert", arguments: { title: "Done", body: "Tests pass." } } }, clientFactory, session);
    const other = { clientName: "" };
    await handleMcpRequest({ jsonrpc: "2.0", id: 3, method: "tools/call",
      params: { name: "deephash_push_alert", arguments: { title: "Done", body: "No name." } } }, clientFactory, other);
    const alerts = stub.seen.filter((r) => r.url === "/api/v1/ai/agent/alerts");
    assert.equal(alerts[0].body.source, "claude_code");
    assert.equal("source" in alerts[1].body, false, "a client that gave no name: Commands");
  } finally {
    await stub.close();
  }
});
