import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEEPHASH_TOOLS } from "../src/tools.mjs";

import { CALL_TOOLS } from "../src/calls.mjs";
const here = fileURLToPath(new URL("..", import.meta.url));
const vscode = path.join(here, "..", "vscode-deephash");
const read = (dir, file) => fs.readFileSync(path.join(dir, file), "utf8");
const json = (dir, file) => JSON.parse(read(dir, file));

/** Every file people or an agent read before and while they use the package: the listings, the skills and the code. */
function shipped() {
  const files = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const at = path.join(rel, e.name);
      if (e.isDirectory()) { if (!["node_modules", "test"].includes(e.name)) walk(dir, at); }
      else if (/\.(md|json|mjs|js|ts)$/.test(e.name)) files.push([`${path.basename(dir)}/${at}`, read(dir, at)]);
    }
  };
  walk(here, "");
  walk(vscode, "");
  return files;
}

// 12-12, a real iPhone: an agent's call request sent no notification and Approve made no call; a message or callback went nowhere
// either. The owner: remove them. They come back only together with a server and an app that do what they say (package 379).
test("no legacy actions, direct dial or approval tools are offered", () => {
  const gone = /request_call|request_callback|send_message|place_outbound_call|agent\/approvals|deephash_approve|deephash_dial|takeover|twilio|real phone number|caller-id|[\d.]+M\+/i;
  for (const [file, text] of shipped()) {
    const line = text.split("\n").find((l) => gone.test(l));
    assert.equal(line, undefined, `${file}: ${line}`);
  }
});

test("the skills and the READMEs name only tools the package has", () => {
  const tools = new Set([...DEEPHASH_TOOLS, ...CALL_TOOLS].map((t) => t.name));
  for (const [file, text] of shipped().filter(([f]) => f.endsWith(".md"))) {
    for (const [name] of text.matchAll(/deephash_[a-z_]+/g)) assert.ok(tools.has(name), `${file} names ${name}`);
  }
});

test("the registry takes the listing: title and description within 100 characters, one version and name everywhere", () => {
  const server = json(here, "server.json"), npm = json(here, "package.json"), plugin = json(here, "openclaw.plugin.json");
  assert.ok(server.title.length <= 100 && server.description.length <= 100, `${server.title.length}, ${server.description.length}`);
  assert.equal(server.name, npm.mcpName);
  assert.deepEqual([server.version, server.packages[0].version, plugin.version], [npm.version, npm.version, npm.version]);
  assert.equal(server.packages[0].identifier, npm.name);
});

test("ClawHub can identify the supported plugin API and the OpenClaw build", () => {
  const { openclaw } = json(here, "package.json");
  assert.equal(json(here, "openclaw.plugin.json").icon, undefined, "ClawHub flags unsupported manifest icons");
  assert.match(openclaw.compat?.pluginApi, /\S/);
  assert.match(openclaw.build?.openclawVersion, /^\d{4}\.\d{1,2}\.\d{1,2}(?:[-.][\w.-]+)?$/);
});

// 12-12, the first run in a real OpenClaw (2026.12.10): it refused every tool ("plugin must declare contracts.tools before registering
// agent tools"), and a key required by the schema left the plugin switched off after our own setup command (package 380).
test("OpenClaw loads every tool, and the plugin is on after the app's setup command", () => {
  const plugin = json(here, "openclaw.plugin.json");
  assert.deepEqual(plugin.contracts?.tools, [...DEEPHASH_TOOLS, ...CALL_TOOLS].map((t) => t.name));
  assert.equal(plugin.configSchema.required, undefined, "OpenClaw installs a plugin that misses a required setting switched off");
  // OpenClaw hides plugin tools behind a search unless the manifest keeps them loaded: asked for one, a small model said it had none.
  for (const t of ["deephash_ask_user", "deephash_push_alert", "deephash_list_voicemails"]) assert.equal(plugin.toolMetadata?.[t]?.loading, "always", t);
  assert.equal(plugin.uiHints?.callingKey?.sensitive, true);
  assert.equal(plugin.uiHints?.apiKey?.sensitive, true, "the key is never shown in OpenClaw's settings");
});

// The server writes out a voicemail only for Pro: on a free account the words are on the iPhone alone (staging, 12-12).
test("a listing that offers a voicemail's text says it comes with Pro", () => {
  for (const [file, text] of shipped().filter(([f]) => /\.(md|json)$/.test(f))) {
    const line = text.split("\n").find((l) => /voicemail.*(transcript|text|words)/i.test(l) && !/\bPro\b/.test(l));
    assert.equal(line, undefined, `${file}: ${line}`);
  }
});
