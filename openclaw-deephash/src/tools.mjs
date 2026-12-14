/**
 * Shared tool definitions + execution dispatch used by BOTH the OpenClaw plugin
 * (`src/index.mjs`) and the standalone MCP stdio server (`bin/deephash-mcp.mjs`).
 */

import { ASK_WAIT_SECONDS } from "./client.mjs";

export const DEEPHASH_TOOLS = [
  {
    name: "deephash_lookup_business",
    description:
      "Search DeepHash's business directory for phone numbers, locations, and business info.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", description: "Business name, service type, or phone digits." },
        city: { type: "string", description: "City, without the state (e.g. 'Pasadena'). Give it whenever the place matters." },
        region: { type: "string", description: "State or province, as a code (e.g. 'CA')." },
        country: { type: "string", description: "Two-letter country code (e.g. 'US', 'GB'). US when only a state is given." },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "Max results (default 5)." },
      },
      required: ["query"],
    },
    async execute(client, args) {
      return client.lookupBusiness({
        query: args.query,
        city: args.city,
        region: args.region,
        country: args.country,
        limit: args.limit,
      });
    },
  },
  {
    name: "deephash_list_voicemails",
    description:
      "List the user's recent DeepHash voicemails: who called, when (the user's local time) and the words, which DeepHash writes out for Pro.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Max voicemails (default 10)." },
        unread_only: { type: "boolean", description: "Only return unread voicemails." },
      },
    },
    async execute(client, args) {
      return client.listVoicemails({
        limit: args.limit,
        unreadOnly: Boolean(args.unread_only),
      });
    },
  },
  {
    name: "deephash_memory_read",
    description: "Read saved agent memories from the user's DeepHash account (never includes E2EE chats).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
    async execute(client) {
      return client.listMemories();
    },
  },
  {
    name: "deephash_memory_save",
    description: "Save a durable fact, preference, contact, or business note to DeepHash agent memory.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        category: {
          type: "string",
          enum: ["preference", "fact", "rule", "contact", "business"],
          description: "Memory category (default 'fact').",
        },
        title: { type: "string", description: "Short title (<=120 chars)." },
        content: { type: "string", description: "Memory body (<=2000 chars)." },
        pinned: { type: "boolean", description: "Pin memory to always appear first." },
      },
      required: ["title", "content"],
    },
    async execute(client, args) {
      return client.saveMemory({
        category: args.category ?? "fact",
        title: args.title,
        content: args.content,
        pinned: Boolean(args.pinned),
      });
    },
  },
  {
    name: "deephash_list_skills",
    description: "List installed skills and built-in DeepHash SKILL.md catalog items.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
    async execute(client) {
      return client.listSkills();
    },
  },
  {
    name: "deephash_import_skill",
    description: "Sync/import an OpenClaw-compatible SKILL.md document into DeepHash.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        markdown: { type: "string", description: "Complete SKILL.md content with YAML frontmatter." },
      },
      required: ["markdown"],
    },
    async execute(client, args) {
      return client.importSkill({ markdown: args.markdown });
    },
  },
  {
    name: "deephash_push_alert",
    description:
      "Send a concise push notification alert to the user's iPhone via DeepHash (automatically respects configured quiet hours).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string", description: "Short alert title (<=120 chars)." },
        body: { type: "string", description: "Concise alert message (<=500 chars)." },
      },
      required: ["title", "body"],
    },
    async execute(client, args, context = {}) {
      return client.sendPushAlert({
        title: args.title,
        body: args.body,
        source: context.source,
      });
    },
  },
  {
    name: "deephash_ask_user",
    description:
      "Ask the user a question on their iPhone and wait for the answer (up to 10 minutes), for a decision you need to go on while they may be away from the computer. The answer can include pictures (shown to you) and files (saved on this computer). Needs a DeepHash key made with \"Alerts and replies\" or \"All tools\".",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        question: {
          type: "string",
          description: "The question, short and complete (<=500 chars): it is the notification on the iPhone.",
        },
      },
      required: ["question"],
    },
    async execute(client, args, context = {}) {
      const question = String(args.question || "").trim();
      // A client may cut a long call (some stop at 60 s) and the agent ask again: the same question, within its 10 minutes,
      // waits on the first one, so the iPhone is not notified twice. `memo` is the MCP connection's memory.
      const memo = context.memo;
      const last = memo?.lastAsk;
      const resume = last && last.question === question && Date.now() - last.at < ASK_WAIT_SECONDS * 1000 ? last : null;
      const answer = await client.askUser({
        question,
        source: context.source,
        signal: context.signal,
        resume: resume?.alertId,
        keepOnCancel: Boolean(memo),
        onAsked: (alertId) => {
          if (memo) memo.lastAsk = { question, alertId, at: resume ? resume.at : Date.now() };
        },
      });
      if (memo) delete memo.lastAsk; // answered, out of time, or deleted: the next question is a new one
      return { answered: answer.answered, [CONTENT]: [{ type: "text", text: answer.text }, ...answer.images] };
    },
  },
];

/** A tool's own MCP content (words and pictures), in place of its result as JSON text. */
const CONTENT = Symbol("content");

/** What a tool's result is as MCP tool-result content: its own content (package 377's ask), else the result as JSON. */
export function toolContent(result) {
  if (result && Array.isArray(result[CONTENT])) return result[CONTENT];
  return [{ type: "text", text: JSON.stringify(result, null, 2) }];
}

export const TOOL_BY_NAME = new Map(DEEPHASH_TOOLS.map((t) => [t.name, t]));

/**
 * The chat an MCP client's alerts land in, from the name it gave in `initialize` (clientInfo.name): Claude Code says
 * "claude-code", Codex "codex-mcp-client", VS Code "Visual Studio Code". Any other client: none (Commands).
 */
export function sourceForMcpClient(name) {
  const n = String(name || "").toLowerCase();
  if (n.includes("claude")) return "claude_code";
  if (n.includes("codex")) return "codex";
  if (n.includes("antigravity")) return "antigravity";
  if (n.includes("openclaw")) return "openclaw";
  if (n.includes("visual studio code") || n.includes("vscode") || n === "code") return "vscode";
  return undefined;
}
