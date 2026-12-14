#!/usr/bin/env node
/**
 * deephash-notify — Send a quiet-hours-aware push notification to your iPhone via DeepHash.
 *
 *   Direct:       DEEPHASH_API_KEY=dhk_... deephash-notify "Build done" "All 32 tests passed"
 *   Claude Code:  deephash-notify --claude-hook      (Stop / Notification hook JSON on stdin)
 *   Codex:        deephash-notify --codex            (Codex `notify` passes its JSON as the last argument)
 *   Antigravity:  deephash-notify --antigravity      (Stop hook JSON on stdin; answers {} on stdout, as its hooks must)
 *
 * --source <name> sets the name at the start of the title; --dry-run prints the alert instead of sending it.
 */

import path from "node:path";
import { DeepHashClient } from "../src/client.mjs";
import { isMainModule } from "../src/is-main.mjs";

const TITLE_MAX = 120;
const BODY_MAX = 500;

const oneLine = (text, max) => String(text).replace(/\s+/g, " ").trim().slice(0, max);
const firstText = (...values) => values.find((v) => typeof v === "string" && v.trim()) || "";
const folderOf = (obj) => {
  const dir = firstText(obj.cwd, Array.isArray(obj.workspacePaths) ? obj.workspacePaths[0] : "", obj.workspace, obj.workspace_path, obj.project_dir);
  return dir ? path.basename(dir.trim()) : "";
};
const titled = (base, folder) => oneLine(folder ? `${base} · ${folder}` : base, TITLE_MAX);

/** Claude Code Stop / Notification hook JSON → { title, body }. */
export function formatClaudeHookPayload(payload, source = "Claude Code") {
  const obj = payload && typeof payload === "object" ? payload : {};
  const event = String(obj.hook_event_name || obj.event || "Stop").trim();
  const needsYou = event === "Notification";
  const body = firstText(obj.message, obj.last_assistant_message) || (needsYou ? "Waiting for your input." : "Task finished.");
  return { title: titled(needsYou ? `${source} needs input` : source, folderOf(obj)), body: oneLine(body, BODY_MAX) };
}

/** Codex `notify` JSON (type agent-turn-complete, last-assistant-message, cwd) → { title, body }. */
export function formatCodexPayload(payload, source = "Codex") {
  const obj = payload && typeof payload === "object" ? payload : {};
  const done = !obj.type || obj.type === "agent-turn-complete";
  const body = firstText(obj["last-assistant-message"], obj.last_assistant_message, obj.message) || (done ? "Turn finished." : "Waiting for you.");
  return { title: titled(done ? source : `${source} needs you`, folderOf(obj)), body: oneLine(body, BODY_MAX) };
}

// The reasons a Stop hook gets (`terminationReason`) when the agent did not simply finish its turn.
const ANTIGRAVITY_LIMITS = new Set(["MAX_INVOCATIONS", "MAX_FORCED_INVOCATIONS", "MAX_TOKEN_BUDGET_EXCEEDED"]);

/**
 * Antigravity Stop hook JSON → { title, body }. Its hooks get camelCase fields (agy 1.5's hooks.json guide): cwd,
 * workspacePaths, lastUserInput, terminationReason (NO_TOOL_CALL = finished, ERROR, MAX_INVOCATIONS, ...) and error.
 * There is no answer text in it, so a finished turn names what was asked.
 */
export function formatAntigravityPayload(payload, source = "Antigravity") {
  const obj = payload && typeof payload === "object" ? payload : {};
  const reason = String(obj.terminationReason || "").trim();
  let body;
  if (reason === "ERROR") {
    body = firstText(obj.error) ? `Stopped with an error: ${obj.error}` : "Stopped with an error.";
  } else if (ANTIGRAVITY_LIMITS.has(reason)) {
    body = "Stopped at its step limit.";
  } else {
    const asked = firstText(obj.lastUserInput);
    body = firstText(obj.message, obj.last_assistant_message, obj.summary, obj.result) || (asked ? `Finished: ${asked}` : "Finished. Your turn.");
  }
  return { title: titled(source, folderOf(obj)), body: oneLine(body, BODY_MAX) };
}

const parseJson = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
};

/** Which input the arguments ask for: "claude", "codex", "antigravity" or "direct". */
export function modeOf(argv) {
  if (argv.includes("--claude-hook")) return "claude";
  if (argv.includes("--codex")) return "codex";
  if (argv.includes("--antigravity")) return "antigravity";
  const rest = plainArgs(argv);
  if (rest.length === 1 && parseJson(rest[0])?.type === "agent-turn-complete") return "codex";
  return "direct";
}

function plainArgs(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--source") {
      i++;
      continue;
    }
    if (["--claude-hook", "--codex", "--antigravity", "--dry-run"].includes(a)) continue;
    out.push(a);
  }
  return out;
}

const sourceArg = (argv) => {
  const i = argv.indexOf("--source");
  return i >= 0 && typeof argv[i + 1] === "string" && argv[i + 1].trim() ? argv[i + 1].trim() : undefined;
};

/** True when this run reads a hook's JSON from stdin. */
export const readsStdin = (argv) => ["claude", "antigravity"].includes(modeOf(argv));

export async function runNotify({ argv = [], stdinText = "", clientFactory = () => new DeepHashClient() } = {}) {
  const mode = modeOf(argv);
  const source = sourceArg(argv);
  const args = plainArgs(argv);
  let alert;

  if (mode === "codex") {
    alert = formatCodexPayload(parseJson(args[args.length - 1] ?? "") ?? {}, source);
  } else if (mode === "claude" || mode === "antigravity") {
    const parsed = stdinText.trim() ? parseJson(stdinText) ?? { message: stdinText.trim() } : {};
    alert = mode === "claude" ? formatClaudeHookPayload(parsed, source) : formatAntigravityPayload(parsed, source);
  } else if (args.length >= 2) {
    alert = { title: oneLine(args[0], TITLE_MAX), body: args.slice(1).join(" ").trim().slice(0, BODY_MAX) };
  } else if (args.length === 1) {
    alert = { title: source ?? "DeepHash", body: String(args[0]).trim().slice(0, BODY_MAX) };
  } else {
    alert = { title: "", body: "" };
  }

  // The tool the hook is, so the alert lands in its chat in the app (package 371). A plain run (a script, a long command)
  // names none: Commands.
  const tool = { claude: "claude_code", codex: "codex", antigravity: "antigravity" }[mode];
  if (tool) alert.source = tool;

  if (!alert.title || !alert.body) {
    throw new Error("Usage: deephash-notify <title> <body> | --claude-hook | --codex <json> | --antigravity  [--source <name>] [--dry-run]");
  }
  if (argv.includes("--dry-run")) {
    return { dry_run: true, ...alert };
  }
  return clientFactory().sendPushAlert(alert);
}

/** The hook's JSON on stdin; gives up after `ms` so an input that never closes can't hang the run. */
export function readStdin(stream = process.stdin, ms = 3000) {
  return new Promise((resolve) => {
    if (stream.isTTY) return resolve("");
    const chunks = [];
    const finish = () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString("utf8"));
    };
    // An input still open after `ms` is let go, or its handle would keep the process alive.
    const timer = setTimeout(() => {
      stream.destroy();
      finish();
    }, ms);
    stream.on("data", (c) => chunks.push(c));
    stream.on("end", finish);
    stream.on("error", finish);
  });
}

if (isMainModule(import.meta.url)) {
  (async () => {
    const argv = process.argv.slice(2);
    const dryRun = argv.includes("--dry-run");
    try {
      const stdinText = readsStdin(argv) ? await readStdin() : "";
      const res = await runNotify({ argv, stdinText });
      if (dryRun) {
        process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      }
    } catch (err) {
      process.stderr.write(`[deephash-notify] ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    } finally {
      // Antigravity parses every hook's stdout as a JSON object; an empty answer is logged there as a failed hook.
      if (modeOf(argv) === "antigravity" && !dryRun) process.stdout.write("{}\n");
    }
  })();
}
