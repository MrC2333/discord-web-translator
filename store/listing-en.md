# Edge Add-ons · Store listing copy (English)

> Paste-ready text for the Partner Center form. The bracketed notes are for you, not for the form.
> Matches extension version 1.6.9.

---

## 1. Single purpose

```
Translates non-target-language messages into the user's chosen language inside the Discord, Telegram Web and Fluxer web chat interfaces, and displays the translation beneath the original message.
```

---

## 2. Description (250–10000 characters)

```
【Paste the whole block below】

Foreign-language messages fly by in Discord, Telegram Web and Fluxer. By the time you switch to a translation tool and back, the conversation has moved on.

This extension puts the translation right where the message is: it detects content that is not in your target language, translates it, and attaches the result as a small "译" block under the original message. The original stays untouched, so nothing interrupts your reading.

■ Three sites supported
· Discord (discord.com)
· Telegram Web (both the K and A interfaces)
· Fluxer (fluxer.app / fluxer.com)

■ What it does
· Automatic translation: new messages are translated as they arrive; channel switches, infinite scroll and edited messages are all followed
· Skips your own language: messages already in the target language are left alone
· Translate the current page on demand, from the popup
· Selection translation: select any text and a small "译" button appears next to it (can be changed to translate on selection)
· Pre-send translation: type in your native language, press Enter, and the message is translated into the target language before sending
· Channel list translation for Discord and Fluxer sidebars
· Adapts to light and dark themes, with readable contrast in both
· In-page settings panel: the draggable character-icon button in the top-right corner (drag it anywhere, the position is remembered) opens the full settings right on the page — a Settings section plus Selection & sending, Network, LLM and other provider groups, all visible without extra clicks; changes apply immediately with no trip to the extension page. Shift-click or right-click to quickly toggle translation instead
· One-click diagnostics when something looks wrong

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

■ Privacy
No servers, no accounts, no analytics. The extension sends only the text that needs translating to the provider you selected, and puts the result back on the page. Settings and translation cache stay in your browser. Choose "browser built-in translation" and the text never leaves your device at all.

■ Getting started
Open any of the supported sites. A round "译" button appears in the bottom-right corner when the extension is active. Check the target language and provider in the options page on first use.

■ Known limitations
· Web only — desktop apps and mobile apps are out of scope
· Translation quality depends on the provider you choose
· Site redesigns may require an extension update to keep the selectors working

This extension is not affiliated with, endorsed by, or sponsored by Discord, Telegram or Fluxer. Names are used only to describe the supported websites.
```

---

## 3. Permission justification

**storage**

```
Stores user preferences (target language, provider, toggles, user-supplied API keys) and a short-lived translation cache to avoid re-requesting the same text. All data stays in the browser's local extension storage; nothing is uploaded to any server.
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
| Extension name | `Discord / Telegram / Fluxer 外语翻译器` |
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

```
No login, no account and no backend are required. To verify:

1. Install the extension and open https://discord.com/login (the page is visible without an account).
   A round "译" button appears in the bottom-right corner, confirming the content script is injected.
2. Open the extension popup: target language, provider, toggles and a "translate current page" button are visible.
3. Click "⚙ 更多设置" at the bottom of the popup to open the options page and switch provider or target language.
4. To verify the translation path: select some English text on any supported site and click the "译" button that appears, or use "translate current page" in the popup.
5. The default provider is "Auto", which tries Google / Tencent / Bing in order. If the review environment cannot reach some of these services, switch the provider to "browser built-in translation" (Chrome/Edge 138+, works offline) or "MyMemory" in the options page to confirm the UI and flow. Provider reachability is an external dependency, not an extension defect.

The extension never modifies user data, never sends messages automatically and never clicks on the user's behalf.
"Pre-send translation" is off by default and only acts on Enter inside the message box after the user enables it.
```
