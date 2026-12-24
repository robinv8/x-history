# Creem billing

## Production status

X History Pro costs US$1.99 per month or US$11.99 per year, plus applicable tax. Canceling renewal preserves Pro access through the end of the paid period.

The production Worker generated live checkout links for both plans. The webhook at `https://api.x-history.robinren.me/webhooks/creem` returned HTTP 200 for a signed Creem `subscription.paid` sample and HTTP 401 for an unsigned request. The sample created no subscription.

Creem merchant verification is pending. No live payment or renewal has been processed. Verify payment, entitlement activation and renewal separately after approval.

## Setup

Apply the D1 migrations in order. Use a separate D1 database and webhook secret for each environment. Keep keys inside Worker secrets or an ignored local `.dev.vars` file. Never package keys in the extension.

| Setting | Purpose |
| --- | --- |
| CREEM_MODE | Defaults to `test` when omitted. Only `test` or `live` is valid. |
| CREEM_API_KEY | Test requires `creem_test_` and a suffix. Live requires a production `creem_` key. |
| CREEM_WEBHOOK_SECRET | Secret for this endpoint |
| CREEM_PRODUCT_MONTHLY | Monthly recurring product ID |
| CREEM_PRODUCT_YEARLY | Annual recurring product ID |

The Worker checks the [test key prefix](https://docs.creem.io/integrations/strapi) before outbound requests and rejects inconsistent credentials. In test mode only, an empty API key allows local signed webhook fixtures while disabling checkout and the portal. The webhook secret remains mandatory.

Creem [API object modes](https://docs.creem.io/api-reference/endpoint/create-checkout) map to `test` for test and `prod` for live. Signed events and API responses with conflicting modes, including `sandbox`, are rejected. Events without a mode rely on the environment-specific webhook secret.

Configure the recurring products and their prices in Creem. Keep the logged-in email at checkout. The server checks the billing email before creating a customer portal link. If a payer changed the address, resolve the mismatch with merchant support.

Register `POST /webhooks/creem` on the HTTPS Worker URL for [these Creem events](https://docs.creem.io/code/webhooks).

- `subscription.paid` grants paid time on the first payment and renewals. The checkout redirect grants no access.
- `subscription.active` resumes unexpired paid time. `subscription.scheduled_cancel` and `subscription.past_due` keep access until the paid period ends.
- `subscription.paused`, `subscription.unpaid`, `subscription.canceled` and `subscription.expired` stop access.
- `refund.created` revokes access for the fully refunded transaction. Partial refunds retain access. Refunds do not cancel future billing at Creem. Cancel the subscription separately when needed.

The Worker attaches a random checkout reference to metadata and maps it to the session owner in D1. Only subscription IDs, transaction IDs, checkout references, customer IDs, products and lifecycle state are stored for billing. Creem receives no history entries. The projection uses subscription update times and paid-through dates to handle retries. If webhook delivery fails, inspect the delivery in Creem and resend after fixing the failure.

## Verification

Run `node --test test/billing.test.mjs` from the project root with Node 24. Tests use in-memory SQLite and mocked Creem responses. They never initiate a payment.

Before live use, verify a full Creem test-mode checkout, delivery of `metadata.xh_ref` on subscription events, account status after refresh, portal access, scheduled cancellation and refunds. Keep test and live credentials, subscriptions and database rows separate.

## X History sandbox run, 2026-12-23

The dedicated X History store uses separate monthly (USD 1.99) and annual (USD 14.99) **test** products. Prices are provisional. The two hosted test-card orders used separate synthetic accounts. The local Worker created checkout sessions. Creem generated the signed events and the local D1 database recorded each entitlement. No production products or transactions were used.

| Test | Observed result |
| --- | --- |
| Monthly and annual checkout | Both received subscription.paid and checkout.completed, HTTP 200. Each account became active. |
| Monthly customer portal | Immediate cancellation sent subscription.canceled. Sync returned 403. |
| Annual scheduled cancellation | subscription.scheduled_cancel kept access through period end. The sync handshake succeeded. |
| Annual full test refund | refund.created marked the account refunded. Sync returned 403. |

All seven events were acknowledged. A follow-up poll showed zero pending. These checks used the Creem sandbox and the local Worker with a development email outbox. Production webhook delivery, real mail delivery and passage of a full renewal period remain unverified. Decide whether the live portal should cancel immediately or at period end before launch.

## Repeat the sandbox check

Run these commands from worker/ using Node 24. Keep the offline .dev.vars unchanged. Use a separate ignored .dev.vars.creem with file mode 0600. Supply the fields from .dev.vars.example with a distinct AUTH_SECRET, LOCAL_EMAIL_OUTBOX=1, CREEM_MODE=test, the sandbox key, both sandbox product IDs and the endpoint secret. Set XH_TEST_HOOK to the test store's CLI webhook endpoint ID. Use delivery_mode=cli and subscribe to the events listed above plus checkout.completed. Never copy a credential into this document.

```sh
node prepare-creem-local.mjs
wrangler d1 migrations apply DB --local --config .wrangler/creem-local/wrangler.jsonc
wrangler dev --local --ip 127.0.0.1 --port 8793 --config .wrangler/creem-local/wrangler.jsonc
```

Use the local development extension build described in README.md with a disposable profile. Query the outbox with the same config argument. Use synthetic data only. Confirm the hosted checkout displays its test banner before using a [Creem test card](https://docs.creem.io/getting-started/test-mode). After each change run the following in another terminal from worker/ and then refresh the Pro account status.

```sh
node --env-file=.dev.vars.creem forward-test-events.mjs
```

The forwarder reads [pending signed events](https://docs.creem.io/api-reference/endpoint/list-pending-webhook-events) and sends the original body to the loopback webhook handler. It acknowledges only successful deliveries. No inbound public tunnel is required. The credential used to create the sandbox products and CLI endpoint has test-only management scopes. Use separate narrowly scoped runtime credentials for release.

## Remote staging verification (2026-12-23)

The Cloudflare staging Worker and remote D1 used one disposable QA account with two pre-provisioned sessions. This run did not repeat email verification.

- Free sync returned HTTP 403. A monthly checkout in the Creem sandbox activated Pro through the remote webhook. A duplicate checkout returned HTTP 409.
- Two isolated Chromium profiles passed all sync checks, including explicit consent for future-only and all-history sync, bidirectional merging, likes, deletion and revisits. Cloud erasure preserved local records and blocked stale uploads.
- Immediate cancellation in the Creem customer portal changed both sessions to `canceled`. Sync returned HTTP 403 for both. After logout, account requests returned HTTP 401. Test data was cleaned up.

To repeat the sync checks, build the staging extension and run `node test/fixture/staging-sync.cjs` from the repository root with Playwright and Chromium installed. Supply the disposable account and two distinct sessions as JSON over standard input. The script requires an active QA subscription and an empty cloud library. It erases the test library and closes both profiles, leaving the sessions available for cancellation and logout checks.

### Annual billing and split refunds (2026-12-23)

- A $14.99 annual checkout in the Creem sandbox activated Pro through 2027-12-23 for both staging sessions.
- After migration `0005_partial_refunds.sql`, replaying the original $1.00 sandbox refund twice left both sessions active. The $13.99 balance refund from Creem changed both sessions to `refunded`. Sync returned HTTP 403 for both.
- A signed, simulated renewal with a new transaction ID extended access through 2028-12-23 and restored sync for both sessions. Replaying the renewal, original payment and old refunds left the new entitlement unchanged. An actual automatic charge at the end of an annual term remains unverified.
- Immediate cancellation in the Creem sandbox blocked sync for both sessions with HTTP 403. Scheduled cancellation has only been verified against the local Worker.

Creem can send a null or previous cumulative value in `transaction.refunded_amount`. The Worker totals successful partial refunds by invoice and counts each refund ID once. After applying migration 0005 and deploying the updated Worker, redeliver any earlier partial `refund.created` events so the ledger includes those amounts.
