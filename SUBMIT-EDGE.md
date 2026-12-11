# 上架 Microsoft Edge 加载项商店

这份文档是操作手册：从零到提交审核，每一步都写清楚了。
配合 `store/listing-zh.md`（表单文案）一起用。

---

## 0. 先说结论：能不能上

能。这个扩展本身是合规的 MV3 扩展，代码层面已经满足商店要求：

| 商店要求 | 现状 |
| --- | --- |
| Manifest V3 | ✅ 一直是 MV3 |
| 不用远程代码（不 eval、不加载远程脚本） | ✅ `pack-store.cjs` 打包时会自动检查，发现就报错 |
| 权限最小化 | ✅ 商店版只申请 `storage`，`downloads` 会在打包时移除 |
| 单一用途 | ✅ 只做「网页聊天消息翻译」 |
| 隐私政策 | ✅ `docs/privacy.html`，需发布成可访问的 URL |
| 图标 / 截图 / 磁贴 | ✅ `tools/make-store-assets.py` + `tools/gen-store-shots.cjs` 生成 |

注册开发者账号是**免费**的（[官方说明](https://learn.microsoft.com/zh-cn/microsoft-edge/extensions/publish/create-dev-account)），
需要的是一个 Microsoft 账号（Outlook / Live / Hotmail 都行）。

---

## 1. 注册开发者账号

1. 打开 <https://partner.microsoft.com/dashboard/microsoftedge/public/login>
2. 用 Microsoft 账号登录 → 按提示注册 **Microsoft Edge 计划**
3. 填写开发者名称（会显示在商店页上，想好再填）、国家/地区
4. 注册完成后，工作区里会出现 **Edge** 卡片

> 注意：注册时填的「开发者名称」和「支持联系人」会公开展示，别填私人信息。

---

## 2. 发布隐私政策（必做，否则审核会被打回）

Partner Center 要求填一个**能打开的**隐私政策 URL。这个仓库用 GitHub Pages 最省事：

1. 仓库 → **Settings** → 左侧 **Pages**
2. **Source** 选 `Deploy from a branch`
3. **Branch** 选 `main`，目录选 `/ (root)`，点 **Save**
4. 等 1–2 分钟，访问下面这个地址确认能打开：

```
https://mrc2333.github.io/discord-web-translator/docs/privacy.html
```

看到页面了就说明好了，把这个 URL 填进 Partner Center 的 **隐私策略 URL**。

> 如果 GitHub Pages 暂时不想开，也可以用任意静态托管（Cloudflare Pages、Vercel、对象存储）放 `docs/privacy.html`，
> 只要 URL 能公开访问、内容是这份隐私政策就行。

---

## 3. 打上架包

```bash
cd discord-translator

# 1) 生成商店图片（只需在图标或文案变动时重跑）
python tools/make-store-assets.py

# 2) 生成 1280x800 截图（需要本机装了 Edge）
node tools/gen-store-shots.cjs

# 3) 打商店版 zip
node tools/pack-store.cjs
```

产物：

```
dist-store/discord-translator-store-1.6.9.zip
store/logo-300.png
store/tile-440x280.png
store/tile-1400x560.png
store/shot-1-discord.png
store/shot-2-telegram.png
store/shot-3-fluxer.png
store/shot-4-options.png
```

`pack-store.cjs` 做的事情，和 GitHub Release 的自托管包不一样：

1. 只打运行时文件（`manifest.json`、`background/`、`content/`、`popup/`、`options/`、`shared/`、`icons/`），
   不带 `test/`、`docs/`、`tools/`、`README`、`.bat`、`update.bat`
2. 把 `shared/build.js` 的 `store` 改成 `true`
   → 扩展内不再检查 GitHub 更新、不再下载 zip、弹窗不显示自更新卡片
3. 从 manifest 移除 `downloads` 权限
4. 从 `host_permissions` 移除 GitHub 域名
5. 自检：MV3、无 `eval` / `new Function` / 远程脚本、引用文件齐全 —— 任一不通过就直接失败

想人工看一眼包里的内容：

```bash
node tools/pack-store.cjs --keep
# 解包目录在 dist-store/discord-translator-store-<ver>/
```

---

## 4. 提交

1. Partner Center → **Edge** → **创建新扩展**
2. 上传 `dist-store/discord-translator-store-1.6.9.zip`
   - 上传后页面会显示包校验结果，报错就按提示改（通常是文件缺失或 manifest 字段问题）
3. **可用性**：可见性选 `Public`，市场保持「所有市场」
4. **属性**：
   - 类别：`Productivity`
   - 网站：`https://github.com/MrC2333/discord-web-translator`
   - 支持联系人：`https://github.com/MrC2333/discord-web-translator/issues`
   - 成人内容：不勾选
5. **隐私**：按 `store/listing-zh.md` 第 1–6 节逐项填写
   - 单一用途说明
   - 权限理由（每个权限一个文本框）
   - 远程代码：选「**否**」
   - 数据使用：只勾「网站内容」，三个认证框全勾
   - 隐私策略 URL：第 2 步拿到的地址
6. **Microsoft Store 一览**：
   - 名称、说明 → `store/listing-zh.md` 第二节
   - 徽标、磁贴、截图 → `store/` 目录下的图
   - 搜索词 → 第七节
7. **认证测试说明** → `store/listing-zh.md` 第八节整段贴进去
8. **提交审核**

审核一般 1–7 个工作日。被拒的话 Partner Center 会给具体原因，常见的是
「权限理由不充分」或「隐私政策 URL 打不开」，按提示补就行，不用重新打包（除非改了代码）。

---

## 5. 上架之后：把商店地址回填进扩展

审核通过后，商店会给你一个详情页 URL，形如：

```
https://microsoftedge.microsoft.com/addons/detail/<扩展ID>
```

把这个 URL 回填，然后重新打包 —— 这样自托管版用户点「检查更新」时也能跳到商店页：

```bash
node tools/pack-store.cjs --store-url "https://microsoftedge.microsoft.com/addons/detail/xxx"
```

`--store-url` 会写进 `shared/build.js` 的 `storeUrl`，商店版弹窗里点「检查更新」就直接打开这个页面。

> 已经上架的版本不需要重新提交就能自动更新，但**回填 storeUrl 这个动作需要重新提一次包**才会生效。
> 所以更省事的做法是：第一次上架时先不填，等拿到 URL 再发 1.8.0。

---

## 6. 以后发版怎么办

商店版和 GitHub 自托管版是**两条独立的更新通道**，互不干扰：

| | 自托管版（GitHub Release zip） | 商店版 |
| --- | --- | --- |
| 更新方式 | `install-autoupdate.bat` 开机自动覆盖 | 浏览器自动更新 |
| 扩展内更新提示 | 有（页面提示条 + 弹窗卡片） | 无（`DXT_BUILD.store` 为 true 时关闭） |
| `downloads` 权限 | 需要 | 不需要 |
| 打包命令 | `tools/update-github.cjs` 打全量包 | `node tools/pack-store.cjs` |

发一版新版本的完整流程：

```bash
# 1) 改版本号（manifest.json / popup.html / service-worker.js 的 ping 版本）
# 2) 跑测试
npm test

# 3) GitHub 自托管版
node tools/update-github.cjs --dir . --repo discord-web-translator --tag v1.6.10 \
  --zip discord-translator-1.6.10.zip --name "v1.6.10 ..." \
  --notes tools/release-notes-v1.6.10.md --message "release: v1.6.10"

# 4) 商店版
node tools/pack-store.cjs
# → 到 Partner Center 上传 dist-store/discord-translator-store-1.6.9.zip
```

> **重要**：manifest 里的 `version` 只能升不能降。商店会拒绝同版本号重复提交，
> 也会拒绝比线上更低的版本号。所以每次提交商店都必须先 bump 版本。

---

## 7. 常见问题

**Q：为什么商店版要把 `downloads` 权限去掉？**
A：商店版用不到它（更新由浏览器负责），少一个权限就少一轮审核问询，也更符合最小权限原则。
`pack-store.cjs` 会自动移除，并在自检里确认移除成功。

**Q：商店版会不会还去请求 GitHub？**
A：不会。`DXT_BUILD.store` 为 true 时，`checkUpdate` 直接返回、内容脚本不排期检查、
弹窗不发起请求，并且打包时已经从 `host_permissions` 移除了 GitHub 域名。

**Q：审核员说翻译没反应怎么办？**
A：多半是审核环境访问不到 Google / 腾讯 / Bing。在认证测试说明里已经写了应对方式：
切换到「浏览器内置翻译」或「MyMemory」。如果反复被卡，可以在提交前把默认翻译源
临时改成 `builtin`，上架后再改回来。

**Q：可以同时上 Chrome 应用商店吗？**
A：可以，`dist-store/` 那个 zip 就是标准 MV3 包，Chrome 商店直接能收。
但 Chrome 商店要交 5 美元注册费，而且 Chrome 的 `Translator` API 版本要求更高（138+），
两个商店的截图尺寸要求也不一样（Chrome 要求 1280×800 或 640×480，和 Edge 一样，可以直接复用）。
