import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "../src/index.mjs";
import { createChannel } from "../src/channel.mjs";

const owner = "1247001";
const token = "dhk_" + owner + "_" + "b".repeat(48);
const cfg = { channels: { deephash: { token } } };
const message = { id: "ac096118-4278-49bc-afbe-b1e648004556", kind: "text", text: "Dial Maya tomorrow", created_at: "2026-12-14T17:00:00Z" };
const apiBase = "https://api.invalid/api/v1";

function gateway(options = {}) {
  const controller = new AbortController();
  let state = {};
  const requests = [];
  const delivered = [];
  const ctx = {
    cfg, accountId: "default", abortSignal: controller.signal,
    getStatus: () => state, setStatus: next => { state = next; },
    channelRuntime: options.runtime,
  };
  const fetchImpl = async (url, init) => {
    const op = url.split("/").at(-1);
    assert.equal(url, apiBase + "/ai/agent/channel/" + op);
    assert.equal(init.headers.Authorization, "Bearer " + token);
    assert.equal(init.redirect, "error");
    const body = init.body instanceof FormData ? init.body : JSON.parse(init.body);
    requests.push([op, body]);
    const out = { owner, message_id: "reply", accepted: options.accept ?? true };
    if (op === "next") {
      if (requests.filter(([name]) => name === "next").length > 1) controller.abort();
      else out.message = options.message ?? message;
    }
    if (op === "send") delivered.push(body);
    return options.respond?.(op, out, controller) ?? Response.json(out);
  };
  const plugin = createChannel({ apiBase, fetchImpl, dispatch: options.dispatch ?? (async () => {}), loadMedia: options.loadMedia });
  return { plugin, requests, delivered, ctx, controller, run: () => plugin.gateway.startAccount(ctx) };
}

test("channel is opt-in, private and separate from all tool scopes", async () => {
  let chan;
  const tools = [];
  register({ config: cfg, registerChannel: ({ plugin }) => { chan = plugin; }, registerTool: t => tools.push(t) });
  const manifest = JSON.parse(await readFile(new URL("../openclaw.plugin.json", import.meta.url)));
  assert.equal(manifest.channelConfigs.deephash.uiHints.token.sensitive, true);
  assert.deepEqual(manifest.channels, [chan.id]);
  assert.deepEqual(chan.capabilities.chatTypes, ["direct"]);
  assert.deepEqual(chan.config.listAccountIds(cfg), ["default"]);
  assert.equal(chan.messaging.targetResolver.looksLikeId("deephash:" + owner), true);
  assert.equal(chan.messaging.targetResolver.looksLikeId("deephash:9999999"), false);
  assert.deepEqual(chan.outbound.resolveTarget({ cfg, to:"deephash:"+owner }), { ok:true, to:owner });
  assert.equal(chan.outbound.resolveTarget({ cfg, to:"1234567" }).ok, false);
  assert.deepEqual(chan.config.resolveAllowFrom({ cfg }), [owner]);
  assert.equal(JSON.stringify(chan.config.resolveAccount(cfg)).includes(token), false);
  assert.equal(chan.config.resolveAccount({ channels: { deephash: { token, enabled: false } } }).enabled, false);
  assert.equal(chan.config.resolveAccount(cfg, "foreign").enabled, false);
  assert.equal(tools.length, 0);
});

test("gateway acknowledges before dispatch, runs one turn and returns the answer to the same owner", { timeout: 3000 }, async () => {
  let turn;
  const g = gateway({ dispatch: async event => {
    turn = event;
    await event.deliver({ text: "You can review the call in DeepHash." });
  }});
  await g.run();
  assert.deepEqual(g.requests.map(([op]) => op), ["connect","next","accept","send","next"]);
  assert.equal(g.requests[2][1].id, message.id);
  assert.match(g.requests[2][1].receipt, /^[a-f0-9-]{36}$/);
  assert.equal(turn.rawBody, message.text);
  assert.deepEqual(turn.peer, { kind: "direct", id: owner });
  assert.equal(turn.originatingTo, "deephash:" + owner);
  assert.equal(turn.commandAuthorized, false);
  assert.equal(turn.inboundAccessAuthorized, true);
  assert.equal(g.delivered[0].text, "You can review the call in DeepHash.");
  assert.equal(g.ctx.getStatus().running, false);
  assert.throws(() => turn.assertAuthority());
});

test("declined acceptance never runs the agent and a failed turn is never replayed", async () => {
  let turns = 0;
  const dispatch = async () => { turns++; throw new Error("private error"); };
  await gateway({ accept: false, dispatch }).run();
  assert.equal(turns, 0);
  const g = gateway({ dispatch });
  await g.run();
  assert.equal(turns, 1);
  assert.match(g.delivered[0].text, /Check the result/);
  assert.doesNotMatch(g.delivered[0].text, /private error/);
});

test("owner only, including proactive sends, other account keys and redirects", async () => {
  const g = gateway();
  for (const to of ["", undefined, "deephash:1234567","1247001/other"]) {
    assert.throws(() => g.plugin.outbound.sendText({ cfg, to, text:"Hi" }), /owner/);
  }
  for (const settings of [{ apiBase: "http://api.invalid" }, { callingKey: token }, { apiKey: token.replace(owner,"1234567") }]) {
    assert.throws(() => createChannel(settings).outbound.sendText({ cfg, to: owner, text: "Hi" }), /HTTPS|separate/);
  }
  assert.equal(g.requests.length, 0);
  const text = "🌎".repeat(499) + "Hello\n" + "🤝".repeat(530);
  const result = await g.plugin.outbound.sendText({ cfg, to: "deephash:" + owner, text });
  assert.equal(result.messageId, "reply");
  assert.equal(g.delivered.map(item => item.text).join(""),text);
  assert.ok(g.delivered.every(item => Array.from(item.text).length <= 500));
  assert.deepEqual(g.delivered.map(item => item.silent),[false,true,true]);
  assert.equal(new Set(g.delivered.map(item => item.message_id)).size, 3);
});

test("retry retains delivery ID and a revoked key stops the loop without revealing responses", async () => {
  let fail = true;
  const g = gateway({ respond: (op) => {
    if (op === "send" && fail) { fail = false; return Response.json({}, { status: 503 }); }
    if (op === "next") return Response.json({ error: token }, { status: 403 });
  }});
  await g.plugin.outbound.sendText({ cfg, to: owner, text: "Update" });
  assert.equal(g.delivered[0].message_id, g.delivered[1].message_id);
  await assert.rejects(g.run(), err => /rejected/.test(err.message) && !err.message.includes(token));
  assert.equal(g.ctx.getStatus().connected,false);
});

test("inbound photo uses the SDK media store, outbound file uses private multipart", { timeout: 3000 }, async () => {
  const file = { url: "https://media.invalid/photo?signature=private", type: "image/png", size: 3, name: "photo.png" };
  let fetch, saved, event;
  const g = gateway({
    message: { ...message, kind:"file", file },
    runtime: { media: {
      fetchRemoteMedia: async options => { fetch = options; return { buffer:Buffer.from("pic") }; },
      saveMediaBuffer: async (...args) => { saved = args; return { path:"/media/inbound/photo.png" }; },
    }},
    dispatch: async ctx => { event = ctx; await ctx.deliver({ mediaUrls: ["file:///approved/report.pdf"] }); },
    loadMedia: async () => ({ fileName:"report.pdf", buffer:Buffer.from("data"), contentType:"application/pdf" }),
  });
  await g.run();
  assert.equal(fetch.requireHttps,true);
  assert.equal(fetch.maxRedirects,0);
  assert.equal(fetch.requestInit.headers,undefined);
  assert.equal(saved[2],"inbound");
  assert.equal(event.extraContext.MediaPath,"/media/inbound/photo.png");
  assert.equal(event.extraContext.MediaType,file.type);
  assert.ok(!JSON.stringify(event).includes("signature="));
  const form = g.requests.find(([op]) => op === "media")[1];
  assert.equal(form.get("file").name,"report.pdf");
  assert.equal(await form.get("file").text(),"data");
});

test("a lost receipt retries the same acceptance and a bad file never dispatches text alone", { timeout: 5000 }, async () => {
  let drop = true, turns = 0;
  const g = gateway({
    message: { ...message, kind:"file", file:{ url:"http://localhost/bad", size:1 } },
    dispatch: async () => { turns++; },
    respond(op) {
      if (op === "accept" && drop) { drop = false; throw new Error("Lost response"); }
    },
  });
  await g.run();
  const accept = g.requests.filter(([op]) => op === "accept");
  assert.equal(accept.length,2);
  assert.deepEqual(accept[0],accept[1]);
  assert.equal(turns,0);
  assert.match(g.delivered[0].text,/attachment/);
});
