# Edge Add-ons · Store listing copy (English)

> Paste-ready text for the Partner Center form. The bracketed notes are for you, not for the form.
> Matches extension version 1.8.0.

---

## 1. Single purpose

```
Translates non-target-language content into the user's chosen language inside the Discord, Telegram Web, Fluxer, Twitch and YouTube web chat, post and live-chat interfaces, and displays the translation beneath the original.
```

---

## 2. Description (250–10000 characters)

【Paste the whole block below. 4490 characters — inside the 250–10000 range.】

```
Foreign-language messages fly by in Discord, Telegram Web and Fluxer. By the time you switch to a translation tool and back, the conversation has moved on.

This extension puts the translation right where the message is: it detects content that is not in your target language, translates it, and attaches the result as a small "译" block under the original message. The original stays untouched, so nothing interrupts your reading.

■ Five sites supported
· Discord (discord.com)
· Telegram Web (both the K and A interfaces)
· Fluxer (fluxer.app / fluxer.com): message bodies, replies and forum post lists
· Twitch live chat (www.twitch.tv): a message split into several runs by emotes is merged back into one translation
· YouTube live chat (www.youtube.com): regular messages, Super Chats and memberships; works when chat is inside an iframe

■ What it does
· Automatic translation: new messages are translated as they arrive; channel switches, infinite scroll and edited messages are all followed
· Skips your own language: messages already in the target language are left alone
· Translate the current page on demand, with one click
· Selection translation: select any text and a small "译" button appears next to it (can be changed to translate on selection)
· Pre-send translation: type in your native language, press Enter, and the message is translated into the target language before sending
· Channel list translation for Discord and Fluxer sidebars
· Translation blocks follow the page theme, so contrast stays readable in both light and dark layouts

■ In-page settings panel — no trip to the extension page
A small round character icon sits in the top-right corner. Drag it anywhere with the mouse and it snaps to the nearest left or right edge on release (snapping can be turned off); its position is remembered across reloads and tabs.
Click it and the full settings panel opens right on the page:
· Auto translate, target language, provider
· Show or hide the floating button, snap-to-edge after dragging
· Skip messages already in the target language, translate the channel list
· Selection translation toggles, pre-send translation and its target language, keep the original below the translation
· Google mirror, LLM endpoint (Base URL / API key / model), Tencent Hunyuan, DeepL, Youdao, LibreTranslate
· Along the bottom: translate current page, test provider, clear cache, copy diagnostics, check for updates, and the current version number
Every change is written straight to local storage, shared with the extension's options page, and takes effect immediately — no refresh needed.
Hold Shift and click the button (or right-click it) to toggle translation in one step, exactly as before.

■ Translation providers
· Auto (falls through the list when a provider is rate-limited)
· Google Translate
· Tencent Transmart
· Microsoft Bing Translator
· MyMemory
· DeepL (bring your own API key)
· Youdao (bring your own App Key)
· Tencent Hunyuan (bring your own API key)
· Any OpenAI-compatible endpoint (bring your own URL and key, e.g. DeepSeek, Ollama)
· Self-hosted LibreTranslate
· Browser built-in translation (Chrome / Edge 138+, fully offline)

■ Troubleshoot it yourself
"Copy diagnostics" in the panel packages the current page's message states, translation counts, provider and failure reasons into one text blob on your clipboard. Paste it to the developer and the problem is usually obvious — no screenshot-and-describe loop.

■ Privacy
No servers, no accounts, no analytics, no ads or trackers.
The extension sends only the text that needs translating to the provider you selected, and puts the result back on the page.
Your settings and translation cache stay in your browser and are never uploaded.
Choose "browser built-in translation" and the text never leaves your device at all.
See the privacy policy page for the full statement.

■ Getting started
· Open any of the supported sites; a round character icon in the top-right corner means the extension is active
· Check the target language and provider in the panel on first use
· Some public translation APIs have free quotas; when one is rate-limited the extension switches providers automatically, or you can pin one with your own key
· Scroll the panel down to reach diagnostics, update check and the version number

■ Known limitations
· Web only — desktop apps and mobile apps are out of scope
· Translation quality depends on the provider you choose
· Site redesigns may require an extension update to keep the selectors working
· Browser built-in translation needs Chrome / Edge 138+ and downloads a language pack on first use

This extension is not affiliated with, endorsed by, or sponsored by Discord, Telegram or Fluxer. Names are used only to describe the supported websites.
```

---

## 3. Permission justification

**storage**

```
Stores user preferences (target language, provider, toggles, user-supplied API keys) and a short-lived translation cache to avoid re-requesting the same text. All data stays in the browser's local extension storage; nothing is uploaded to any server.
```

**tabCapture (capture tab audio)**

```
Used by exactly one optional feature: turning the streamer's speech into subtitles. It is off by default and only starts when the user enables it in the panel; the browser additionally requires a user action (clicking the extension icon) before capture actually begins. Captured audio is cut into 1-9 second chunks and sent only to the speech-recognition endpoint the user configured. Nothing is stored, nothing else is uploaded, and only the tab the user is currently on is captured. Turning the switch off stops capture immediately and releases the stream.
```

**offscreen (offscreen document)**

```
A Manifest V3 service worker has no DOM, so it cannot create an AudioContext to split audio. The offscreen document hosts "receive tab audio -> cut on silence -> encode as WAV". It renders no UI, makes no network requests and reads no page content; its only job is to slice audio for the extension's own background logic.
```

**Host permission: https://*.discord.com/***

```
Core functionality: read the text of messages in the Discord web app and insert the translation beneath them, which requires a content script on this origin. No page content other than message text is read, and no requests unrelated to translation are made.
```

**Host permission: https://web.telegram.org/***

```
Same as above, for the Telegram Web chat interface (both K and A variants).
```

**Host permissions: fluxer.app / *.fluxer.app / fluxer.com / *.fluxer.com**

```
Same as above, for the Fluxer web app, including channel names in the sidebar.
```

**Host permission: https://www.twitch.tv/***

```
Same as above: reads chat messages in the Twitch live chat panel and shows the translation. Only chat message nodes are
touched; the video is never accessed, playback is never interfered with, and no viewing behaviour is collected.
```

**Host permissions: https://www.youtube.com/* / https://youtube.com/* / https://m.youtube.com/***

```
Same as above: reads chat messages in the YouTube live chat panel and shows the translation. YouTube chat usually lives in
the same-origin youtube.com/live_chat iframe, so this injection rule enables all_frames; the sub-frame only translates and
injects no UI (the floating button and update notice appear in the top frame only).
```

**Host permissions: translation service origins**

```
The background service worker calls the user-selected translation service directly. Without these origins declared on the extension side, the requests are blocked by the page's CORS/CSP policies and translation cannot work. Request bodies contain only the text to translate, the source language and the target language.
```

**Optional host permissions: https://*/*, http://localhost/*, http://127.0.0.1/***

```
Optional only. They are requested via chrome.permissions.request at the moment the user supplies a custom endpoint (self-hosted LibreTranslate, custom OpenAI-compatible LLM endpoint, or a Google mirror). If the user never enters a custom endpoint, no optional permission is requested and no such origin is contacted.
```

---

## 4. Remote code

Select: **No, I am not using remote code.**

```
All JavaScript, HTML, CSS and icons ship inside the extension package, as required by Manifest V3. The extension does not load or execute remotely hosted code and does not use eval or new Function. Network requests are made only to translation APIs, and their responses are rendered as plain text only — never evaluated.
```

---

## 5. Data usage disclosure

**Check:** Website content.

**Leave unchecked:** Personally identifiable information, health information, financial and payment information, authentication information, personal communications, location, web history, user activity.

**Check all three certification checkboxes.**

> If a reviewer questions "personal communications": the extension does not store, upload or sell chat content. Text to be translated passes through memory only, is sent to the user-selected provider to obtain a translation, and is then discarded. The only local retention is a short-lived cache used for de-duplication, which expires and never leaves the device.

---

## 6. Privacy policy URL

```
https://mrc2333.github.io/discord-web-translator/docs/privacy.html
```

---

## 7. Store listing fields

| Field | Value |
| --- | --- |
| Extension name | `Discord / Telegram / Fluxer / Twitch / YouTube 外语翻译器` |
| Category | `Productivity` |
| Languages | `Chinese (Simplified)`, optionally add `English` |
| Website | `https://github.com/MrC2333/discord-web-translator` |
| Support contact | `https://github.com/MrC2333/discord-web-translator/issues` |
| Adult content | Not checked |
| Visibility | `Public` |
| Markets | All markets |

**Search terms (max 7)**

```
translate, chat translation, Discord, Telegram, Fluxer, 翻译, 网页翻译
```

**Images**

| Purpose | File | Size |
| --- | --- | --- |
| Extension logo | `store/logo-300.png` | 300×300 |
| Small promo tile | `store/tile-440x280.png` | 440×280 |
| Large promo tile | `store/tile-1400x560.png` | 1400×560 |
| Screenshot 1 | `store/shot-1-discord.png` | 1280×800 |
| Screenshot 2 | `store/shot-2-telegram.png` | 1280×800 |
| Screenshot 3 | `store/shot-3-fluxer.png` | 1280×800 |
| Screenshot 4 | `store/shot-5-panel.png` | 1280×800 |
| Screenshot 5 | `store/shot-4-options.png` | 1280×800 |
| Screenshot 6 | `store/shot-6-menu.png` | 1280×800 |

---

## 8. Certification testing notes

> Answer to the previous question: **choose "No, testers can access and test all features without additional information".**
> The text below can be pasted directly into the certification testing notes field.

```
No login, no account, no API key and no backend are required.
After installing the extension, every feature can be tested as follows:

1. Install the extension and open https://discord.com/login
   The page renders without signing in.
   A round character icon appears in the top-right corner, confirming the content script is injected.

2. Click that button — the settings panel opens directly on the page (no navigation to the extension page).
   From there you can switch the target language and provider, and toggle every switch.
   The bottom row has "translate current page", "test provider", "clear cache", "copy diagnostics",
   "check for updates" and the version number.

3. Verify the translation path (either method works):
   a) Select a piece of English text on the page; a "译" button appears next to it — click it to see the translation;
   b) Click "translate current page" in the settings panel or the extension popup.

4. About provider reachability:
   The default provider is "Auto", which tries the public Google / Tencent / Bing endpoints in turn.
   If the review environment cannot reach some of them, switch the provider to
   "browser built-in translation" (bundled with Chrome / Edge 138+, fully offline) or "MyMemory"
   to confirm the UI and the full flow work.
   Reachability of those endpoints is an external dependency, not an extension defect.

5. About the advanced providers:
   DeepL, Youdao, Tencent Hunyuan and the LLM endpoint require the user's own API key.
   They are optional alternatives to "Auto" and are not needed to test any core functionality.
   No key has to be provided or entered during review.

Additional notes:
· The extension never modifies user data, never sends messages, never clicks or submits anything on its own.
· "Pre-send translation" is off by default and only acts on Enter inside the message box after the user enables it;
  if writing the translated text fails, the send is cancelled — it never sends mixed original + translated content.
· "Check for updates" only reads the public GitHub release metadata and involves no account.
```
