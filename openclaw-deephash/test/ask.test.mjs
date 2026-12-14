import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, readFile, mkdir, writeFile, utimes, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DeepHashClient, askSession, clearOldFiles } from "../src/client.mjs";
import { handleMcpRequest } from "../bin/deephash-mcp.mjs";
import { register } from "../src/index.mjs";

// Package 377: an MCP agent (Copilot in VS Code, OpenClaw, any other) asks the person on their iPhone and waits for the
// answer, as a hook's finished turn waits. Everything here runs against a stand-in API on 127.0.0.1.

const KEY = `dhk_1247001_${"a".repeat(48)}`;
const ALERT = "5b1c9a52-0000-4000-8000-000000000377";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5d00000000049454e44ae426082", "hex");

/** The API as it answers a question: `replies` are the reply asks' answers in order (then 202 forever). */
async function standIn({ asked = { waits: true, sent: true }, replies = [], files = "", replyDelayMs = 0 } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
      const json = (status, obj) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      if (req.url.startsWith("/blob/")) {
        res.writeHead(req.headers.authorization ? 400 : 200); // a signed link takes no key
        return res.end(req.headers.authorization ? "" : PNG);
      }
      if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { error: "unauthorized" });
      if (req.method === "POST" && /^\/api\/v1\/ai\/agent\/hooks\/[a-z_]+\/stop\?wait=1$/.test(req.url)) {
        return json(200, { alert_id: ALERT, kind: "stop", ...asked });
      }
      if (req.method === "GET" && req.url === `/api/v1/ai/agent/hooks/${ALERT}/reply?files=1`) {
        if (replyDelayMs) await new Promise((r) => setTimeout(r, replyDelayMs));
        const [status, body] = replies.length ? replies.shift() : [202, { waiting: true }];
        return json(status, body);
      }
      if (req.method === "GET" && req.url === `/api/v1/ai/agent/hooks/${ALERT}/files`) {
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end(files.replaceAll("BASE", `http://127.0.0.1:${server.address().port}`));
      }
      if (req.method === "DELETE" && req.url === `/api/v1/ai/agent/hooks/${ALERT}/reply`) return json(200, { waiting: false });
      json(404, { error: "not_found" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    seen,
    replies,
    apiBase: `http://127.0.0.1:${server.address().port}/api/v1`,
    close: () => new Promise((r) => server.close(r)),
  };
}

const answered = (reason) => [200, { decision: "block", reason }];

test("Copilot in VS Code asks, waits, and gets the words and the picture", async () => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), "dh-files-"));
  const api = await standIn({
    replyDelayMs: 40,
    replies: [[202, { waiting: true }], answered(
      "The person answered from DeepHash on their phone, in this order:\n1. Postgres. Keep SQLite for the tests.\n" +
      `2. A picture, saved at ~/.deephash/files/${ALERT}/2-board.png (open it to see it)`)],
    files: `BASE/blob/1\t${ALERT}/2-board.png\n`,
  });
  try {
    const session = { clientName: "", progressEveryMs: 15 };
    const notes = [];
    const factory = () => new DeepHashClient({ apiKey: KEY, apiBase: api.apiBase, filesDir });
    await handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "Visual Studio Code" } } }, factory, session);
    const out = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/call", params: {
      name: "deephash_ask_user", arguments: { question: "Which database should the orders use: Postgres or SQLite?" },
      _meta: { progressToken: "p-1" } } }, factory, session, (n) => notes.push(n));

    const ask = api.seen[0];
    assert.equal(ask.url, "/api/v1/ai/agent/hooks/vscode/stop?wait=1", "the question lands in VS Code's chat");
    assert.equal(ask.body.last_assistant_message, "Which database should the orders use: Postgres or SQLite?");
    assert.equal(ask.body.session_id, askSession("vscode", process.cwd()));
    assert.equal(ask.body.cwd, process.cwd());

    const [words, picture] = out.result.content;
    assert.equal(words.type, "text");
    assert.match(words.text, /1\. Postgres\. Keep SQLite for the tests\./);
    const saved = path.join(filesDir, ALERT, "2-board.png");
    assert.ok(words.text.includes(saved), "the answer says where the picture is on this computer");
    assert.ok(!words.text.includes("~/.deephash"), words.text);
    assert.deepEqual(picture, { type: "image", data: PNG.toString("base64"), mimeType: "image/png" });
    assert.deepEqual(await readFile(saved), PNG);
    assert.ok(notes.length >= 1, "the client hears the call is still going");
    assert.deepEqual(Object.keys(notes[0].params).sort(), ["message", "progress", "progressToken"]);
    assert.equal(notes[0].method, "notifications/progress");
    assert.equal(notes[0].params.progressToken, "p-1");
    assert.equal(session.running.size, 0);
    assert.ok(!api.seen.some((r) => r.method === "DELETE"), "an answered question needs no closing");
  } finally {
    await api.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test("only the answer's own files are saved, from the web", async () => {
  const filesDir = await mkdtemp(path.join(os.tmpdir(), "dh-files-"));
  const api = await standIn({
    replies: [answered(`The person answered from DeepHash on their phone, in this order:\n1. A file, saved at ~/.deephash/files/${ALERT}/1-a.png (open it to see it)`)],
    files: [`BASE/blob/1\t../../evil.png`, `BASE/blob/1\t${ALERT}/../x.png`, `BASE/blob/1\t11111111-0000-4000-8000-000000000000/1-a.png`,
      `file:///etc/passwd\t${ALERT}/1-a.png`, `BASE/blob/1\t/${ALERT}/1-a.png`].join("\n"),
  });
  try {
    const client = new DeepHashClient({ apiKey: KEY, apiBase: api.apiBase, filesDir });
    const answer = await client.askUser({ question: "Which one?", source: "vscode" });
    assert.equal(answer.answered, true);
    assert.deepEqual(answer.images, []);
    assert.deepEqual(await readdir(filesDir), [], "nothing saved");
  } finally {
    await api.close();
    await rm(filesDir, { recursive: true, force: true });
  }
});

test("an Alerts only key, and quiet hours, say why nothing waits", async () => {
  for (const [asked, words] of [[{ waits: false, sent: true }, /"Alerts and replies" or "All tools"/], [{ waits: false, sent: false, reason: "quiet_hours" }, /quiet hours/]]) {
    const api = await standIn({ asked });
    try {
      const client = new DeepHashClient({ apiKey: KEY, apiBase: api.apiBase });
      const answer = await client.askUser({ question: "Ship it?", source: "vscode" });
      assert.equal(answer.answered, false);
      assert.match(answer.text, words);
      assert.equal(api.seen.length, 1, "no wait asked for");
    } finally {
      await api.close();
    }
  }
});

test("no answer in time closes the wait and says the answer comes with the next question", async () => {
  const api = await standIn();
  try {
    let clock = 0;
    const client = new DeepHashClient({ apiKey: KEY, apiBase: api.apiBase });
    const answer = await client.askUser({ question: "Ship it?", waitSeconds: 60, now: () => (clock += 25_000) });
    assert.equal(answer.answered, false);
    assert.equal(answer.text, "No answer from the iPhone in 1 min. If the person answers later, the answer comes with your next question.");
    assert.equal(api.seen[0].url, "/api/v1/ai/agent/hooks/commands/stop?wait=1", "a client DeepHash doesn't know asks in Commands");
    assert.equal(api.seen.at(-1).method, "DELETE");
  } finally {
    await api.close();
  }
});

test("a call the client cuts gets no answer; asked again, the same question waits on the first, with no second notification", async () => {
  const api = await standIn({ replyDelayMs: 30 });
  try {
    const session = { clientName: "Visual Studio Code" };
    const factory = () => new DeepHashClient({ apiKey: KEY, apiBase: api.apiBase });
    const ask = (id, question) => handleMcpRequest({ jsonrpc: "2.0", id, method: "tools/call",
      params: { name: "deephash_ask_user", arguments: { question } } }, factory, session);
    const posts = () => api.seen.filter((r) => r.method === "POST").length;

    const first = ask(9, "Ship it?");
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(await handleMcpRequest({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 9 } }, factory, session), null);
    assert.equal(await first, null, "MCP: no answer to a cancelled call");
    assert.equal(session.running.size, 0);
    assert.equal(session.lastAsk.alertId, ALERT, "the question is remembered");
    assert.ok(!api.seen.some((r) => r.method === "DELETE"), "it stays waiting for the agent to ask again");

    api.seen.length = 0;
    const again = ask(10, "Ship it?");
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(posts(), 0, "the same question is not asked again");
    // The answer comes while it waits on the first question.
    const replies = api.replies;
    replies.push(answered("The person answered from DeepHash on their phone: Yes, ship it."));
    const out = await again;
    assert.equal(out.result.content[0].text, "The person answered from DeepHash on their phone: Yes, ship it.");
    assert.equal(session.lastAsk, undefined, "answered: the next question is a new one");

    const other = ask(11, "Which branch?");
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(posts(), 1, "another question is asked");
    await handleMcpRequest({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 11 } }, factory, session);
    assert.equal(await other, null);
  } finally {
    await api.close();
  }
});

test("OpenClaw's plugin has no connection to remember: a cut call closes its question", async () => {
  const api = await standIn({ replyDelayMs: 30 });
  try {
    const client = new DeepHashClient({ apiKey: KEY, apiBase: api.apiBase });
    const stop = new AbortController();
    const call = client.askUser({ question: "Ship it?", signal: stop.signal });
    await new Promise((r) => setTimeout(r, 80));
    stop.abort(new Error("cancelled"));
    await assert.rejects(call);
    assert.equal(api.seen.at(-1).method, "DELETE", "the phone stops showing the question as waiting");
  } finally {
    await api.close();
  }
});

test("OpenClaw's own tools ask in OpenClaw's chat, and the plugin passes the tool's words through", async () => {
  const api = await standIn({ asked: { waits: false, sent: true } });
  try {
    const tools = new Map();
    register({ pluginConfig: { apiKey: KEY, apiBase: api.apiBase }, registerTool: (t) => tools.set(t.name, t) });
    const out = await tools.get("deephash_ask_user").execute("c1", { question: "This one?" });
    assert.equal(api.seen[0].url, "/api/v1/ai/agent/hooks/openclaw/stop?wait=1");
    assert.deepEqual(out.content, [{ type: "text", text: 'This DeepHash key takes no answers. For that, the person makes a key with "Alerts and replies" or "All tools" in DeepHash.' }]);
  } finally {
    await api.close();
  }
});

test("a session is one per tool and folder; files older than 30 days are cleared", async () => {
  assert.equal(askSession("vscode", "/w/App"), askSession("vscode", "/w/App"));
  assert.notEqual(askSession("vscode", "/w/App"), askSession("vscode", "/w/Api"));
  assert.notEqual(askSession("vscode", "/w/App"), askSession("openclaw", "/w/App"));
  assert.match(askSession("vscode", "/w/App"), /^mcp-[0-9a-f]{16}$/);

  const dir = await mkdtemp(path.join(os.tmpdir(), "dh-files-"));
  try {
    await mkdir(path.join(dir, "old"), { recursive: true });
    await mkdir(path.join(dir, "new"), { recursive: true });
    await writeFile(path.join(dir, "old", "1-a.png"), "x");
    await writeFile(path.join(dir, "new", "1-b.png"), "y");
    const now = Date.now();
    const old = new Date(now - 31 * 24 * 3600 * 1000);
    await utimes(path.join(dir, "old", "1-a.png"), old, old);
    await clearOldFiles(dir, now);
    assert.deepEqual(await readdir(dir), ["new"]);
    assert.deepEqual(await readdir(path.join(dir, "new")), ["1-b.png"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
