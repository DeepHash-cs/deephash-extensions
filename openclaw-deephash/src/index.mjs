/**
 * OpenClaw plugin entrypoint (`@deephash/openclaw`).
 *
 * Registers DeepHash's iPhone alert and question, voicemail, directory, memory and
 * SKILL.md sync tools with any OpenClaw Gateway (`openclaw plugins install clawhub:@deephash/openclaw`).
 */

import { DeepHashClient, DEFAULT_API_BASE } from "./client.mjs";
import { DEEPHASH_TOOLS, toolContent } from "./tools.mjs";

import { createChannel } from "./channel.mjs";
import { CALL_TOOLS, callingClient } from "./calls.mjs";

export { DeepHashClient, DEFAULT_API_BASE, DEEPHASH_TOOLS };

/**
 * Resolve plugin configuration from OpenClaw's plugin API or environment variables.
 * @param {any} api
 */
function resolveConfig(api) {
  const cfg = api?.pluginConfig ?? api?.config?.plugins?.entries?.deephash?.config ?? {};
  return {
    callingKey: cfg.callingKey || process.env.DEEPHASH_CALL_KEY || "",
    apiKey: cfg.apiKey || process.env.DEEPHASH_API_KEY || "",
    apiBase: cfg.apiBase || process.env.DEEPHASH_API_BASE || DEFAULT_API_BASE,
  };
}

/**
 * OpenClaw plugin registration hook.
 * @param {any} api
 */
export function register(api) {
  let cachedClient = null;
  const getClient = () => {
    if (!cachedClient) {
      const cfg = resolveConfig(api);
      cachedClient = new DeepHashClient({
        apiKey: cfg.apiKey,
        apiBase: cfg.apiBase,
        fetchImpl: api?.fetch,
      });
    }
    return cachedClient;
  };

  const { apiKey, callingKey, apiBase } = resolveConfig(api);
  if (typeof api?.registerChannel === "function") {
    api.registerChannel({ plugin: createChannel({ cfg: api.config, apiKey, callingKey, apiBase, fetchImpl: api.fetch, runtime: api.runtime }) });
  }
  const hasChat = api?.config?.channels?.deephash?.token || process.env.DEEPHASH_CHANNEL_KEY;
  const enabled = [
    ...(apiKey || (!hasChat && !callingKey) ? DEEPHASH_TOOLS : []),
    ...(callingKey ? CALL_TOOLS : []),
  ];
  for (const tool of enabled) {
    if (typeof api?.registerTool === "function") {
      api.registerTool({
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
        async execute(_toolCallId, params, signal) {
          const client = CALL_TOOLS.includes(tool) ? callingClient(callingKey, apiBase, api?.fetch) : getClient();
          const result = await tool.execute(client, params ?? {}, { source: "openclaw", signal });
          return { content: toolContent(result) };
        },
      });
    }
  }
}

export default {
  id: "deephash",
  name: "DeepHash",
  register,
};
