/**
 * Zero-dependency DeepHash API client for external OpenClaw / MCP runtimes.
 * Uses scoped `dhk_<vid>_<48hex>` personal access tokens created on the user's iPhone.
 */

import { createHash } from "node:crypto";
import { mkdir, readdir, rmdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DEFAULT_API_BASE = "https://api.aiforce.net/api/v1";
export const USER_AGENT = "DeepHash-OpenClaw/0.3.0";

const TOKEN_RE = /^dhk_(\d{5,20})_([0-9a-f]{48})$/;

export function validateApiKey(rawKey) {
  const key = typeof rawKey === "string" ? rawKey.trim() : "";
  if (!TOKEN_RE.test(key)) {
    throw new Error(
      "Missing or invalid DeepHash apiKey (expected dhk_<id>_<48hex>). Create one in DeepHash iOS -> You -> AI -> Agent keys -> New key."
    );
  }
  return key;
}

/** What to do about the server's refusals a person can fix (package 367). */
export function errorHint(code, data = {}) {
  if (code === "insufficient_agent_scope") {
    return " (this key can't use this tool: in DeepHash, make a key with All tools)";
  }
  if (code === "contact_not_found" || code === "contact_changed") {
    return " (ask the owner to check Speed dial on the DeepHash calling page or enable Use with OpenClaw in the app. Never guess another name or number.)";
  }
  if (code === "invalid_schedule") {
    return " (ask the owner to confirm the future date, local time and time zone. Do not dial immediately.)";
  }
  if (code === "key_expires_before_call") {
    return " (the calling key expires before this call. The owner can create a new calling key on the DeepHash calling page.)";
  }
  if (code === "too_many_alerts") {
    const seconds = Number(data?.retry_after || 0);
    const wait = seconds > 5400 ? `${Math.round(seconds / 3600)} h` : `${Math.max(1, Math.ceil(seconds / 60))} min`;
    // The server says which limit (package 377); an older one only how long, and only the day's lasts over an hour.
    return data?.limit === "account_day" || (!data?.limit && seconds > 3600)
      ? ` (an account gets at most 200 agent alerts a day: try again in ${wait})`
      : ` (a key sends at most 30 alerts an hour: try again in ${wait})`;
  }
  return "";
}

/** How long a question waits for the answer from the phone: the hook's wait (DEEPHASH_WAIT's default, package 372). */
export const ASK_WAIT_SECONDS = 600;
/** Pictures and files from the phone are saved where the hook saves them (package 374) and kept 30 days. */
export const FILES_DIR = path.join(os.homedir(), ".deephash", "files");
const KEEP_MS = 30 * 24 * 3600 * 1000;
const IMAGE_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };
/** A bigger picture reaches the agent as its saved path only. */
const INLINE_IMAGE_MAX = 4 * 1024 * 1024;
const ALERT_RE = /^[0-9a-f-]{36}$/;

/**
 * The agent session a question belongs to (package 377): one per tool and folder, so words the person sends from the
 * phone between questions go with the next question asked there, as with a hook's next stop.
 */
export function askSession(source, cwd) {
  return "mcp-" + createHash("sha256").update(`${source}\n${cwd}`).digest("hex").slice(0, 16);
}

/** Deletes saved pictures and files older than 30 days, and folders left empty, as the hook does. */
export async function clearOldFiles(dir = FILES_DIR, nowMs = Date.now()) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const p = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) {
        await clearOldFiles(p, nowMs);
        if ((await readdir(p)).length === 0) await rmdir(p);
      } else if (entry.isFile() && nowMs - (await stat(p)).mtimeMs > KEEP_MS) {
        await rm(p, { force: true });
      }
    } catch {
      // Another process got there first: nothing to do.
    }
  }
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("cancelled"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason ?? new Error("cancelled"));
    }, { once: true });
  });

/**
 * A voicemail as an agent needs it: who, when (in the person's own time: the server's is UTC), and the words. Never the
 * recording's link, which opens for anyone who has it for a week, nor the account's ids: an agent's context goes to its AI company.
 */
export function voicemailForAgent(v, timeZone) {
  const digits = String(v.caller_address ?? "");
  const us = /^1?(\d{3})(\d{3})(\d{4})$/.exec(digits);
  const at = new Date(`${String(v.created_at ?? "").replace(" ", "T")}Z`);
  const words = String(v.transcript ?? "").trim();
  return {
    id: v.voicemail_id,
    ...(v.caller_display_name ? { from: v.caller_display_name } : {}),
    number: us ? us.slice(1).join("-") : digits,
    received: Number.isNaN(at.getTime()) ? null : new Intl.DateTimeFormat("en-US", {
      weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone,
    }).format(at).replaceAll("\u202f", " "),
    seconds: v.duration_sec,
    unread: !v.read_at,
    words: words || null,
    ...(words ? (v.transcript_lang ? { language: v.transcript_lang } : {})
      : { no_words: "DeepHash has no text of it here: it writes out voicemails on its server with Pro. The person can read or play it in DeepHash on the iPhone." }),
  };
}

export class DeepHashClient {
  /**
   * @param {{ apiKey?: string, apiBase?: string, fetchImpl?: typeof fetch, filesDir?: string }} opts
   */
  constructor(opts = {}) {
    this.apiKey = validateApiKey(opts.apiKey ?? process.env.DEEPHASH_API_KEY ?? "");
    this.apiBase = (opts.apiBase ?? process.env.DEEPHASH_API_BASE ?? DEFAULT_API_BASE).replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    this.filesDir = opts.filesDir ?? FILES_DIR;
    if (typeof this.fetchImpl !== "function") {
      throw new Error("Node 20+ with global fetch is required.");
    }
  }

  /**
   * @param {string} method
   * @param {string} path
   * @param {Record<string, unknown> | undefined} body
   */
  async request(method, path, body = undefined, signal = undefined) {
    const { res, data, cleanPath } = await this.call(method, path, body, signal);
    if (!res.ok) {
      const code = data?.error || data?.message || `HTTP ${res.status}`;
      const err = new Error(`DeepHash API ${method} ${cleanPath} failed (${res.status}): ${code}${errorHint(code, data)}`);
      err.status = res.status;
      err.payload = data;
      throw err;
    }
    return data;
  }

  /** One API call, whatever its status: the response, its text, and the text as JSON when it is JSON. */
  async call(method, path, body = undefined, signal = undefined) {
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    const url = `${this.apiBase}${cleanPath}`;
    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    };
    const init = { method, headers, redirect: "error" };
    if (signal) init.signal = signal;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    const res = await this.fetchImpl(url, init);
    const text = await res.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }
    return { res, text, data, cleanPath };
  }

  async lookupBusiness({ query, city, region, country, limit = 5 }) {
    const params = new URLSearchParams();
    params.set("q", String(query || "").trim());
    // The place is a limit of its own: in the words of the search it only matches names.
    if (city) params.set("city", String(city).trim());
    if (region) params.set("region", String(region).trim());
    if (country || region) params.set("country", String(country || "US").trim());
    if (limit) params.set("limit", String(Math.max(1, Math.min(20, Number(limit) || 5))));
    return this.request("GET", `/directory/search?${params.toString()}`);
  }

  async listVoicemails({ limit = 10, unreadOnly = false } = {}) {
    const params = new URLSearchParams();
    params.set("limit", String(Math.max(1, Math.min(50, Number(limit) || 10))));
    if (unreadOnly) params.set("unread_only", "1");
    const { voicemails = [] } = await this.request("GET", `/voicemail/list?${params.toString()}`);
    return { voicemails: voicemails.map((v) => voicemailForAgent(v)) };
  }

  async listMemories() {
    return this.request("GET", "/ai/agent/memories");
  }

  async saveMemory({ category = "fact", title, content, pinned = false }) {
    return this.request("POST", "/ai/agent/memories", {
      category,
      title: String(title || "").trim(),
      content: String(content || "").trim(),
      source: "research",
      pinned: Boolean(pinned),
    });
  }

  async listSkills() {
    return this.request("GET", "/ai/agent/skills");
  }

  async importSkill({ markdown }) {
    return this.request("POST", "/ai/agent/skills/import", {
      markdown: String(markdown || ""),
    });
  }

  /**
   * `source` names the tool, so the alert lands in that tool's chat in the DeepHash app (claude_code, codex, antigravity,
   * openclaw, vscode); without one it lands in Commands.
   */
  async sendPushAlert({ title, body, source }) {
    const payload = {
      title: String(title || "").trim(),
      body: String(body || "").trim(),
    };
    const tool = typeof source === "string" ? source.trim() : "";
    if (tool) payload.source = tool;
    return this.request("POST", "/ai/agent/alerts", payload);
  }

  /**
   * Asks the person on their iPhone and waits for the answer (package 377). The question is an alert in the tool's chat in
   * the DeepHash app that waits, as a hook's finished turn does; an "Alerts only" key takes no answers. Pictures and
   * files in the answer are saved in ~/.deephash/files/, and pictures come back inline too. `resume` waits on a question
   * already asked (its alert) instead of asking again; `onAsked` hears the question's alert; `keepOnCancel` leaves the
   * question waiting when `signal` stops the call (the client cut it and may ask again: the server stops showing it as
   * waiting 40 s after the last ask anyway).
   *
   * @returns {Promise<{answered: boolean, text: string, images: Array<{type: "image", data: string, mimeType: string}>}>}
   */
  async askUser({ question, source, cwd = process.cwd(), waitSeconds = ASK_WAIT_SECONDS, signal, filesDir = this.filesDir, now = Date.now,
    resume, onAsked, keepOnCancel = false } = {}) {
    const words = String(question || "").trim();
    if (!words) throw new Error("The question is empty.");
    const tool = (typeof source === "string" && source.trim()) || "commands";
    const folder = String(cwd || "");
    const hook = { hook_event_name: "Stop", session_id: askSession(tool, folder), last_assistant_message: words };
    // The folder names the alert ("VS Code · App"); the home folder or the disk's top names nothing.
    if (folder && folder !== "/" && folder !== os.homedir()) hook.cwd = folder;

    let alertId = typeof resume === "string" && ALERT_RE.test(resume) ? resume : "";
    if (!alertId) {
      const asked = await this.request("POST", `/ai/agent/hooks/${encodeURIComponent(tool)}/stop?wait=1`, hook, signal);
      alertId = String(asked?.alert_id || "");
      if (asked?.waits !== true || !ALERT_RE.test(alertId)) {
        const text = asked?.reason === "quiet_hours"
          ? "It is quiet hours on the person's iPhone: the question is kept in DeepHash without a notification. Go on without the answer; if they answer later, it comes with your next question."
          : 'This DeepHash key takes no answers. For that, the person makes a key with "Alerts and replies" or "All tools" in DeepHash.';
        return { answered: false, text, images: [] };
      }
    }
    onAsked?.(alertId);

    const end = now() + waitSeconds * 1000;
    try {
      while (now() < end) {
        let reply;
        try {
          reply = await this.call("GET", `/ai/agent/hooks/${alertId}/reply?files=1`, undefined, signal);
        } catch (err) {
          if (signal?.aborted) throw err;
          await sleep(5000, signal); // no connection: ask again in a moment, as the hook does
          continue;
        }
        if (reply.res.status === 200) return await this.answerOf(alertId, reply.data, filesDir, signal);
        if (reply.res.status === 404) return { answered: false, text: "The question was deleted in DeepHash.", images: [] };
        if (reply.res.status !== 202) {
          throw new Error(`DeepHash API GET ${reply.cleanPath} failed (${reply.res.status}): ${reply.data?.error || "error"}`);
        }
      }
    } catch (err) {
      if (!(keepOnCancel && signal?.aborted)) await this.stopWaiting(alertId);
      throw err;
    }
    await this.stopWaiting(alertId);
    const minutes = Math.max(1, Math.round(waitSeconds / 60));
    return {
      answered: false,
      text: `No answer from the iPhone in ${minutes} min. If the person answers later, the answer comes with your next question.`,
      images: [],
    };
  }

  /** The phone stops showing the question as waiting (the person may still send words: they go with the next question). */
  async stopWaiting(alertId) {
    try {
      await this.call("DELETE", `/ai/agent/hooks/${alertId}/reply`);
    } catch {
      // Gone already, or no connection: the server stops showing it as waiting a minute later anyway.
    }
  }

  /** The answer as the agent reads it: the hook's words, with saved files' real paths, and the pictures inline. */
  async answerOf(alertId, hookJson, filesDir, signal) {
    let text = String(hookJson?.reason || hookJson?.hookSpecificOutput?.decision?.behavior || "");
    const images = [];
    if (text.includes("~/.deephash/files/")) {
      const listing = await this.call("GET", `/ai/agent/hooks/${alertId}/files`, undefined, signal);
      for (const line of listing.res.ok ? listing.text.split("\n") : []) {
        const [url, rel] = line.split("\t");
        // Only {alert}/{n}-{name} of this answer, and only from the web.
        if (!rel || !rel.startsWith(`${alertId}/`) || !/^[0-9a-f-]{36}\/[0-9]{1,3}-[A-Za-z0-9._-]{1,90}$/.test(rel)) continue;
        if (!/^https?:\/\//.test(url || "")) continue;
        try {
          const res = await this.fetchImpl(url, signal ? { signal } : {});
          if (!res.ok) continue;
          const bytes = Buffer.from(await res.arrayBuffer());
          const file = path.join(filesDir, rel);
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, bytes);
          const type = IMAGE_TYPES[path.extname(rel).slice(1).toLowerCase()];
          if (type && bytes.length <= INLINE_IMAGE_MAX) images.push({ type: "image", data: bytes.toString("base64"), mimeType: type });
        } catch (err) {
          if (signal?.aborted) throw err;
        }
      }
      await clearOldFiles(filesDir);
      text = text.split("~/.deephash/files/").join(filesDir.replace(/\/+$/, "") + "/");
    }
    return { answered: true, text, images };
  }
}
