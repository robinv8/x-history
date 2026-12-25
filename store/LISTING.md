# X History 1.5.2 商店文案候选

更新[现有项目](https://chromewebstore.google.com/detail/jijknbffmnjebeklhmmfldhgkefgcdoo)，ID 为 `jijknbffmnjebeklhmmfldhgkefgcdoo`。本文供提审准备，不表示已发布。提交前按 [PUBLISH.md](PUBLISH.md) 核实生产服务、结账条款、公开链接和免付费审核路径。

## Store listing

| 字段 | 内容 |
|---|---|
| 名称（manifest） | X History |
| 简短说明（manifest） | Local history for X: posts you open, like, repost, or carefully read. Local by default. Optional Pro sync. |
| 类别建议 | Productivity |
| 默认语言 | English，附简体中文文案 |
| 付费 | 免费安装，提供可选的月付或年付 Pro 订阅 |
| Website | https://x-history.robinren.me |
| Support URL | https://github.com/robinv8/x-history/issues |
| Privacy policy URL | https://x-history.robinren.me/privacy.html |

中文简短说明建议（当前包使用英文 manifest）

找回你在 X 看过或互动过的帖子。免费使用本地历史和 AI 搜索，可选购 Pro 跨设备同步。

## Detailed description · English

```
Remember what a post was about, but not the exact words? X History adds Local History to the X (Twitter) web sidebar. Open posts as usual, then search your saved history by keyword or describe what you remember.

FREE ON THIS DEVICE
• Save posts you open, like, repost, reply to or bookmark. A stable pause on a timeline post can also count as a careful read.
• Keyword matches appear first. A built-in AI model can add up to 50 related posts from saved text excerpts. Try English or Chinese. Handles starting with @, numeric IDs and post links use keyword search only.
• AI search runs on your device without an X History account. Its model is included in the extension, so installation is larger and the first search may take longer. Search does not send queries or vectors to our service.
• Browse by interaction, or filter by date, author, photo or video. Open a result to revisit it on X. Delete individual entries or clear the current account’s unfiltered history. If local storage fills up, remove entries to resume recording.

MULTIPLE X ACCOUNTS
• History follows the active X account. If the sidebar lacks an ID, the extension checks the profile handle and reads the numeric ID from the JavaScript-readable twid cookie. It does not store or transmit the raw cookie. Recording pauses if the account cannot be identified.
• Open filters to search across accounts or view the separate archive of older, unassigned records. These records are not automatically uploaded. Anyone sharing your browser profile can view its histories. Use separate profiles for privacy.

OPTIONAL PAID PRO
• Open Pro from the toolbar or Local History. Sign in by email code. Pro costs US$1.99 per month or US$11.99 per year before applicable taxes. Creem handles recurring payments. Cancel renewal to keep access through the paid period. Review price and renewal terms at checkout. Manage renewal through the billing portal in Pro.
• Signing in or paying does not start sync. One subscription supports multiple X accounts. Enable each account on each device separately. Upload new activity only (including revisits) or include existing history. Both options download the selected account’s cloud history. Keep X open with the same account across X tabs for sync.
• Sync sends the numeric X account ID, post IDs, authors, excerpts, media labels, timestamps and actions over HTTPS to our Cloudflare service. No media files or avatar URLs are uploaded. Sync is not end-to-end encrypted. Anyone signed in to the same Pro account can access its cloud libraries.
• Deleting synced posts affects other linked devices. Signing out keeps local history. Export JSON or erase a cloud library in Pro. Erasing it keeps local copies and does not cancel billing. If you do not renew, cloud history is scheduled for deletion 30 days after the paid period ends.

Works on x.com and twitter.com in the browser. X layout changes can affect recording. The extension contains no third-party analytics or advertising.
```

## 详细说明 · 简体中文

```
只记得大意，想不起原文？X History 在 X（Twitter）网页版侧栏添加「本地历史」。照常浏览帖子，之后就能用关键词或一段描述找回看过的内容。

免费本地功能
• 记录打开、点赞、转发、回复或收藏过的帖子。在时间线上稳定停留阅读的帖子也可能被记录。
• 先显示关键词命中，再由内置 AI 根据已保存的文字摘要补充最多 50 条相关帖子。支持中英文描述。以 @ 开头的用户名、纯数字 ID 和帖子链接仅做关键词匹配。
• 无需注册 X History 账号。模型随扩展安装，安装包较大，首次搜索可能需要一些时间。搜索在本机完成，不会向我们的服务发送搜索词或向量。
• 可按互动类型浏览，或按日期、作者、图片和视频筛选。点击结果可回到 X 原帖。支持逐条删除，取消筛选并清空搜索框后可清空当前账号的历史。存储空间满时，删除部分记录即可继续记录。

多账号
• 历史自动跟随当前 X 账号。侧栏缺少数字 ID 时，扩展会核对个人资料用户名，从网页 JavaScript 可读取的 twid Cookie 中提取数字 ID，不保存或发送 Cookie 原值。账号不明确时暂停记录。
• 打开筛选可搜索全部账号，或查看归属不明的旧记录归档。旧记录不会自动上传。共用同一浏览器配置的人都能查看这些历史，建议分开使用浏览器配置。

可选付费 Pro
• 从浏览器工具栏或本地历史打开 Pro，用邮箱验证码登录。Pro 月付 US$1.99，年付 US$11.99，适用税费另计。Creem 处理订阅付款，取消续费后权益保留至已付周期结束。购买前请在结账页确认价格与续费条款，可从 Pro 打开账单门户管理续费。
• 登录或付款不会自动开启同步。一份订阅支持多个 X 账号，每台设备按账号单独开启。可只上传今后的活动（含重访旧帖），也可包含已有历史。两者都会下载所选账号的云端历史。同步时请保持 X 网页打开，并确保各 X 标签页使用相同账号。
• 同步通过 HTTPS 向我们的 Cloudflare 服务发送 X 数字账号 ID、帖子 ID、作者、摘要、媒体标签、时间与互动类型，不上传媒体文件或头像网址。同步未采用端到端加密。登录同一 Pro 账号的人可访问该账号下的各云端历史库。
• 删除已同步的帖子会影响其他同步设备。退出登录会保留本地记录。可在 Pro 中导出 JSON 或删除云端历史库。删除云端历史库会保留本地副本，不会取消订阅。未续费时，付费期结束满 30 天后定时清理云端历史。

适用于浏览器中的 x.com 和 twitter.com。X 网页改版可能影响记录。扩展不含第三方统计或广告。
```

## Single purpose

Help users find posts they viewed or interacted with on X through searchable local history and optional paid backup and cross-device sync.

## Permission justification

| Permission | English justification |
|---|---|
| storage | Save account-specific post history, account labels, preferences and pending sync changes in chrome.storage.local so users can search, revisit and delete entries. |
| webNavigation | Detect top-level navigation, including single-page route changes, to record post opens and keep Local History in sync with X. The worker ignores unrelated navigation and does not save a general browsing log. |
| alarms | Refresh the Pro badge at subscription expiry and schedule periodic synchronization of pending changes for users who opt in. |
| offscreen | Host a dedicated worker in an offscreen extension document for local semantic search without opening a tab. The bundled model and WebAssembly runtime compare queries with saved excerpts on the device. |
| https://x.com/* and https://twitter.com/* | Add Local History, detect the active X account, and read visible post metadata and interactions. If the sidebar lacks an ID, verify the handle against the profile link and use the Cookie Store API to extract the numeric ID from twid. No raw cookie is saved or sent. No cookies permission is requested. |
| https://api.x-history.robinren.me/* | Access our Cloudflare API for email authentication, subscription status, Creem checkout and billing portal links, opt-in sync, export and cloud deletion. |

## Privacy practices

- **User data use** — Yes. Web history (post IDs, links and visit times), website content (authors, excerpts, media labels and local avatar URLs), user activity (actions and reading signals), personally identifiable information (email, numeric X ID and local label), authentication information (email code and session) and financial/payment information (purchase, subscription and refund metadata). Creem hosts payment entry. The extension does not collect card numbers.
- **Off-device processing** — Yes. Cloudflare handles Pro email, session, billing and library requests. Creem receives checkout and billing data, never post history. Only explicit sync consent uploads history. Account-scoped export and erase requests identify the library by X ID. The browser may fetch displayed avatars from X image hosts.
- **Remote code** — No. The ZIP contains the model, tokenizer, JavaScript and WebAssembly runtime. The extension CSP permits wasm-unsafe-eval for the packaged runtime. No remote inference or runtime code download. Creem checkout opens externally.
- **Data use certification** — No sales, unrelated use or transfers, advertising, creditworthiness or lending decisions. No third-party analytics in the extension. Optional homepage analytics are separate.

## Store review note

```
Use a fresh browser profile signed in to a test X account. Avoid private data. Visit several posts, then open Local History from the X sidebar. Search by keyword and description. Clear the query, open filters, and try account scope or the archive if present. Switch accounts on X to check isolation. Free features need no Pro account.

For paid features, follow the private reviewer access instructions supplied with this submission. No purchase is required for review. Open the extension toolbar icon and request a code for the supplied reviewer address. Visit https://api.x-history.robinren.me/review-inbox and enter the private inbox key from Test instructions. Enter the six-digit code in the extension within ten minutes. Confirm Pro is active and sync is off. If needed, wait 60 seconds before requesting a new code. Keep X open on one account. Enable sync for that account using test posts only. Repeat on another profile with the same X and Pro accounts. Verify restoration, deletion and JSON export. Erase only the test cloud library and confirm the local copy remains. Sign out on both profiles. The review account has no checkout or subscription management.
```

仅在免付费审核路径已实测且随提交附上私密说明后使用以上审核备注。不要在公开文案或仓库中写入凭据。
