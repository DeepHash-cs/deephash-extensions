# DeepHash extensions

Ask OpenClaw to ring your mobile. Chat, file sharing and call review on iPhone require access to the upcoming DeepHash preview. [See the chat setup guide](https://deephash.co/openclaw/#chat).

[30-second demo and setup](https://deephash.co/openclaw/) · [Download the OpenClaw plugin](https://deephash.co/openclaw/deephash-openclaw-0.3.0.tgz)

- [OpenClaw plugin and MCP server](openclaw-deephash/) with five starter skills, an iPhone alert command, and a stdio server.
- [VS Code extension](vscode-deephash/) for Copilot. It starts the MCP server from npm and requires the published `@deephash/openclaw` package.

For iPhone tools, create a key in **DeepHash → You → AI → Agent keys**. Choose **Alerts and replies** for questions. Use **All tools** for business search, voicemail, skills, and memory. Voicemail text requires DeepHash Pro. Keep your key out of chats, screenshots, and issues.

## Prepaid calling preview

[Set up calls in your browser](https://deephash.co/openclaw/#calling). Create a separate 30-day calling key and use the hidden prompt on your computer. Chat keys cannot request calls. A calling key allows paid alerts to your phone without another approval.

Type “Call me when the build finishes” in your usual OpenClaw chat. Press 1 to hear the alert. To reach someone else, type “Dial +1 415 555 0142 for me” using their full number, including +1. Approve the number using the review link, then answer your phone and press 1. [See rates and limits](openclaw-deephash/#optional-prepaid-calling-preview).

Speed dial and scheduled calls require plugin 0.3.0 and a server with these previews enabled. Once available, save a name under **Speed dial** on the calling page. Try “Call Maya tomorrow at 3 PM” or “Call Maya every Sunday at 6 PM.” Review the number, dates, time zone and total before approving. Cancel future calls on the same page. Repeats end with the calling key.

## Verify the download

The SHA-256 checksum for `deephash-openclaw-0.3.0.tgz` is `8b5d261f146179a8a6d994e645742d0735b664097a5a855737bd218ee9b3df6c`. To verify the file on macOS, run this command from the download folder.

```sh
shasum -a 256 deephash-openclaw-0.3.0.tgz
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
