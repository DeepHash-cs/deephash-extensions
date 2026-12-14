# DeepHash extensions

Ask OpenClaw to call your mobile, or answer questions in the DeepHash iPhone app.

[30-second demo and setup](https://deephash.co/openclaw/) · [Download the OpenClaw plugin](https://deephash.co/openclaw/deephash-openclaw-0.2.0.tgz)

- [OpenClaw plugin and MCP server](openclaw-deephash/) with five starter skills, an iPhone alert command, and a stdio server.
- [VS Code extension](vscode-deephash/) for Copilot. It starts the MCP server from npm and requires the published `@deephash/openclaw` package.

For iPhone tools, create a key in **DeepHash → You → AI → Agent keys**. Choose **Alerts and replies** for questions. Use **All tools** for business search, voicemail, skills, and memory. Voicemail text requires DeepHash Pro. Keep your key out of chats, screenshots, and issues.

## Prepaid calling preview

[Set up calls in your browser](https://deephash.co/openclaw/#calling) with the 0.2.0 direct download. Create a separate 30-day calling key and use the hidden prompt on your computer. Your regular iPhone key cannot request calls.

Type “Call me when the build finishes” in your usual OpenClaw chat. Press 1 to hear the alert. To reach someone else, type “Connect me to” followed by the full number starting with +1. Approve the number using the review link, then answer your phone and press 1. [See rates and limits](openclaw-deephash/#optional-prepaid-calling-preview).

## Verify the download

The SHA-256 checksum for `deephash-openclaw-0.2.0.tgz` is `e103666b91ba89ece3cfe8ec0fe2bd3e739b53834b058a2af50fdb2e350a6007`. To verify the file on macOS, run this command from the download folder.

```sh
shasum -a 256 deephash-openclaw-0.2.0.tgz
```

## Test

Use Node.js 20 or later. No DeepHash account is needed for these tests.

```sh
node --test openclaw-deephash/test/*.test.mjs vscode-deephash/test/*.test.mjs
```

## Release files

The [OpenClaw 0.1.0 release](https://github.com/DeepHash-cs/deephash-extensions/releases/tag/openclaw-v0.1.0) pins the earlier iPhone-only download and npm package. The [ClawHub 0.1.0 build](https://github.com/DeepHash-cs/deephash-extensions/tree/f63af43bd9c4071a0e45b51dbaf0bdf4950845de) adds the tested OpenClaw version to `package.json`. The plugin code and skills are identical.

To check the ClawHub package from the root of a clean checkout, run the tests above, then run the following commands.

```sh
archive=$(cd openclaw-deephash && npm pack --ignore-scripts --silent --pack-destination ..)
clawhub package publish "./$archive" --family code-plugin --dry-run \
  --source-repo DeepHash-cs/deephash-extensions --source-path openclaw-deephash \
  --source-commit "$(git rev-parse HEAD)"
```

Both extensions use the MIT license.
