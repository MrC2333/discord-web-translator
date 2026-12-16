# Development and site adapters

[Back to the guide](../README.en.md) · [简体中文](development.md)

## Local checks

Run `npm test` with Node.js 20 to match CI. The static checks and unit tests use no browser or API key. For browser tests, install Edge and run `npm run test:e2e`. Site fixtures live in `test/mock-*.html` with matching scripts in `tools/`.

## Changing the UI

- In `content/content.js`, update `themeRoots` when adding a site. The theme observer tracks site attributes. The layout helper estimates text width without measuring each message in the browser.
- In `content/content.css`, `data-dxt-site` sets the accent, `data-dxt-theme` sets the palette and `data-layout` controls placement.
- Check defaults in `shared/settings.js`, labels in `shared/extras.js` and the matching controls in `options/`, `popup/` and the in-page panel.
- Check theme changes and layout with `test/adaptive-ui.test.cjs`, then verify the result on live pages.

## Site adaptation notes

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

## Adding a new site

1. Add selector constants at the top of `content/content.js` and detect the host in `SITE`
2. Write `xxxScan()` and `processXxxRow()`, dispatch them from `scanAll()`
3. Hook new nodes in the `MutationObserver`
4. Add `collectXxxDiagnostics()` to `collectDiagnostics()` (include a `data-*` inventory for live debugging)
5. Add `matches` and `web_accessible_resources` entries in `manifest.json` (otherwise images 404)
6. Add `test/mock-xxx.html` — it **must declare `<meta name="dxt-site">`**, or the content script will not start
7. Add `tools/test-xxx.cjs` for regression and a static check in `test/validate.cjs`
