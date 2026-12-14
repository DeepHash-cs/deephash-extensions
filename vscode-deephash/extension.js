"use strict";

const SECRET_KEY = "deephash.apiKey";
const DEFAULT_API_BASE = "https://api.aiforce.net/api/v1";
const USER_AGENT = "DeepHash-VSCode/0.1.0";
const TOKEN_RE = /^dhk_(\d{5,20})_([0-9a-f]{48})$/;

function isValidKey(raw) {
  return typeof raw === "string" && TOKEN_RE.test(raw.trim());
}

/**
 * Factory so unit tests can inject a mock `vscode` API and `fetch` without Electron.
 */
function createExtension(vscode, fetchImpl = globalThis.fetch) {
  async function getApiBase() {
    const cfg = vscode.workspace.getConfiguration("deephash");
    const raw = cfg.get("apiBase", DEFAULT_API_BASE);
    return String(raw || DEFAULT_API_BASE).trim().replace(/\/+$/, "");
  }

  async function promptAndStoreKey(context, onChanged) {
    const entered = await vscode.window.showInputBox({
      title: "DeepHash Key",
      prompt: "Paste your scoped dhk_ key from DeepHash iOS -> You -> AI -> Agent keys",
      password: true,
      ignoreFocusOut: true,
      validateInput: (val) => (isValidKey(val) ? null : "Expected dhk_<id>_<48hex>"),
    });
    if (!entered) {
      return null;
    }
    const clean = entered.trim();
    if (!isValidKey(clean)) {
      vscode.window.showErrorMessage("Invalid DeepHash key format (expected dhk_<id>_<48hex>).");
      return null;
    }
    await context.secrets.store(SECRET_KEY, clean);
    onChanged();
    vscode.window.showInformationMessage("DeepHash connected.");
    return clean;
  }

  async function sendPhoneAlert(apiKey, apiBase, title, body) {
    const res = await fetchImpl(`${apiBase}/ai/agent/alerts`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      // source: the alert lands in VS Code's chat in the DeepHash app (package 371).
      body: JSON.stringify({ title, body, source: "vscode" }),
    });
    const text = await res.text();
    let payload = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { raw: text };
    }
    if (!res.ok) {
      throw new Error(payload.error || payload.message || `HTTP ${res.status}`);
    }
    return payload;
  }

  function activate(context) {
    const emitter = new vscode.EventEmitter();
    context.subscriptions.push(emitter);

    const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
    context.subscriptions.push(statusBar);

    const refreshStatus = async () => {
      const key = await context.secrets.get(SECRET_KEY);
      if (isValidKey(key)) {
        statusBar.text = "$(bell) DeepHash";
        statusBar.tooltip = "DeepHash connected — click to send iPhone alert";
        statusBar.command = "deephash.sendAlert";
      } else {
        statusBar.text = "$(plug) DeepHash";
        statusBar.tooltip = "Connect DeepHash key (dhk_...)";
        statusBar.command = "deephash.connectKey";
      }
      statusBar.show();
    };

    const notifyChanged = () => {
      emitter.fire();
      void refreshStatus();
    };

    // Register native VS Code MCP Server Definition Provider (`@mcp` & Agent Mode)
    if (vscode.lm && typeof vscode.lm.registerMcpServerDefinitionProvider === "function") {
      const mcpProvider = vscode.lm.registerMcpServerDefinitionProvider("deephash.mcp", {
        onDidChangeMcpServerDefinitions: emitter.event,
        async provideMcpServerDefinitions() {
          const apiBase = await getApiBase();
          const apiKey = (await context.secrets.get(SECRET_KEY)) || "";
          const env = { DEEPHASH_API_BASE: apiBase };
          if (isValidKey(apiKey)) {
            env.DEEPHASH_API_KEY = apiKey;
          }
          // The command is named: the package has two, and npx can't pick one by the package's name alone.
          const server = new vscode.McpStdioServerDefinition(
            "DeepHash",
            "npx",
            ["-y", "--package=@deephash/openclaw", "deephash-mcp"],
            env,
            "0.1.0"
          );
          // It runs in the open folder, so a question Copilot asks is titled with it on the iPhone ("VS Code · App"),
          // and words sent from the phone between questions go with the next question in this folder (package 377).
          const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
          if (folder) server.cwd = folder;
          return [server];
        },
        async resolveMcpServerDefinition(definition) {
          let apiKey = await context.secrets.get(SECRET_KEY);
          if (!isValidKey(apiKey)) {
            apiKey = await promptAndStoreKey(context, notifyChanged);
            if (!apiKey) {
              return undefined;
            }
          }
          const apiBase = await getApiBase();
          definition.env = {
            ...(definition.env || {}),
            DEEPHASH_API_KEY: apiKey,
            DEEPHASH_API_BASE: apiBase,
          };
          return definition;
        },
      });
      context.subscriptions.push(mcpProvider);
    }

    context.subscriptions.push(
      vscode.commands.registerCommand("deephash.connectKey", async () => {
        await promptAndStoreKey(context, notifyChanged);
      }),
      vscode.commands.registerCommand("deephash.disconnectKey", async () => {
        await context.secrets.delete(SECRET_KEY);
        notifyChanged();
        vscode.window.showInformationMessage("DeepHash disconnected.");
      }),
      vscode.commands.registerCommand("deephash.sendAlert", async () => {
        let apiKey = await context.secrets.get(SECRET_KEY);
        if (!isValidKey(apiKey)) {
          apiKey = await promptAndStoreKey(context, notifyChanged);
          if (!apiKey) return;
        }
        const message = await vscode.window.showInputBox({
          title: "Send iPhone Alert",
          prompt: "Message to push to your iPhone (respects quiet hours)",
          placeHolder: "Build finished",
        });
        if (!message || !message.trim()) return;
        try {
          const apiBase = await getApiBase();
          const res = await sendPhoneAlert(apiKey, apiBase, "VS Code", message.trim().slice(0, 500));
          if (res.outcome === "quiet_hours") {
            vscode.window.showInformationMessage("Suppressed by iPhone quiet hours.");
          } else {
            vscode.window.showInformationMessage("Sent to iPhone.");
          }
        } catch (err) {
          vscode.window.showErrorMessage(`DeepHash alert failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      })
    );

    void refreshStatus();
  }

  function deactivate() {}

  return { activate, deactivate, isValidKey, sendPhoneAlert };
}

let exported = { createExtension, isValidKey };
try {
  // Loaded inside VS Code extension host
  const vscode = require("vscode");
  const ext = createExtension(vscode);
  exported = { ...exported, activate: ext.activate, deactivate: ext.deactivate };
} catch {
  // Loaded outside VS Code (e.g. unit tests)
}

module.exports = exported;
