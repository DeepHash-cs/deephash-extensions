import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DEEPHASH_TOOLS } from "../src/tools.mjs";

const root = new URL("../", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("openclaw.plugin.json", root)));
const names = new Set(DEEPHASH_TOOLS.map(t => t.name));
const expected = {
  "appointment-followup": ["read_memory", "save_memory"],
  "call-prep-brief": ["search_directory", "read_memory"],
  "lead-followup": ["list_voicemails", "read_memory", "draft_reply"],
  "listing-watch": ["search_directory", "read_memory", "save_memory"],
  "missed-call-triage": ["list_voicemails", "summarize_voicemail", "read_memory", "save_memory"],
};

test("OpenClaw loads all five starter skills without collisions with DeepHash built-ins", () => {
  assert.deepEqual(manifest.skills, ["./skills"]);
  const dir = new URL(manifest.skills[0] + "/", root);
  const folders = readdirSync(fileURLToPath(dir), { withFileTypes: true }).filter(f => f.isDirectory()).map(f => f.name).sort();
  assert.deepEqual(folders, Object.keys(expected).sort());
  for (const slug of folders) {
    const file = readFileSync(new URL(slug + "/SKILL.md", dir), "utf8");
    const [header, body] = file.split("\n---\n");
    assert.equal(header.match(/^slug: (.+)$/m)?.[1], "openclaw-" + slug);
    assert.deepEqual(header.match(/^allowed_tools: \[(.+)\]$/m)?.[1].split(", "), expected[slug]);
    assert.doesNotMatch(header, /^tools:/m);
    assert.match(body, /deephash_/);
    for (const [id] of body.matchAll(/deephash_[a-z_]+/g)) assert.ok(names.has(id), id);
  }
});
