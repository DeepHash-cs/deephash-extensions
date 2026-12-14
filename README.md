# DeepHash extensions

Receive questions and alerts on your iPhone. Answer in DeepHash so your agent can continue its work.

[30-second demo and setup](https://deephash.co/openclaw/) · [Download the OpenClaw plugin](https://deephash.co/openclaw/deephash-openclaw-0.1.0.tgz)

- [OpenClaw plugin and MCP server](openclaw-deephash/) with five starter skills, an iPhone alert command, and a stdio server.
- [VS Code extension](vscode-deephash/) for Copilot. It starts the MCP server from npm and requires the published `@deephash/openclaw` package.

Create a key in **DeepHash → You → AI → Agent keys**. Choose **Alerts and replies** for questions. Use **All tools** for business search, voicemail, skills, and memory. Voicemail text requires DeepHash Pro. Keep your key out of chats, screenshots, and issues.

## Phone calls

OpenClaw can flag a voicemail that asks for a callback and send you an alert. To return the call, open DeepHash and call the person yourself. Even an **All tools** key cannot dial, answer, transfer, or join a call. Replying to a question sends your answer to the agent.

## Verify the download

The SHA-256 checksum for `deephash-openclaw-0.1.0.tgz` is `77ad7492948fde62556f221b14e3ad5e0e025f11a217494fd5d805b09934fc4f`. To verify the file on macOS, run this command from the download folder.

```sh
shasum -a 256 deephash-openclaw-0.1.0.tgz
```

## Test

Use Node.js 20 or later. No DeepHash account is needed for these tests.

```sh
node --test openclaw-deephash/test/*.test.mjs vscode-deephash/test/*.test.mjs
```

## Release files

The [OpenClaw 0.1.0 release](https://github.com/DeepHash-cs/deephash-extensions/releases/tag/openclaw-v0.1.0) pins the source for the direct download and npm package. The [ClawHub 0.1.0 build](https://github.com/DeepHash-cs/deephash-extensions/tree/f63af43bd9c4071a0e45b51dbaf0bdf4950845de) adds the tested OpenClaw version to `package.json`. The plugin code and skills are identical.

To check the ClawHub package from the root of a clean checkout, run the tests above, then run the following commands.

```sh
archive=$(cd openclaw-deephash && npm pack --ignore-scripts --silent --pack-destination ..)
clawhub package publish "./$archive" --family code-plugin --dry-run \
  --source-repo DeepHash-cs/deephash-extensions --source-path openclaw-deephash \
  --source-commit "$(git rev-parse HEAD)"
```

Both extensions use the MIT license.
