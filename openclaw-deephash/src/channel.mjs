import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { DeepHashClient, DEFAULT_API_BASE } from "./client.mjs";

const channel = "deephash";
const accountId = "default";
const maxBytes = 15 * 1024 * 1024;
const base = "/ai/agent/channel/";
const ownerOf = key => /^dhk_([0-9]{5,20})_[a-f0-9]{48}$/.exec(key || "")?.[1];
function token(cfg) {
  const value = cfg?.channels?.deephash?.token ?? process.env.DEEPHASH_CHANNEL_KEY;
  return typeof value === "string" ? value.trim() : "";
}
const target = value => String(value ?? "").trim().replace(/^deephash:/i, "");

function account(cfg, id) {
  const opt = cfg?.channels?.deephash;
  const owner = ownerOf(token(cfg));
  return {
    accountId: id || accountId, name: "DeepHash",
    enabled: opt?.enabled !== false && (!id || id === accountId),
    configured: !!owner, owner,
  };
}

function checkOwner(cfg, id, to, settings) {
  const a = account(cfg, id);
  if (!a.enabled || !a.owner || (to !== undefined && target(to) !== a.owner)) {
    throw new Error("DeepHash chat requires the linked owner's account");
  }
  // Keep a gateway accidentally configured with another person's tool keys from acting across accounts.
  for (const key of [settings.apiKey, settings.callingKey]) {
    if (key && (ownerOf(key) !== a.owner || key === token(cfg))) {
      throw new Error("Use separate DeepHash keys from the same account");
    }
  }
  const client = new DeepHashClient({ apiKey: token(cfg), apiBase: settings.apiBase || DEFAULT_API_BASE, fetchImpl: settings.fetchImpl });
  const url = new URL(client.apiBase);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) throw new Error("DeepHash chat requires HTTPS");
  return { client, owner: a.owner };
}

function timeout(signal, ms = 20000) {
  const timer = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timer]) : timer;
}

async function post(link, op, body, signal) {
  const out = await link.client.request("POST", base + op, body, timeout(signal));
  if (out.owner !== link.owner) throw new Error("DeepHash chat owner mismatch");
  return out;
}

// Split by Unicode code point to match the database's 500-character limit.
function chunks(text) {
  const chars = Array.from((text || "").trim());
  const result = [];
  for (let i = 0; i < chars.length;) {
    let end = Math.min(i + 500, chars.length);
    if (end < chars.length) {
      const boundary = chars.slice(i, end).join("").match(/[\s\S]*\s/u)?.[0];
      if (boundary && Array.from(boundary).length > 300) end = i + Array.from(boundary).length;
    }
    const part = chars.slice(i, end).join("");
    if (part.trim()) result.push(part);
    i = end;
  }
  return result;
}

async function retryTransient(send, signal) {
  for (let i = 0; ; i++) {
    try { return await send(); }
    catch (err) {
      if (signal?.aborted || i >= 2 || (err.status && err.status < 500)) throw err;
      await pause(500 * (i + 1), undefined, { signal });
    }
  }
}

async function send(link, text, signal, ref = randomUUID()) {
  let messageId;
  for (const [i, part] of chunks(text).entries()) {
    const body = { text: part, message_id: ref + "." + i, silent: i > 0 };
    const result = await retryTransient(() => post(link, "send", body, signal), signal);
    messageId = result.message_id;
  }
  if (!messageId) throw new Error("Missing DeepHash message");
  return { channel, messageId };
}

async function attachment(message, runtime, signal) {
  if (message.kind !== "file") return {};
  const { file } = message;
  if (!file?.url || !file.size || file.size > maxBytes || !runtime?.media) throw new Error("Attachment unavailable");
  const url = new URL(file.url);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid attachment URL");
  // Use OpenClaw's guarded media fetch. Never forward the channel key to object storage.
  const { buffer, contentType } = await runtime.media.fetchRemoteMedia({
    url: url.href, maxBytes, requireHttps: true, maxRedirects: 0, requestInit: { signal: timeout(signal, 60000) },
  });
  if (buffer.length !== file.size) throw new Error("Incomplete attachment");
  const saved = await runtime.media.saveMediaBuffer(buffer, contentType || file.type, "inbound", maxBytes, file.name);
  return { MediaPath: saved.path, MediaType: saved.contentType || contentType || file.type };
}

async function sendMedia(link, ctx, loadMedia) {
  const { mediaUrl, text, abortSignal } = ctx;
  const load = loadMedia ?? (await import("openclaw/plugin-sdk/web-media")).loadWebMediaRaw;
  const file = await load(mediaUrl, { maxBytes, localRoots: ctx.mediaLocalRoots, readFile: ctx.mediaReadFile });
  if (!file.buffer.length || file.buffer.length > maxBytes) throw new Error("Invalid attachment size");
  const data = new FormData();
  data.set("message_id", randomUUID());
  data.set("file", new Blob([file.buffer], { type: file.contentType }), file.fileName || "attachment");
  const { client, owner } = link;
  const messageId = await retryTransient(async () => {
    const res = await client.fetchImpl(client.apiBase + base + "media", {
      method: "POST", redirect: "error", headers: { Authorization: "Bearer " + client.apiKey },
      signal: timeout(abortSignal, 60000), body: data,
    });
    if (!res.ok) throw Object.assign(new Error("DeepHash file delivery failed"), { status: res.status });
    const out = await res.json();
    if (out.owner !== owner || !out.message_id) throw new Error("Invalid DeepHash receipt");
    return out.message_id;
  }, abortSignal);
  if (text?.trim()) await send(link, text, abortSignal);
  return { channel, messageId };
}

async function receive(link, ctx, dispatch, settings) {
  const { cfg, abortSignal: signal } = ctx;
  const channelRuntime = ctx.channelRuntime ?? settings.runtime?.channel;
  const { owner } = link;
  const { message } = await post(link, "next", {}, signal);
  if (!message) return false;
  if (!/^[a-f0-9-]{36}$/.test(message.id) || !["text", "file"].includes(message.kind)) throw new Error("Invalid DeepHash message");
  let extraContext;
  try {
    extraContext = await retryTransient(() => attachment(message, channelRuntime, signal), signal);
  } catch {
    signal.throwIfAborted();
    // An expired upload must not block every later message or dispatch incomplete instructions.
  }
  const rawBody = message.text || "[Attachment]";
  const receipt = { id: message.id, receipt: randomUUID() };
  if (!(await retryTransient(() => post(link, "accept", receipt, signal), signal)).accepted) return true;
  if (!extraContext) {
    await send(link, "OpenClaw couldn’t open your attachment. Please send it again.", signal, message.id + ".file");
    return true;
  }
  signal.throwIfAborted();
  ctx.setStatus({ ...ctx.getStatus(), lastInboundAt: Date.now() });
  const address = channel + ":" + owner;
  let index = 0;
  let failed = false;
  try {
    await dispatch({
      cfg, channel, channelLabel: "DeepHash", accountId, channelRuntime,
      peer: { kind: "direct", id: owner }, senderId: owner, senderAddress: address,
      recipientAddress: channel + ":agent", conversationLabel: "DeepHash", messageId: message.id,
      provider: channel, surface: channel, originatingChannel: channel, originatingTo: address,
      rawBody, extraContext, timestamp: Date.parse(message.created_at),
      commandAuthorized: false, inboundAccessAuthorized: true,
      assertAuthority: () => signal.throwIfAborted(),
      onRecordError: () => ctx.log?.warn("DeepHash session record failed"),
      onDispatchError: () => { failed = true; },
      deliver: async payload => {
        signal.throwIfAborted();
        if (payload.text?.trim()) await send(link, payload.text, signal, message.id + "." + index++);
        const urls = payload.mediaUrls?.length ? payload.mediaUrls : payload.mediaUrl ? [payload.mediaUrl] : [];
        for (const mediaUrl of urls) await sendMedia(link, { mediaUrl, abortSignal: signal }, settings.loadMedia);
        ctx.setStatus({ ...ctx.getStatus(), lastOutboundAt: Date.now() });
      },
    });
  } catch { failed = true; }
  // Never replay a turn after acceptance. It may already have triggered a tool.
  if (failed && !signal.aborted) {
    await send(link, "OpenClaw couldn’t finish this reply. Check the result before repeating a request.", signal, message.id + ".error");
  }
  return true;
}

export function createChannel(settings = {}) {
  const linkedOwner = ownerOf(token(settings.cfg));
  const recipient = ctx => checkOwner(ctx.cfg, ctx.accountId, ctx.to ?? "", settings);
  return {
    id: channel,
    meta: { id: channel, label: "DeepHash", selectionLabel: "DeepHash", docsPath: "/channels/deephash",
      blurb: "Chat privately with OpenClaw in DeepHash." },
    capabilities: { chatTypes: ["direct"], media: true },
    config: {
      listAccountIds: cfg => cfg?.channels?.deephash || token(cfg) ? [accountId] : [],
      resolveAccount: account,
      isConfigured: a => a.configured, isEnabled: a => a.enabled,
      describeAccount: ({ accountId, name, enabled, configured }) => ({ accountId, name, enabled, configured }),
      resolveAllowFrom: ({ cfg }) => [account(cfg).owner].filter(Boolean),
      resolveDefaultTo: ({ cfg }) => account(cfg).owner,
    },
    messaging: {
      targetPrefixes: [channel],
      normalizeTarget: to => target(to) || undefined,
      inferTargetChatType: () => "direct",
      targetResolver: {
        looksLikeId: to => !!linkedOwner && target(to) === linkedOwner,
        hint: "Use the linked owner's DeepHash ID",
      },
    },
    outbound: {
      deliveryMode: "direct", textChunkLimit: 500,
      resolveTarget({ cfg, accountId, to }) {
        const a = account(cfg, accountId);
        if (!a.enabled || !a.owner || (to != null && target(to) !== a.owner)) {
          return { ok: false, error: new Error("Only the linked DeepHash owner can receive messages") };
        }
        return { ok: true, to: a.owner };
      },
      sendText: ctx => send(recipient(ctx), ctx.text, ctx.abortSignal),
      sendMedia: ctx => sendMedia(recipient(ctx), ctx, settings.loadMedia),
    },
    gateway: {
      async startAccount(ctx) {
        const { cfg, abortSignal: signal } = ctx;
        const link = checkOwner(cfg, ctx.accountId, undefined, settings);
        const dispatch = settings.dispatch ?? (await import("openclaw/plugin-sdk/channel-inbound")).dispatchInboundDirectDm;
        if (typeof dispatch !== "function") throw new Error("Update OpenClaw to enable DeepHash chat");
        let delay = 1000, connected = false;
        const status = patch => ctx.setStatus({ ...ctx.getStatus(), accountId, ...patch });
        try {
          while (!signal.aborted) {
            try {
              if (!connected) {
                await post(link, "connect", {}, signal);
                connected = true;
                status({ running: true, connected: true, lastError: null });
              }
              const active = await receive(link, ctx, dispatch, settings);
              delay = 1000;
              if (!active) await pause(2500, undefined, { signal });
            } catch (err) {
              if (signal.aborted) break;
              if ([401, 403].includes(err.status)) throw new Error("DeepHash rejected the chat key. Check Agent keys.");
              connected = false;
              status({ connected: false, lastError: "DeepHash connection interrupted" });
              await pause(delay, undefined, { signal }).catch(() => {});
              delay = Math.min(delay * 2, 60000);
            }
          }
        } finally {
          status({ running: false, connected: false });
        }
      },
    },
  };
}
