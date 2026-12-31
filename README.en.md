# Five-site web translator

[简体中文](README.md) ｜ **English**

[![Version](https://img.shields.io/badge/version-1.8.5-blue.svg)](CHANGELOG.md)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-5865F2.svg)](manifest.json)
[![Tests](https://img.shields.io/badge/tests-287%20passed-brightgreen.svg)](https://github.com/MrC2333/discord-web-translator/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)

Read **Discord, Telegram Web, Fluxer, Twitch and YouTube** in your language. Short translations sit beside the original. Longer ones start on the next line. Click **译** to hide a translation or bring it back.

**[Download discord-translator-1.8.5.zip](https://github.com/MrC2333/discord-web-translator/releases/download/v1.8.5/discord-translator-1.8.5.zip)** · [Installation](#installation) · [Providers](#providers) · [Troubleshooting](#troubleshooting) · [Changelog](CHANGELOG.md)

![Layout example with a short inline reply and a longer translation on the next line](docs/translation-layout.svg)

> **New in v1.8.5**　Pressing Enter twice during translation no longer sends the original text. Long chats prioritize visible messages, and late translations cannot overwrite a new draft after you switch chats. This release also fixes tab audio captions and provider timeouts.

## Installation

Use the web versions in Chrome, Edge or another compatible desktop Chromium browser. The manifest requires Chrome 116 or later. Built-in translation also depends on the device, browser and language pair.

1. Download the ZIP above and extract it to a permanent location.
2. Open `chrome://extensions` or `edge://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the **`discord-translator`** folder containing `manifest.json`.
4. Refresh your chat tab. Click the avatar and choose a target language and provider. The defaults are Simplified Chinese and automatic provider selection.

**Updating an existing installation**　Copy the new files over the original extension folder, keeping `manifest.json` at the same level. Click **Reload** in the extension manager and refresh open chat tabs. [All releases](https://github.com/MrC2333/discord-web-translator/releases)

## Where it works

| Site | Supported content | Layout |
| --- | --- | --- |
| Discord | Messages, reply quotes, previews, bot cards and optional channel names | Quoted text gets a separate translation |
| Telegram Web | Both [K](https://web.telegram.org/k/) and [A](https://web.telegram.org/a/) | Translations inherit the bubble colour and appear before recognised timestamps |
| Fluxer | Messages, replies, channel names and forum posts | Post translations sit outside truncated titles and excerpts |
| Twitch | Live chat | Text fragments split by emotes are translated together |
| YouTube | Live chat, Super Chats, memberships and captions | The chat frame follows its own theme. Narrow chats wrap sooner |

<details>
<summary>Earlier screenshots of supported pages</summary>

These examples show where messages appear. See the diagram above for the current layout.

| Discord | Telegram Web |
| --- | --- |
| ![Discord messages](docs/mock-demo.png) | ![Telegram bubbles](docs/telegram-demo.png) |
| **Fluxer** | **Twitch** |
| ![Fluxer posts](docs/fluxer-forum-demo.png) | ![Twitch chat](docs/twitch-demo.png) |

![YouTube captions](docs/youtube-subtitle-demo.png)

</details>

## Everyday controls

The panel groups settings under **Chat, View, Words, Live, API and Tools**. Search works across all six groups. The panel saves changes automatically. In the full options page, click Save to apply changes.

| Action | How |
| --- | --- |
| Toggle automatic translation | Press `Alt+Q` or Shift-click the avatar |
| Translate existing messages | Use the button at the bottom of the panel |
| Translate a selection | Select text and click **译** or press `Alt+S` |
| Translate a draft | Press `Alt+I`. For automatic translation on Enter, enable outgoing translation under Chat |
| Override the outgoing language | With outgoing translation enabled, try `ja: Hello` for Japanese. Shift+Enter inserts a line break |
| Manage terms and filters | Add one entry per line under Words. Try `Zelda=塞尔达` for a term or `-spam` and `+announcement` for filters |
| Study a language | Try blur, underline or marker styles. Enable speech or favourites and export saved words to CSV |

With **outgoing translation** enabled, pressing Enter keeps your draft in place if translation fails or the draft exceeds 2,000 characters. Editing the draft or switching chats cancels the pending send. Press `Alt+I` to review a translation before sending.

## Providers

| Goal | Choose | Setup |
| --- | --- | --- |
| Get started | Auto | Tries supported on-device translation first, then network services. Configured paid providers may be used |
| Translate incoming messages locally | Browser built-in | A language pack may be required. An outgoing language override can fall back to a network provider |
| Translate conversations with an LLM | DeepSeek or another OpenAI-compatible service | Under API, choose a preset, verify the endpoint and model, and add your key. Select the LLM provider under Chat |
| Use an existing subscription | Tencent Cloud TMT, DeepL, Youdao, Azure or Google Cloud | Supply the requested credentials. Tencent Cloud needs both SecretId and SecretKey |
| Use a server you control | LibreTranslate, DeepLX or Ollama | Save the endpoint in the full options page and grant access to its origin |

See the [provider and model list](shared/langs.js). Testing a provider under Tools bypasses the chat cache and uses the current settings. Regular messages reuse successful translations across providers. Clear the cache first when comparing the same sentence.

Free endpoints may throttle requests. [MyMemory](https://mymemory.translated.net/doc/spec.php) accepts up to 500 UTF-8 bytes per request. The extension groups short messages by byte count. For a single message over the limit, use Auto or another provider.

### Live streams

- **Chat only** works without audio capture.
- **YouTube with captions** can use CC translation under Live. Showing the original is optional.
- **Speech without captions** requires a speech recognition endpoint compatible with `/audio/transcriptions`. If the page audio is unavailable, use the tab audio button in the extension popup. Speech recognition and translation can incur separate charges.

## Privacy

- Online translation sends text to the corresponding service. Auto may try multiple services. Batches can include nearby messages.
- Speech translation is off by default. When enabled, it sends audio segments to the configured transcription endpoint. Tab capture can include other sounds from that tab.
- Settings and keys use `chrome.storage.sync`. Browser settings determine whether they sync across devices. Translation history in the cache and saved words stay in local storage. **Exported settings may contain keys. Keep them private.**
- The GitHub build checks for updates. Review the [manifest](manifest.json) and [privacy notice](docs/privacy.html).

## Troubleshooting

**No avatar?** Refresh the web page, then check the floating button setting in the full options page. Native chat clients are outside the extension's scope.

**No translation on a particular message?** Check the language filter and translation rules. Image-only messages and unchanged translations may be skipped. Try selecting a sentence and testing the provider.

**Prefer separate lines?** Choose **View → Translation position → Below**. You can also switch off the glass effect here.

**A site update broke translation?** [Open an issue](https://github.com/MrC2333/discord-web-translator/issues) with the site, browser version and steps to reproduce. Remove private messages, account identifiers and other sensitive data from diagnostics before sharing.

## Development

Load the repository root directly without a build step. Run `npm test` with Node.js 20 for static checks, mocked provider calls, queue and panel tests, and six simulated site configurations. Run `npm run test:e2e` separately with Edge for browser tests.

[Development and adapters](docs/development.en.md) · [Contributing](CONTRIBUTING.md) · [Edge packaging](SUBMIT-EDGE.md) · [Changelog](CHANGELOG.md)

## License

[GPL-3.0](LICENSE). The glossary, rules, display styles and vocabulary features draw inspiration from [kiss-translator](https://github.com/fishjar/kiss-translator).

This independent project is unaffiliated with the supported platforms and translation services. Please follow each service’s terms.
