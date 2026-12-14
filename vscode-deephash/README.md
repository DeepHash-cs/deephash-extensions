# DeepHash for VS Code — iPhone Alerts & Answers for AI Agents

Copilot (and any other agent in VS Code) reaches you on your iPhone through the **DeepHash** app:

- **Questions:** Copilot asks you on your iPhone and waits up to 10 minutes. Answer with words, a photo or a file, and it goes on.
- **Alerts:** tell Copilot to alert your iPhone when a long job is done. None come in your quiet hours.
- **Voicemail** (its text with DeepHash Pro), **business lookup**, **memory** and **`SKILL.md` sync**, through VS Code's own MCP support.

## Setup (30 seconds)
1. Install **DeepHash** on iPhone and open **You → AI → Agent keys → New key**.
2. In VS Code, run **DeepHash: Connect Key** (or click `DeepHash` in the status bar) and paste your `dhk_...` key.
3. Your key is stored in VS Code `SecretStorage` (never plaintext settings), and DeepHash's tools are there for Copilot in agent mode. For questions and alerts alone, make the key with **Alerts and replies**; a key with **All tools** works with everything.

## Commands
- `DeepHash: Connect Key` — save a scoped `dhk_` key in VS Code `SecretStorage`
- `DeepHash: Send iPhone Alert` — push a quick quiet-hours-aware alert to your iPhone
- `DeepHash: Disconnect Key` — remove the stored key

## Security
A `dhk_` key can't read your chats, call, message anyone or spend money. Remove it in the DeepHash app and it stops at once.

## Packaging & Publishing
```bash
npm test
npx @vscode/vsce package
npx @vscode/vsce publish
```
