# `@deephash/openclaw` — iPhone Alerts & Answers for OpenClaw and MCP

Your AI agent (OpenClaw, or Claude Code, Claude Desktop, Cursor, Codex or Copilot through MCP) **alerts your iPhone, asks you questions there and waits for your answer**. It can also check your voicemail, look up businesses and keep notes in your DeepHash memory.

- **Needs the DeepHash iPhone app** and a key you make in it. No third-party npm dependencies.
- **What a key can't do:** call, message anyone, spend money or read your chats. Remove it in the app and it stops at once.
- **Quiet hours** you set in DeepHash are respected.

---

## Connect OpenClaw

1. [Watch the 30-second demo and get the plugin](https://deephash.co/openclaw/). Use the download and checksum on that page, then install the downloaded archive on the computer running OpenClaw.
2. In the DeepHash iPhone app, open **You → AI → Agent keys → New key**. Choose **Alerts and replies** for questions or **All tools** for voicemail, the business directory, skills and memory. Tap **Copy key**.
3. Follow the private key prompt in the setup instructions. Keep your key out of chats. Restart the gateway if prompted.
4. Ask OpenClaw, “Use deephash_ask_user to ask me on my iPhone whether the new sign should be teal or coral. Wait for my answer.”

Open the alert in DeepHash and reply. The plugin waits up to ten minutes. Your agent needs to be running. With notifications off, check the OpenClaw conversation in Chats.

## Quick Start (MCP — Claude Code, Claude Desktop, Cursor, Antigravity, Codex)

The exact same package runs as a standalone MCP stdio server:

Install the downloaded archive in a dedicated local directory with Node 20 or later.

```sh
npm install --ignore-scripts ./deephash-openclaw-0.1.0.tgz
```

Use the absolute path to `node_modules/.bin/deephash-mcp` as the stdio server command. Supply `DEEPHASH_API_KEY` via your client's private environment settings. You can also use `node_modules/.bin/deephash-notify "Build finished"` with the key in your environment. [Coding agent alert instructions](https://deephash.co/agent-alerts/).

## Tools Included

| Tool | Key | What it does |
|---|---|---|
| `deephash_lookup_business` | All tools | Find businesses by name or kind, in a city, state or country |
| `deephash_list_voicemails` | All tools | Your voicemails: who called and when. The text too, with DeepHash Pro |
| `deephash_memory_read` / `deephash_memory_save` | All tools | Read and save notes in your DeepHash agent memory |
| `deephash_list_skills` / `deephash_import_skill` | All tools | Sync portable `SKILL.md` bundles |
| `deephash_push_alert` | Any key | Alert your iPhone (not in quiet hours) |
| `deephash_ask_user` | Alerts and replies, or All tools | Ask you on your iPhone and wait for your answer (up to 10 min); pictures you send come back to the agent |

---

## Security Model

- Scoped keys (`dhk_<vid>_<48hex>`) are stored as **SHA-256 hashes** on your shard and can be revoked in 1 tap from your iPhone.
- **Hard server-side sandbox:** `dhk_` keys are rejected with `403` on chats (`/chat/*`), billing/payments, DID ordering, and key management (`/tokens`).
- **Zero runtime dependencies** — pure Node 20+ ESM (`fetch` + `node:readline`).

---

## Bundled Starter Skills (`skills/`)

OpenClaw discovers these skills when the plugin is enabled. Ask for one by name. Scheduling is optional. To save a skill in DeepHash, pass the whole file to `deephash_import_skill`. The `allowed_tools` list declares native DeepHash permissions. The instructions name the OpenClaw tools. An `openclaw-` prefix keeps imported skills separate from built-ins.
- `skills/missed-call-triage/SKILL.md`
- `skills/call-prep-brief/SKILL.md`
- `skills/appointment-followup/SKILL.md`
- `skills/lead-followup/SKILL.md`
- `skills/listing-watch/SKILL.md`

---

## Development

```bash
npm test
# Publish to ClawHub
clawhub package publish . --family code-plugin --dry-run
# Publish to npm (for MCP `npx -y --package=@deephash/openclaw deephash-mcp`)
npm publish --access public --dry-run
```
