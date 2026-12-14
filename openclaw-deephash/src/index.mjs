/**
 * OpenClaw plugin entrypoint (`@deephash/openclaw`).
 *
 * Registers DeepHash's iPhone alert and question, voicemail, directory, memory and
 * SKILL.md sync tools with any OpenClaw Gateway (`openclaw plugins install clawhub:@deephash/openclaw`).
 */

import { DeepHashClient, DEFAULT_API_BASE } from "./client.mjs";
import { DEEPHASH_TOOLS, toolContent } from "./tools.mjs";

export { DeepHashClient, DEFAULT_API_BASE, DEEPHASH_TOOLS };

/**
 * Resolve plugin configuration from OpenClaw's plugin API or environment variables.
 * @param {any} api
 */
function resolveConfig(api) {
  const cfg = api?.pluginConfig ?? api?.config?.plugins?.entries?.deephash?.config ?? {};
  return {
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

  for (const tool of DEEPHASH_TOOLS) {
    if (typeof api?.registerTool === "function") {
      api.registerTool({
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
        async execute(_toolCallId, params) {
          const result = await tool.execute(getClient(), params ?? {}, { source: "openclaw" });
          return { content: toolContent(result) };
        },
      });
    }
  }
}

export default {
  id: "deephash",
  name: "DeepHash iPhone Alerts & Answers",
  register,
};
