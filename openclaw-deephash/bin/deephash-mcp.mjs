#!/usr/bin/env node
/**
 * Standalone MCP stdio server (`npx -y --package=@deephash/openclaw deephash-mcp`).
 * Lets Claude Desktop, Cursor, Windsurf, Codex, and MCP-native OpenClaw setups
 * invoke all DeepHash phone, directory, memory, skill, and iPhone alert tools.
 *
 * Env:
 *   DEEPHASH_API_KEY   Scoped key (`dhk_<vid>_<48hex>`) from DeepHash iOS.
 *   DEEPHASH_CALL_KEY  Optional separate calling key from the DeepHash calling page.
 *   DEEPHASH_API_BASE  Optional override (default https://api.aiforce.net/api/v1).
 */

import readline from "node:readline";
import { DeepHashClient } from "../src/client.mjs";
import { DEEPHASH_TOOLS, sourceForMcpClient, toolContent } from "../src/tools.mjs";
import { CALL_TOOLS, callingClient } from "../src/calls.mjs";
import { isMainModule } from "../src/is-main.mjs";

const PROTOCOL_VERSION = "2024-11-05";

/**
 * What one stdio connection keeps: the MCP client's name from `initialize`, which picks its alerts' chat in the app, and
 * the tool calls running, so the client can cancel one (a question waiting for the answer from the phone, package 377).
 */
const SESSION = { clientName: "", running: new Map() };

/** While a tool call runs, how often the client hears it is still going (when it asked to, with a progress token). */
export const PROGRESS_EVERY_MS = 20_000;

/**
 * Handle a single MCP JSON-RPC 2.0 request object.
 * Exported for unit testing without spawning a subprocess. `notify` sends a notification to the client (progress).
 */
export async function handleMcpRequest(msg, clientFactory = () => new DeepHashClient(), session = SESSION, notify = () => {}) {
  if (!msg || typeof msg !== "object") {
    return null;
  }
  const { id, method, params } = msg;
  const callingKey = process.env.DEEPHASH_CALL_KEY;
  const enabled = callingKey ? (process.env.DEEPHASH_API_KEY ? [...DEEPHASH_TOOLS,...CALL_TOOLS] : CALL_TOOLS) : DEEPHASH_TOOLS;
  session.running ??= new Map();

  // JSON-RPC notifications have no id and expect no response. The client cancelling a call stops it (a question stops waiting).
  if (id === undefined || id === null) {
    if (method === "notifications/cancelled") {
      session.running.get(params?.requestId)?.abort(new Error("cancelled"));
    }
    return null;
  }

  try {
    if (method === "initialize") {
      session.clientName = String(params?.clientInfo?.name || "");
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: "@deephash/openclaw", version: "0.2.0" },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: enabled.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        },
      };
    }

    if (method === "tools/call") {
      const name = String(params?.name || "");
      const tool = enabled.find(t => t.name === name);
      if (!tool) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: `Unknown tool: ${name}` }],
          },
        };
      }
      const client = CALL_TOOLS.includes(tool) ? callingClient(callingKey) : clientFactory();
      const stop = new AbortController();
      session.running.set(id, stop);
      const token = params?._meta?.progressToken;
      const started = Date.now();
      let ticks = 0;
      const progress = token === undefined ? null : setInterval(() => {
        ticks += 1;
        notify({ jsonrpc: "2.0", method: "notifications/progress",
          params: { progressToken: token, progress: ticks, message: `Still waiting (${Math.round((Date.now() - started) / 1000)} s)` } });
      }, session.progressEveryMs ?? PROGRESS_EVERY_MS);
      try {
        const output = await tool.execute(client, params?.arguments ?? {}, {
          source: sourceForMcpClient(session.clientName),
          signal: stop.signal,
          memo: session,
        });
        return { jsonrpc: "2.0", id, result: { content: toolContent(output) } };
      } catch (err) {
        // A cancelled call gets no answer (MCP: the client has stopped waiting for one).
        if (stop.signal.aborted) return null;
        throw err;
      } finally {
        if (progress) clearInterval(progress);
        session.running.delete(id);
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        isError: true,
        content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
      },
    };
  }
}

// Run stdio loop only when invoked directly as CLI (also through npx's node_modules/.bin symlink).
if (isMainModule(import.meta.url)) {
  let sharedClient = null;
  const getClient = () => (sharedClient ??= new DeepHashClient());
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n"
      );
      return;
    }
    const resp = await handleMcpRequest(parsed, getClient, SESSION, (note) => process.stdout.write(JSON.stringify(note) + "\n"));
    if (resp) {
      process.stdout.write(JSON.stringify(resp) + "\n");
    }
  });
}
