import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createExtension, isValidKey } = require("../extension.js");

const VALID_KEY = `dhk_1247001_${"b".repeat(48)}`;

function makeMockVscode({ apiBase, inputs = [], workspaceFolders }) {
  const commands = new Map();
  const providers = new Map();
  const infoMessages = [];
  const errorMessages = [];
  let inputIdx = 0;

  class EventEmitter {
    constructor() {
      this._listeners = [];
      this.event = (fn) => {
        this._listeners.push(fn);
        return { dispose() {} };
      };
    }
    fire(v) {
      for (const fn of this._listeners) fn(v);
    }
    dispose() {}
  }

  class McpStdioServerDefinition {
    constructor(label, command, args, env, version) {
      this.label = label;
      this.command = command;
      this.args = args;
      this.env = env;
      this.version = version;
    }
  }

  const statusBarItem = { text: "", tooltip: "", command: "", shown: false, show() { this.shown = true; }, dispose() {} };

  const vscode = {
    EventEmitter,
    McpStdioServerDefinition,
    StatusBarAlignment: { Right: 2 },
    workspace: {
      workspaceFolders,
      getConfiguration() {
        return { get: (k, def) => (k === "apiBase" ? apiBase : def) };
      },
    },
    window: {
      createStatusBarItem: () => statusBarItem,
      showInputBox: async () => inputs[inputIdx++] ?? undefined,
      showInformationMessage: (m) => infoMessages.push(m),
      showErrorMessage: (m) => errorMessages.push(m),
    },
    lm: {
      registerMcpServerDefinitionProvider(id, provider) {
        providers.set(id, provider);
        return { dispose() {} };
      },
    },
    commands: {
      registerCommand(id, fn) {
        commands.set(id, fn);
        return { dispose() {} };
      },
    },
  };

  const secretStore = new Map();
  const context = {
    subscriptions: [],
    secrets: {
      get: async (k) => secretStore.get(k),
      store: async (k, v) => secretStore.set(k, v),
      delete: async (k) => secretStore.delete(k),
    },
  };

  return { vscode, context, commands, providers, secretStore, statusBarItem, infoMessages, errorMessages };
}

function startAlertStub() {
  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      received.push({ method: req.method, url: req.url, auth: req.headers.authorization, ua: req.headers["user-agent"], body });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ outcome: "alert", sent: true, title: body.title, body: body.body }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        apiBase: `http://127.0.0.1:${server.address().port}/api/v1`,
        received,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test("validates dhk_ key format strictly", () => {
  assert.equal(isValidKey(VALID_KEY), true);
  assert.equal(isValidKey("dhk_bad"), false);
  assert.equal(isValidKey(""), false);
});

test("registers MCP provider, stores key in SecretStorage, resolves MCP env, and sends iPhone alert", async () => {
  const stub = await startAlertStub();
  try {
    const env = makeMockVscode({
      apiBase: stub.apiBase,
      inputs: [VALID_KEY, "Tests passed on staging"],
    });
    const ext = createExtension(env.vscode);
    ext.activate(env.context);

    // Provider registered
    const provider = env.providers.get("deephash.mcp");
    assert.ok(provider, "deephash.mcp provider registered");

    // Connect key via Command Palette
    await env.commands.get("deephash.connectKey")();
    assert.equal(env.secretStore.get("deephash.apiKey"), VALID_KEY);

    // Provide & resolve MCP server definition
    const defs = await provider.provideMcpServerDefinitions();
    assert.equal(defs.length, 1);
    assert.equal(defs[0].command, "npx");
    assert.deepEqual(defs[0].args, ["-y", "--package=@deephash/openclaw", "deephash-mcp"]);
    assert.equal(defs[0].env.DEEPHASH_API_KEY, VALID_KEY);

    const resolved = await provider.resolveMcpServerDefinition(defs[0]);
    assert.equal(resolved.env.DEEPHASH_API_BASE, stub.apiBase);

    // Send iPhone alert
    await env.commands.get("deephash.sendAlert")();
    assert.equal(stub.received.length, 1);
    assert.equal(stub.received[0].url, "/api/v1/ai/agent/alerts");
    assert.equal(stub.received[0].auth, `Bearer ${VALID_KEY}`);
    assert.equal(stub.received[0].ua, "DeepHash-VSCode/0.1.0");
    assert.equal(stub.received[0].body.body, "Tests passed on staging");
    assert.equal(stub.received[0].body.source, "vscode", "VS Code's chat in the app (package 371)");

    // Disconnect key clears SecretStorage
    await env.commands.get("deephash.disconnectKey")();
    assert.equal(env.secretStore.get("deephash.apiKey"), undefined);
  } finally {
    await stub.close();
  }
});

test("the MCP server runs in the open folder, so Copilot's questions are titled with it (package 377)", async () => {
  const folder = { scheme: "file", fsPath: "/Users/dev/App" };
  const open = makeMockVscode({ apiBase: "http://127.0.0.1:9/api/v1", workspaceFolders: [{ uri: folder, name: "App", index: 0 }] });
  createExtension(open.vscode).activate(open.context);
  const [def] = await open.providers.get("deephash.mcp").provideMcpServerDefinitions();
  assert.equal(def.cwd, folder);

  const none = makeMockVscode({ apiBase: "http://127.0.0.1:9/api/v1" });
  createExtension(none.vscode).activate(none.context);
  const [bare] = await none.providers.get("deephash.mcp").provideMcpServerDefinitions();
  assert.equal(bare.cwd, undefined, "no folder open: VS Code picks");
});

// `npx -y @deephash/openclaw` fails ("could not determine executable to run"): the package has two commands and neither has its
// name. Copilot in VS Code could never start the server that way (found 12-12 preparing the first run with the real Copilot).
test("the command VS Code runs starts the MCP server from the package as npm publishes it (package 377)", async (t) => {
  const open = makeMockVscode({ apiBase: "http://127.0.0.1:9/api/v1" });
  createExtension(open.vscode).activate(open.context);
  const [def] = await open.providers.get("deephash.mcp").provideMcpServerDefinitions();

  // The open folder has the packed package installed, so npx finds it there and asks no registry.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "dh-vscode-npx-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const openclaw = fileURLToPath(new URL("../../openclaw-deephash", import.meta.url));
  const tgz = execFileSync("npm", ["pack", "--silent", "--pack-destination", folder], { cwd: openclaw, encoding: "utf8" }).trim();
  fs.writeFileSync(path.join(folder, "package.json"), '{"name":"app","private":true}');
  execFileSync("npm", ["install", "--silent", "--offline", "--no-audit", "--no-fund", `./${tgz}`], { cwd: folder });

  const server = spawn(def.command, def.args, { cwd: folder, env: { ...process.env, npm_config_offline: "true" } });
  t.after(() => server.kill());
  let out = "", err = "";
  server.stderr.on("data", (d) => (err += d));
  const answer = new Promise((resolve) => {
    server.stdout.on("data", (d) => { out += d; if (out.includes("\n")) resolve(out.split("\n")[0]); });
    server.on("close", () => resolve(out));
  });
  server.stdin.on("error", () => {}); // the command that fails closes it at once
  server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Visual Studio Code", version: "1.150.0" } } }) + "\n");
  const line = await answer;
  assert.ok(line.startsWith("{"), `${def.command} ${def.args.join(" ")} did not start the server: ${err.slice(0, 200)}`);
  assert.equal(JSON.parse(line).result.serverInfo.name, "@deephash/openclaw");
});
