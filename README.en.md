# Five-Site Foreign Language Translator

[简体中文](README.md) ｜ **English**

> Translates foreign-language messages, forum posts, live chat and stream chat **in place** on
> **Discord**, **Telegram Web**, **Fluxer**, **Twitch** and **YouTube**.
> The translation sits under the original; the original is never touched.

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.8.0-blue.svg)](CHANGELOG.md)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-5865F2.svg)](manifest.json)
[![No Build](https://img.shields.io/badge/build-none-success.svg)](#install-from-source)
[![Tests](https://img.shields.io/badge/tests-176%20passed-brightgreen.svg)](#tests)

**Supported platforms**

| Discord | Telegram Web | Fluxer | Twitch | YouTube |
| :---: | :---: | :---: | :---: | :---: |
| messages / replies / cards | both K and A | messages + forum posts | live chat | live chat |

Works in Chromium-based browsers (Manifest V3; **138+** for the built-in offline translator).
**Desktop clients are not supported** — they have no web DOM to hook into.

![Discord in action](docs/real-discord.png)

---

## Contents

| What you want | Where to look |
| --- | --- |
| Just install it | [Quick start](#quick-start) |
| See what it does | [Features](#features) |
| Understand how it translates | [Translation sources](#translation-sources) |
| Make it faster / more accurate | [Performance and accuracy](#performance-and-accuracy) |
| Something is broken | [FAQ](#faq) |
| Change the code / add a site | [Development](#development) · [Site adaptation notes](#site-adaptation-notes) |

---

## Quick start

### Install in thirty seconds

1. Grab the latest `discord-translator-*.zip` from [Releases](../../releases) and unzip it
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**
3. Click **Load unpacked** and pick the unzipped folder (the one containing `manifest.json`)
4. Refresh Discord / Telegram / Fluxer / Twitch / YouTube

A character avatar appears in the corner — click it to open the settings panel.

> The **Edge Add-ons store build** updates itself through the browser, no manual file copying.
> See [SUBMIT-EDGE.md](SUBMIT-EDGE.md) for the submission flow.

### Install from source

There is **no build step** — the source is the artifact.

```bash
git clone https://github.com/<your-name>/discord-web-translator.git
```

Then follow steps 2–4 above and select the `discord-web-translator` folder.

---

## Features

### Translation

| Capability | Details |
| --- | --- |
| **Automatic** | New messages are translated as they arrive; text already in your target language, pure emoji and bare links are skipped |
| **Batching** | A screenful of messages is merged into a single request — 20 messages go from 20 calls to 1 |
| **Pre-send** | Type in your own language, and the message is translated before Enter sends it; a prefix like `en: 你好` overrides the target for one message |
| **Selection** | Select any text in a message and click the **译** button next to it; the result can be copied. Optionally translate on selection |
| **Channel names** | Optionally translate the channel list on the left; re-translates when you switch servers or expand categories |
| **Streamer subtitles** (YouTube) | Reads the CC captions the player already renders and translates them into a subtitle bar at the bottom of the video; no audio capture, no extra cost |
| **Streamer speech** | Captures the page's audio, runs speech recognition, and shows the translation as a subtitle bar. For streams without CC (Twitch etc.); needs your own ASR endpoint |
| **Ten providers** | Google, Tencent, Bing, MyMemory, DeepL, Youdao, LibreTranslate, an OpenAI-compatible LLM, Tencent Hunyuan, and the browser built-in (offline) |
| **Automatic failover** | When a provider fails, rate-limits or lacks a language, the next one is tried; configured paid providers join the queue |
| **Cache** | Identical text is requested once; paging, scrolling and channel switches cost nothing |

### Per-site handling

| Site | What is handled specially |
| --- | --- |
| **Discord** | Message bodies, the quoted text inside replies (translated separately, compact style), edited messages (the "(edited)" marker never leaks into the translation), link and bot cards |
| **Telegram Web** | Both the K and A interfaces, which have completely different DOM; message bodies and media captions |
| **Fluxer** | Message bodies, reply quotes, and **forum post lists** (card title + preview; author name and footer are excluded) |
| **Twitch** | **Live chat**: a sentence split into several runs by emote images is merged per line before translating; usernames, badges, timestamps and emote images are all excluded |
| **YouTube** | **Live chat**: regular messages, Super Chats and membership messages; works when chat lives inside an iframe. Plus two ways to translate the streamer: **subtitles** (read CC) and **speech** (listen to the audio) |

### Interaction

| Capability | Details |
| --- | --- |
| **In-page panel** | Click the avatar to open the panel; every setting is visible at once and applies immediately — **no trip to the extensions page** |
| **Draggable button** | Drag it anywhere; on release it snaps to the nearest side (snapping can be turned off). Position is remembered across tabs |
| **Original preserved** | Translations are appended as a block with a **译** badge; click it to collapse or expand |
| **Light / dark aware** | Picks the text colour from the page theme, and follows a mid-session theme switch |
| **Quick toggle** | Shift-click the avatar, or right-click it, to toggle automatic translation |
| **Diagnostics** | "Copy diagnostics" at the bottom of the panel returns structured JSON for "why is this not translated" |

### Screenshots

| In-page panel | Panel footer (diagnostics / update / version) |
| --- | --- |
| ![Panel](docs/panel.png) | ![Panel footer](docs/panel-bottom.png) |

| Dropdown popover | Selection translation |
| --- | --- |
| ![Popover](docs/panel-menu.png) | ![Selection](docs/select-demo.png) |

| Light theme panel | Options page |
| --- | --- |
| ![Light panel](docs/panel-light.png) | ![Options](docs/options.png) |

**Per-site results**

| Fluxer · messages | Fluxer · forum post list |
| --- | --- |
| ![Fluxer messages](docs/fluxer-demo.png) | ![Fluxer forum posts](docs/fluxer-forum-demo.png) |

| Twitch · live chat | YouTube · live chat |
| --- | --- |
| ![Twitch chat](docs/twitch-demo.png) | ![YouTube chat](docs/youtube-demo.png) |

| YouTube · streamer subtitle bar |
| --- |
| ![YouTube subtitles](docs/youtube-subtitle-demo.png) |

| Telegram Web | Channel name translation |
| --- | --- |
| ![Telegram](docs/telegram-demo.png) | ![Channels](docs/channel-flex.png) |

> The Fluxer / Twitch / YouTube screenshots above come from showcase pages in the repo built on the **real DOM
> structure** (`test/mock-fluxer.html`, `test/mock-twitch.html`, `test/mock-youtube.html`) — those three sites
> need a login or are network-restricted, so real pages cannot be captured automatically.
> Selectors, insertion point and translation styling match the real sites; regenerate them with
> `node tools/shot-sites.cjs`.

---

## Usage

| I want to | Do this |
| --- | --- |
| Turn auto-translation on/off | Click the avatar (or Shift-click, or right-click) |
| Change settings | Click the avatar → edit in the panel, applies immediately |
| Translate the whole page | Extension icon → "Translate messages on this page" |
| Translate a selection | Select text → click **译** → a card appears (copyable, Esc closes) |
| Pre-send translation | Enable it in settings, then just press Enter in the chat box |
| Translate the streamer (CC available) | Enable "translate the streamer's captions" in the panel (YouTube only; the stream needs CC) |
| Translate the streamer (no CC) | Enable "translate the streamer's speech" in the panel and fill in an ASR endpoint and key |
| Change target language | Pick it in the panel, or use a prefix like `ja: 你好` |

### Common settings

| Setting | Default | Notes |
| --- | --- | --- |
| Automatic translation | on | When off, only manual translation runs |
| Target language | Simplified Chinese | Traditional Chinese, English, Japanese, Korean, Russian… |
| Provider | Auto | See [translation sources](#translation-sources) |
| Pre-send translation | off | Translates the composer before Enter sends |
| Channel name translation | on | Translates the channel list |
| Translate on selection | off | No button needed, selecting is enough |
| Snap button to edge | on | Snaps after dragging |
| Streamer subtitles | off | YouTube only; reads CC, no audio capture |
| Auto-enable CC | on | Clicks the player's CC button once when no captions are found |
| Streamer speech | off | Captures audio and sends it to speech recognition; falls back to tab audio when takeover fails |
| ASR endpoint | `https://api.openai.com/v1` | Any service compatible with OpenAI `/audio/transcriptions` |
| ASR model | `whisper-1` | For example `whisper-1`, `whisper-large-v3` |

---

## Translation sources

| Provider | Key required | Direct from mainland China | Notes |
| --- | :---: | :---: | --- |
| **Browser built-in** | no | — | On-device, fully offline, no quota (Chrome / Edge 138+) |
| **Google** | no | ✗ | Stable quality, needs a proxy in mainland China; a mirror URL can be configured |
| **Tencent** | no | ✓ | Fine for common languages; Russian and a few others are unsupported and fall back |
| **Bing** | no | ✓ | Uses the web translator's free endpoint; may break when Microsoft changes it |
| **MyMemory** | no | ✓ | About 5,000 characters/day free |
| **DeepL** | yes | ✗ | Official API, high quality, 500k characters/month free |
| **Youdao** | yes | ✓ | Official API, reachable from mainland China, small free quota |
| **LibreTranslate** | depends | depends | Self-hosted or private instance, URL configurable |
| **Tencent Hunyuan** | yes | ✓ | OpenAI-compatible endpoint, `hunyuan-lite` is free |
| **LLM** | yes | depends | Any OpenAI-compatible endpoint, DeepSeek recommended; **best quality** |

### Order tried in "Auto" mode

```
browser built-in (when ready) → Google → Tencent → Bing → MyMemory
  → (configured DeepL / Youdao / LibreTranslate / Hunyuan / LLM)
```

A provider is skipped when it fails, does not support the language, or echoes the input back.

> **For the best results**, choose the LLM provider and fill in a DeepSeek key
> (`https://api.deepseek.com/v1` + `deepseek-chat`).
> In batch mode the LLM also receives neighbouring messages as context, so short replies
> like `same`, `yeah` or `gg` are translated correctly.

---

## Performance and accuracy

Everything below is implemented, not aspirational.

### Batching: one request per screen

A chat screen often holds 15–25 messages. Translating them one by one costs several network round trips;
batching brings the call count from O(messages) down to O(1).

- The content script batches with a **90 ms window / up to 20 messages**, grouped by target language
- The service worker picks the best path per provider:

| Path | Providers | How |
| --- | --- | --- |
| Native batch | Tencent, DeepL | Tencent via its `text_list` array, DeepL via repeated `text` parameters |
| JSON batch | LLM, Hunyuan | One prompt, a `{"translations":[...]}` array back |
| Marker join | Google / Bing / MyMemory / LibreTranslate / Youdao | Join with `[[1]] [[2]]`, split back **by index** (order-independent) |

**If any path fails** (count mismatch, swallowed markers) it falls back to per-message requests, so results
are unaffected. The built-in translator stays per-message: it is a local call, and joining would only add overhead.

Measured with 20 messages and a simulated 200 ms round trip:

```
  Mode        Backend calls   Translated   Wall time
  Per-message 20              20           1522 ms
  Batched     1               20           542 ms
```

**20 → 1 calls is exact**; the timings are an order-of-magnitude reference under simulated latency.

### Scan budget and visibility

A channel's DOM can hold hundreds of messages; queueing them all would fire hundreds of requests at once.

- Each scan starts **at most 30 new translations**, visible ones first; the rest wait for the next pass
- Visibility is cached with `IntersectionObserver` instead of calling `getBoundingClientRect` per element,
  which avoids layout thrash during a batch scan

### Circuit breaking and rate limiting

| Mechanism | Parameters |
| --- | --- |
| Circuit breaker | 2 consecutive failures open the circuit (3 min for errors, 30 s for rate limits) |
| Probing | Every 10 s one broken provider is let through, so it can recover |
| Token bucket | Google 2 burst / 160 ms, Tencent 1 / 280 ms, Bing 2 / 180 ms, MyMemory 1 / 1500 ms |
| Backoff | Starts at 10 s, doubles up to 60 s |
| Fast fail | Network-level errors (blocked / DNS) are tried once; only 429 / 5xx retry |

### Accuracy details

- **Context**: in batch mode the LLM receives the whole batch, described as consecutive chat messages,
  and is told to translate only the current one
- **Prompt**: conversational tone rather than formal prose; game names, people and product names are kept
  as-is; `@mentions`, `#channels`, links, code and emoji are preserved
- **Echo fallback**: when a provider returns slang unchanged (`thank u` → `thank u`) the next provider is
  tried; but replies of 3 characters or fewer (`ok`, `gg`, `lol`) are accepted directly to avoid wasted calls
- **Long messages are kept**: the limit is 8,000 characters, and anything longer is chunked at sentence boundaries
- **Cache key excludes the provider**: a sentence's translation does not depend on which provider produced it,
  so switching providers still hits the cache

### Two ways to translate the streamer

There are two ways to get "what the streamer says", and both are implemented — pick by whether captions exist:

| | Route A: read CC | Route B: capture audio and run ASR |
| --- | --- | --- |
| Works on | YouTube streams with auto-captions | Twitch, and YouTube streams without CC |
| Cost | **0** | Billed by whichever ASR service you use |
| Permissions | none | none by default (WebAudio in the page); falls back to `tabCapture` when takeover fails |
| Latency | ~1 s | 2–4 s (waits for a sentence to finish) |
| Key needed | no | **yes** (a self-hosted service removes that) |

Route B in one picture:

```
page <video> → WebAudio PCM → cut on silence → 16 kHz mono WAV
  → service worker POST /audio/transcriptions → text → translate → subtitle bar
```

A few deliberate choices:

- **The media element's audio is taken over inside the page first**, which needs no extra permission; only when that
  element is already wired into the site's own WebAudio graph (a `MediaElementSource` can be created once per element)
  does it **fall back to `tabCapture` plus an offscreen document** — and the browser then requires you to click the
  extension icon once, which is a hard requirement
- **The captured audio is routed back to the speakers**, otherwise the user hears nothing
- **Cutting on silence** (700 ms of quiet ends a sentence) matches speech rhythm better than fixed-length chunks;
  continuous speech is force-cut at 9 s
- **Very short segments are dropped** (<1.2 s) so coughs and sound effects are not sent
- The endpoint follows **OpenAI `/audio/transcriptions`**, so OpenAI, self-hosted faster-whisper / whisper.cpp /
  Qwen3-ASR and most proxies work as-is

> This design was informed by [Cicada](https://github.com/wquguru/cicada) (Apache-2.0), an open-source desktop app
> that does system-audio → segmented ASR → translation → subtitle bar very well, and also supports any
> OpenAI-compatible service. It is a Swift desktop app relying on OS-level recording permissions, so it cannot be
> ported directly; here the capture happens inside the page with WebAudio, and segmentation and requests were
> re-implemented around browser limits.

### Light / dark detection

Light text on a light page is unreadable, so theme detection has four layers:

1. Read the site's own theme marker (`<html dark>`, a `theme-dark` / `theme-light` class)
2. Walk up the ancestor chain to the first element with a **solid** background and measure its luminance
   (YouTube's `body` is transparent — the background is painted on `ytd-app` / `#chat`)
3. Probe the container the translation will actually be inserted into, first
4. If nothing can be measured, derive the theme from the body text colour

The result is cached for 3 seconds, so switching theme mid-session is picked up.

---

## Privacy

- Message text goes only to **the translation service you chose** — there is no relay server
- No analytics, no telemetry, no remote config; nothing else is collected or uploaded
- Translations are cached locally (`chrome.storage.local`), expiring after 30 days, at most 1,200 entries
- Every domain the extension touches is listed in `manifest.json` under `host_permissions`
- Privacy policy: [docs/privacy.html](docs/privacy.html)

---

## Known limitations

**Platform level**

- Web only; the Discord / Telegram / Twitch / YouTube desktop and mobile clients are not supported
- **YouTube chat lives in an iframe**: YouTube gets its own `all_frames: true` injection rule. Sub-frames only
  translate and never inject UI
- **Twitch and YouTube composers are rich-text editors**: pre-send translation relies on simulated paste or
  `execCommand`. A redesign on their side can break it — the diagnostics are there to locate the cause

**Translation level**

- **Code blocks**: the whole message is sent, code usually survives but comments may be translated
- **Spoilers** (Discord) are not translated, so nothing is revealed
- **Image- or attachment-only messages** have no text and are skipped
- **Identical output** is not rendered (common for typos and proper nouns)
- **Built-in translation needs Chrome / Edge 138+**; the language pack is downloaded once, then works offline

**Maintenance level**

- **Selectors break when sites redesign**: Discord uses stable `id` prefixes; Telegram, Fluxer, Twitch and
  YouTube each have their own convention — see [site adaptation notes](#site-adaptation-notes)
- A major DOM change may require updating the constants at the top of `content/content.js`; the inventories in
  the diagnostics exist precisely for that

---

## FAQ

**No translation under the message?**

First make sure the toggle in the panel is on, then refresh. If only some messages are missing, open
"Copy diagnostics" and read `rows[].state`:

| state | Meaning |
| --- | --- |
| `done` | Translated (the output may have been identical and therefore skipped) |
| `skip` | Judged to be the target language, emoji-only, or link-only |
| `fail` | Translation failed — check `error` |
| `busy` | Still queued |

**Every provider fails with "no free provider available"?**

Your network cannot reach them. Either click "download the built-in language pack" in the prompt to translate
offline, or configure a DeepSeek / Hunyuan key in settings.

**Google keeps failing?**

Google is unreachable from mainland China, and some egress IPs get a CAPTCHA page. A "Google mirror URL"
(Cloudflare Worker and similar) can be configured.

**Pre-send translation sends the original text?**

Check the version:

- **Before 1.7.1**: YouTube's composer is `<div contenteditable>` (the empty-value form) and the old code only
  matched `="true"`, so no composer was found at all. Fixed in 1.7.1
- **Still sending the original**: copy diagnostics and look at `outgoing.composerCount`
  - `0` → composer not found; send `outgoing.editables` and `frames`
  - `1` → found; the problem is in the write or send step, check `outgoing.strategy`

**Two floating buttons on YouTube?**

Fixed in 1.7.1 (sub-frames no longer inject UI). If it still happens, check the version and reload the
extension in `edge://extensions`.

**Translations are hard to read on a light page?**

Fixed in 1.7.1 (theme detection now walks up the ancestor chain). If it persists, check that `site` in the
diagnostics is correct.

**Fluxer does nothing?**

You need to be logged in with a channel open. Fluxer's post list uses the `forum.forum-post-card.*` markers;
if it changes, send the `flxTags` section from the diagnostics.

**What does the auto-update script (`install-autoupdate.bat`) do?**

Run it once and, on every boot (plus an optional scheduled task), it checks the latest GitHub Release and copies
the new files into the extension directory. It **cannot click "Reload" for you** — the browser's extension page
does not accept external automation. So after an update, reload the extension in
`chrome://extensions` / `edge://extensions` and refresh the chat page.

The log lives at `%LOCALAPPDATA%\dxt-updater\update.log`. If you get "Access denied", run the bat as
administrator or run `tools/install-autoupdate.ps1` directly.

---

## Development

No build step — load the source directly in the browser to debug.

### Commands

```bash
npm test              # static checks + unit tests (no network)
npm run test:e2e      # real browser end-to-end (needs Edge installed)
npm run test:store    # store package smoke test (pack, then load into Edge)
npm run assets        # generate store assets (icons, tiles, 1280x800 shots)
npm run shot:sites    # regenerate the Fluxer / Twitch / YouTube showcase screenshots
```

### Tests

| File | Covers | Count |
| --- | --- | :---: |
| `test/validate.cjs` | manifest, file references, syntax, UTF-8, host-permission consistency, asset sizes, README consistency, structural constraints | 47 |
| `test/background.test.cjs` | provider parsing, failover, circuit breaking, cache, batch join/split, ASR requests, tab-audio fallback | 53 |
| `test/audio.test.cjs` | WAV encoding, RMS, silence segmentation, short-drop, force-cut | 11 |
| `test/e2e-extension.mjs` | real Edge: service worker, options page, discord.com injection, replies / edits, selection, Telegram | 17 |
| `test/store-e2e.mjs` | store build: `store=true`, no GitHub requests, no `downloads` permission | 8 |
| `tools/test-panel.cjs` | in-page panel: popover, scrolling, light theme, avatar | 14 |
| `tools/test-fab-drag.cjs` | button dragging and snapping, window resize | 8 |
| `tools/test-fluxer-posts.cjs` | Fluxer post cards, structural fallback, author exclusion | 8 |
| `tools/test-twitch-chat.cjs` | Twitch message merging, username exclusion, skip rules | 7 |
| `tools/test-youtube-chat.cjs` | YouTube chat, Super Chats, light/dark contrast | 12 |
| `tools/test-outgoing-yt-twitch.cjs` | pre-send translation, model sync, diagnostics, iframe reporting | 12 |
| `tools/test-youtube-caption.cjs` | streamer subtitles: CC reading, debounce, bar, auto-hide | 9 |
| `tools/test-speech.cjs` | streamer speech: missing-audio hint, audio→ASR→translate→bar, diagnostics | 11 |
| `tools/bench-batch.cjs` | per-message vs batched throughput benchmark | — |

> End-to-end runs headless by default; use `set E2E_HEADFUL=1` to hit real providers (headless browsers get
> a 401 from Bing and friends). `e2e-extension.mjs` may fail to start Chromium in a restricted container — run
> it on a normal desktop.

### Project layout

```
discord-translator/
├── manifest.json               # MV3 manifest
├── background/
│   └── service-worker.js       # provider dispatch, batching, circuit breaker, rate limit, cache
├── content/
│   ├── content.js              # message discovery, batch queue, rendering, selection, pre-send
│   └── content.css             # translation blocks, panel, selection card
├── popup/                      # toolbar popup
├── options/                    # options page
├── shared/
│   ├── langs.js                # shared language and provider lists
│   └── build.js                # build flag (rewritten by the store packer)
├── icons/                      # icons (generated by tools/make-icons.py)
├── store/                      # store assets and listing copy (listing-zh/en.md)
├── test/                       # unit tests, static checks, E2E, per-site mock pages
├── tools/                      # test scripts, benchmark, store packing, screenshots
├── docs/                       # README screenshots + privacy policy page
├── .github/workflows/ci.yml    # GitHub Actions: npm test + store build check
├── SUBMIT-EDGE.md              # Edge Add-ons submission manual
├── CHANGELOG.md / CONTRIBUTING.md / LICENSE
```

### Site adaptation notes

Every selector relies on a stable convention, never on hashed class names.

**Discord** — class names are build hashes (`messageContent_2i8Bfm`), so only `id` prefixes work:

```
message row   li[id^="chat-messages-"]
message body  [id^="message-content-"]        (a reply has two: quoted text + reply text)
reply context [id^="message-reply-context-"]
```

**Telegram Web** — K and A are completely different:

```
Web K    .bubble[data-mid]:not(.is-date) → .bubble-content .message / .caption
Web A    [data-message-id]               → .message-content
```

**Fluxer** — React with semantic `data-flx` markers:

```
message row   [data-flx-message-id]
message body  channel.user-message.render-message-content.div
post card     forum.forum-post-card.card / card-title / preview-text
              card-author (skipped) / card-footer (skipped)
channel name  app.channel-item.channel-item-core.channel-item-label
```

> The card selector **must not use a bare `*="thread"`**: the outer `threads.thread-split-view.split` would make
> every card look nested and skip them all.

**Twitch** — official `data-a-target` attributes:

```
message   [data-a-target="chat-line-message"]
body      [data-a-target="chat-message-text"] / .text-fragment
username  [data-a-target="chat-message-username"] (excluded)
```

> A sentence is split into several runs by emote images and must be **merged per line** before translating,
> otherwise half-sentence translations appear.

**YouTube** — custom elements plus fixed ids:

```
message        yt-live-chat-text-message-renderer
Super Chat     yt-live-chat-paid-message-renderer
membership     yt-live-chat-membership-item-renderer
body           #message
excluded       #author-name / #author-photo / #timestamp / #chat-badges / img.emoji
```

> Chat lives in an iframe (`youtube.com/live_chat`), so YouTube has its own `all_frames: true` rule.
> The composer is `<div id="input" contenteditable>` — the **empty-value** form, so the selector must accept
> `[contenteditable=""]`, `="true"`, `="plaintext-only"` and the bare attribute.

### Adding a new site

1. Add selector constants at the top of `content/content.js` and detect the host in `SITE`
2. Write `xxxScan()` and `processXxxRow()`, dispatch them from `scanAll()`
3. Hook new nodes in the `MutationObserver`
4. Add `collectXxxDiagnostics()` to `collectDiagnostics()` (include a `data-*` inventory for live debugging)
5. Add `matches` and `web_accessible_resources` entries in `manifest.json` (otherwise images 404)
6. Add `test/mock-xxx.html` — it **must declare `<meta name="dxt-site">`**, or the content script will not start
7. Add `tools/test-xxx.cjs` for regression and a static check in `test/validate.cjs`

---

## Releasing

### Two channels

| | Self-hosted (GitHub Release) | Store (Microsoft Edge Add-ons) |
| --- | --- | --- |
| Updates | `install-autoupdate.bat` on boot | Browser auto-update |
| In-extension update prompt | yes | no (`DXT_BUILD.store` disables it) |
| `downloads` permission | required | removed when packing |
| Packing | whole directory | `node tools/pack-store.cjs` |
| Artifact | `discord-translator-1.8.0.zip` | `dist-store/discord-translator-store-1.7.1.zip` |

See [SUBMIT-EDGE.md](SUBMIT-EDGE.md) for the store submission flow.

### Version bump checklist

`test/validate.cjs` checks these stay consistent:

```
manifest.json                  "version"
package.json                   "version"
popup/popup.html               <span class="ver">
background/service-worker.js   the version in the ping response
test/harness.js                the mock manifest version
README.md / README.en.md       badges and download links
store/listing-zh.md / listing-en.md   the version the copy matches
```

Auto-update reads GitHub's `/releases/latest`.

> Release convention: **published versions stay as they are — never re-flag or rename them.**
> Ship a new version as a new Release and leave the old ones alone. `latest` follows the newest one.

---

## Contributing

Issues and PRs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

Attaching the JSON from "Copy diagnostics" makes triage much faster.

## License

[GPL-3.0](LICENSE)

## Disclaimer

A personal learning tool. Not affiliated with Discord, Telegram, Fluxer, Twitch, YouTube, Google, Tencent,
Microsoft, DeepL or Youdao. The free translation endpoints are the providers' internal web APIs and may change
or throttle at any time; please respect their terms of service and do not use this commercially.
