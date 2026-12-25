# X History

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/jijknbffmnjebeklhmmfldhgkefgcdoo)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-lightgrey.svg)](manifest.json)

Chrome / Edge extension that adds a **Local History** entry to the X (Twitter) sidebar — distinct from X’s own History tab (bookmarks, likes, videos, articles).

It keeps a **local-first** history of posts you care about — detail pages you open, plus likes, reposts, replies, bookmarks, and careful timeline reads — with search. Free local history needs no X History sign-in. Uploading history requires a Pro subscription and explicit consent.

**Website:** https://x-history.robinren.me · **Privacy:** https://x-history.robinren.me/privacy.html

Hosted on **GitHub Pages** (`docs/`) with custom domain via Cloudflare DNS.

## Features

- Sidebar **Local History** item (matches X home / icon-rail layouts; sits next to X’s History/Bookmarks)
- Records:
  - Post **detail** pages you open
  - **Like / repost / reply / bookmark** from the timeline
  - **Careful reads** (stable focus ~3s+; not every scroll-by)
- Search, avatars, relative time, source badges & filters
- Multi-language UI (follows page / browser when possible)
- `chrome.storage.local` — no fixed item count. If storage fills up, existing entries stay intact and the panel prompts you to free space
- No X official API, no analytics SDK

Filter by local visit date, exact @handle, photo or video, and source. Older entries gain media labels when revisited. Results load 50 at a time.

## Multiple X accounts

The extension uses the numeric X ID in the sidebar account menu when available. If the ID is missing, it checks that the menu handle matches the profile link and uses the browser’s Cookie Store API to extract the numeric ID from the JavaScript-readable `twid` cookie. It reads no other cookies, never saves or sends the raw cookie value and requires no `cookies` extension permission.

Local History follows the current account automatically. Switch accounts in X itself. Open the filters beside the search box to search all accounts or view the legacy archive. Reset filters to return to the current account. Pro settings still let you manage each account’s sync separately. Recording and uploads pause when the extension cannot identify the active X account.

When you upgrade from 1.3.1, earlier records stay in the unassigned legacy archive. Local History shows a banner with the count so you can view those posts or explicitly move them into the current account. They are never silently assigned, even if only one X account is seen, because the old library was shared across every account in the browser profile. Anyone using this browser profile can search all accounts. Use separate browser profiles for privacy on shared computers.

## Pro

Open **Pro** in Local History. The toolbar icon opens Local History. Sign in with an email code, then choose a monthly or yearly Creem subscription. After Pro is active, cloud sync turns on for the current X account unless you turn it off on this device. Legacy archive records stay local until you explicitly move them into an account. The service uses Cloudflare Workers, D1 and Email Service. See [Worker setup](worker/README.md) and [billing configuration](worker/BILLING.md). Use a separate browser profile and test data. The production API is deployed. Creem merchant verification is pending for the US$1.99 monthly and US$11.99 yearly plans, plus applicable tax.

- One Pro subscription covers multiple X accounts. Each account has its own history and a Cloud sync On/Off toggle. If a different Pro email signs in on a browser that still has local history from a previous Pro user, X History asks before merging that local history. If you move legacy posts into an account whose sync is already on, those posts are queued for the next upload.
- The service processes the selected X account’s numeric ID, post IDs, authors, text excerpts, media types, timestamps and interaction tags. It reconstructs post links. No media files or avatar URLs are uploaded. Sync uses HTTPS and is **not end-to-end encrypted**.
- The new `alarms` permission schedules background sync. Host permission for `https://api.x-history.robinren.me/*` allows account, billing and sync requests. The extension stores its login session in IndexedDB.
- Deletions of synced entries propagate across devices for the same X account. Disabling sync or signing out retains local and cloud copies. Review local history before switching accounts. **Erase cloud history** stops sync for the selected library and preserves local copies. It does not cancel billing. Manage renewal separately in Creem.
- Export cloud data as JSON before the scheduled cleanup following 30 days without renewal after the paid period ends. Local history stays available.

## Local AI search

In **Local History**, enter keywords or describe a post in English or Chinese. Keyword matches appear first. After a 300 ms pause, local search adds related posts to the same list. Press Enter to skip the delay. Handles, post IDs and links use keyword search only. Search follows the current X account and respects advanced filters. Clearing the query restores the previous category and date groups. No subscription or sign-in is required.

The bundled [multilingual MiniLM model](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2) runs on the CPU in a dedicated WebAssembly worker. It adds up to 50 related posts using saved text excerpts (normally the first 160 characters). It cannot inspect images, videos or text missing from the excerpt. The first query indexes local history in batches. Large libraries take longer. Clear the search box to stop inference. Subsequent queries reuse vectors in memory until you clear the search box, leave history or switch accounts or scopes.

No search request, history or vector leaves the device through this feature. Selecting a result opens X. Previously authorized Pro sync is independent.

## Install (development)

From a fresh clone, run `node scripts/prepare-semantic.mjs` once before loading the extension. This downloads pinned model and runtime assets (about 151 MiB unpacked) with curl and tar, then patches the Transformers.js bundle so ONNX WASM loads only from packaged files. They are excluded from Git. Verify them offline with `node scripts/prepare-semantic.mjs --check`. No runtime download or cloud fallback is used.

For an isolated test with synthetic records, run `node test/fixture/local-build.mjs` then `node test/fixture/semantic-smoke.cjs` with Playwright and a full Chromium binary (set `CHROME_PATH` if necessary).

1. Chrome → `chrome://extensions` → Developer mode  
2. **Load unpacked** → select this repo root  
3. Open [x.com](https://x.com) and hard-refresh  

## Install (store)

Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/jijknbffmnjebeklhmmfldhgkefgcdoo).

## Updates and history

History lives in `chrome.storage.local` for this extension’s Chrome Web Store ID (`jijknbffmnjebeklhmmfldhgkefgcdoo`). Chrome keeps that data when it **updates** the same ID (store → store).

`manifest.json` includes the store public `key`, so **Load unpacked** uses that same ID. Installing from the store on top of an unpacked build is an in-place update — history stays. **Do not uninstall** first when moving from unpacked to the store: uninstall still deletes storage (Chrome’s behavior).

## Package / publish

```bash
chmod +x store/pack.sh store/publish.sh
./store/pack.sh          # → dist/x-history-<version>.zip
python3 store/release.py check  # verify the offline ZIP against the source
python3 store/release.py live   # read-only production checks, no upload
```

Store materials:

- [store/PUBLISH.md](store/PUBLISH.md) — release checklist
- [store/AUTOMATE.md](store/AUTOMATE.md) — API auto-release  
- [store/LISTING.md](store/LISTING.md) — copy for the developer dashboard  
- [store/privacy.html](store/privacy.html) — privacy policy (host publicly for the store)

## Project layout

```
x-history/
├── manifest.json
├── icons/
├── src/
│   ├── background.js    # SPA navigation bridge
│   ├── page-hook.js     # MAIN-world history hooks
│   ├── storage.js       # local CRUD + sources
│   ├── content.js       # UI, focus, capture
│   ├── content.css
│   ├── cloud.js         # Pro session, billing and sync
│   └── pro.*            # extension settings page
├── worker/              # Cloudflare API and D1 migrations
├── docs/                # GitHub Pages landing
├── store/               # listing, pack, privacy
├── LICENSE
└── README.md
```

## Open source

MIT — see [LICENSE](LICENSE). Issues and PRs welcome once the repo is on GitHub.

Enable **GitHub Pages** → branch `main` → `/docs`, custom domain `x-history.robinren.me` (see `docs/CNAME`).

## Notes

- Web only (not the official mobile apps)
- X has a native **History** tab (bookmarks / likes / videos / articles). This extension is a **browsing history** of posts you opened or engaged with, stored locally by default
- X layout changes may temporarily break the sidebar inject
- Does not call the X API

## Version

**1.5.2**
