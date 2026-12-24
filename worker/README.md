# X History Pro Worker

The 1.5.0 development build uses Cloudflare Workers, D1, Email Service and Creem. Free local history requires no Pro sign-in. User history stays local until a paid user selects a sync scope and confirms it on that device.

## Local development

Use Node 24 and Wrangler 4 (tested with 4.110.0). From the repository root run

```sh
node --test test/*.test.*
node test/fixture/local-build.mjs
cd worker
cp -n .dev.vars.example .dev.vars
```

Fill the blank AUTH_SECRET and CREEM_WEBHOOK_SECRET in the ignored .dev.vars with separate, locally generated random values. Keep LOCAL_EMAIL_OUTBOX=1, CREEM_MODE=test and CREEM_API_KEY blank for offline testing. The local outbox stores plaintext codes **only for development**. Use synthetic email addresses.

```sh
wrangler d1 migrations apply DB --local
wrangler dev --local --ip 127.0.0.1 --port 8793
```

Load `dist/pro-local/` unpacked in a disposable Chrome profile. This build omits the store key and talks to loopback. Its extension ID differs from the released one. Do not upload this folder. Rebuild it after editing the source. Click the toolbar icon to sign in. To read a synthetic login code in a second terminal from worker/ use

```sh
wrangler d1 execute DB --local --command "SELECT email,code FROM dev_outbox"
```

With Playwright on the Node module path and its full Chromium browser installed, run `node test/fixture/pro-smoke.cjs` from the repository root. CHROME_PATH can point at a Chrome for Testing binary. This test uses the local D1 SQLite file, seeds a checkout reference and signs a simulated subscription event with the development secret. It waits for the one-minute OTP cooldown, then checks a second Chrome profile, merging, deletion, export, cloud erase and logout. It does not test delivery to a real mailbox or contact Creem. For provider tests see [BILLING.md](BILLING.md).

## Staging extension

Run `node test/fixture/local-build.mjs --staging` from the repository root. Load `dist/pro-staging/` unpacked in a disposable Chrome profile. This build omits the store key and uses `https://x-history-pro-staging.robin-869.workers.dev`. Only the email address configured in `XH_TEST_RECIPIENT` can sign in. Open the toolbar settings page and enter the code delivered to that mailbox. Use test data only. Never upload this build to the Chrome Web Store.

## Data flow

- The extension worker holds a 30-day bearer session in extension-origin IndexedDB. Account commands are accepted only from src/pro.html. Account changes are serialized. X pages do not receive the session token.
- The extension writes history and pending changes together in chrome.storage.local. An alarm runs about once a minute while sync is active. Requests carry at most 40 edits and responses at most 100 records. Larger histories may need multiple alarm cycles. A manual sync button is available.
- The extension uses the numeric X ID in the sidebar account menu when available. If the ID is missing, it checks that the menu handle matches the profile link and uses the browser’s Cookie Store API to extract the numeric ID from the JavaScript-readable `twid` cookie. It reads no other cookies, never saves or sends the raw cookie value and requires no `cookies` extension permission. The viewer handle stays local. Only the extracted numeric ID identifies the X library in sync requests. Recording and uploads pause when the viewer cannot be identified. A single Pro subscription can sync multiple X accounts with separate consent for each one.
- Migration 0006 adds scoped libraries and history. Apply it before deploying the Worker. Previous records remain in separate legacy tables with no automatic assignment or upload. The old endpoints continue to serve older clients.
- Use `POST /v2/sync`, `POST /v2/export` and `DELETE /v2/cloud` with `X-XH-Account` set to the decimal X account ID. Keep it as a string to avoid rounding. Responses echo `xAccount`. A missing or invalid ID returns 400, as does sending the header to a legacy endpoint. Never retry against legacy routes. Authenticated `GET /cloud` without the header lists the signed-in user's cloud libraries as `{accounts,legacy}`.
- D1 stores the latest row per Pro user, X account and post ID. The sequence number is a cursor. Optimistic version checks prevent concurrent writes from silently overwriting each other. Deletion markers prevent a stale offline upload from restoring a deleted item. Erasing the library invalidates old device epochs. Devices retain their local data.
- Migration 0004 marks a new history entry after deletion. Reopening the post starts a new interaction history. Devices that missed the deletion replace the previous metadata. A per-delete ID distinguishes a retry from a new delete.
- If authentication or payment lapses, this device retains pending deletion identifiers per account. They replay only after explicit re-enablement on the same account and library. Recreating an erased library invalidates those IDs.
- Server access checks run on every sync. An expired account can export or erase before cleanup. The daily cron deletes libraries whose last paid-through date is over 30 days old. Individual deletion markers persist until library deletion. Account and payment records are separate.
- Sync is readable by the service. A browser profile can search across its local X accounts. These filters provide no access control. The authenticated Pro user can access all libraries in their subscription. The X ID selects a library and does not prove X account ownership. Signing out or disabling sync discards queued changes and keeps the local history. Review local records before enabling sync with another email.

## Production and release checks

The Worker at `https://api.x-history.robinren.me` uses `wrangler.production.jsonc` and a dedicated D1 database with migrations 0001 through 0006 applied. Production email sign-in and sign-out passed. See [Creem billing](BILLING.md) for payment checks and pending merchant verification.

Use `wrangler.jsonc` only for local development. Its database ID is a placeholder. Staging uses `wrangler.staging.jsonc`. Keep each environment’s secrets separate and omit `LOCAL_EMAIL_OUTBOX` in production.

1. From `worker/`, run `wrangler deploy --dry-run -c wrangler.production.jsonc` to check the production build locally. Keep the domain consistent across the Worker route, manifest, extension code and privacy disclosures.
2. Check throttling, device restoration, account isolation, deletion, quota recovery and scheduled cleanup on the target environment. Confirm capacity and alerts for failed mail, billing and sync.
3. Complete merchant verification and check live payment and entitlement activation. Publish updated privacy disclosures and prepare reviewer access before distribution.
4. Run `bash store/pack.sh` at the repository root to build the local package. The store upload script and v-prefixed Git tags can trigger publication.

## Temporary store review access

The review inbox is disabled by default. Only one synthetic address matching
`xh-review-<16 lowercase hex digits>@review.invalid` can use it. The Worker
secret `REVIEW_ACCESS` is JSON with `email`, `until` (UTC epoch milliseconds)
and `keyHash` (lowercase SHA-256 hex of a 64-character random hex key as text).
Never put the raw key in Worker configuration, browser URLs, issues or the ZIP.
The operator stores the raw key in a private file outside the release directory.
Use a fresh address and key for every review window. Do not reactivate old sessions.

The reviewer requests a code in the extension and enters the inbox key at
https://api.x-history.robinren.me/review-inbox. The page can display only the
current code for the reserved identity. It never receives customer mail.
The normal OTP attempt limits, one-time consumption and ten-minute deadline apply.
Review access has no billing portal or checkout and no Creem subscription.
Use a clean X test account and synthetic records only. Everyone with access to
the review inbox can read the review account's synced libraries.

At expiry, review access stops even for existing sessions. The regular daily
cron removes the synthetic account and associated data. Leave the expired
configuration in place until cleanup has run and been checked. For early
revocation, move the deadline into the past and wait for cleanup before
removing or replacing the secret. Avoid removing an active secret without
cleanup. Ensure the submission window covers review before sharing credentials.
