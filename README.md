# Avatcado for Zapier

<img src="https://www.avatcado.com/logo-512.png" width="64" height="64" alt="" />

[![CI](https://github.com/avatcado/avatcado-zapier/actions/workflows/ci.yml/badge.svg)](https://github.com/avatcado/avatcado-zapier/actions/workflows/ci.yml)
[![Node.js 22](https://img.shields.io/badge/Node.js-22-43853d)](https://docs.zapier.com/integrations/build-cli/overview)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Check VAT, GST and EORI registrations from a form, CRM or spreadsheet. Route missing registry answers to a follow-up list, look up a country's standard rate and alert an operator to failed webhook deliveries.

**Availability**
This guide covers local development and private Zapier installations. There is no public Zapier listing yet. The [offline example](examples/supplier-review.js) runs without an Avatcado key or a Zapier account. Hosted use requires access to a registered version through its owner. This repository is a Zapier CLI application. There is no separate npm connector to install.

[Avatcado](https://www.avatcado.com) · [Get an API key](https://www.avatcado.com/dashboard/keys) · [API documentation](https://docs.avatcado.com) · [Node SDK](https://github.com/avatcado/avatcado-node) · [Release history](CHANGELOG.md)

## Build your first Zap

Once your workspace has access to a hosted version, start with a test connection.

1. Choose a trigger such as a new spreadsheet row. Add a column named **VAT number** and enter `DE111111111` in a sample row.
2. Choose **Avatcado** and **Check VAT or GST Number**. Connect using a test key from [API Keys](https://www.avatcado.com/dashboard/keys). Give the connection a short name such as **Finance NL**. The account test reads tax rates and labels this connection **Finance NL (Test)**. It consumes no monthly validation quota. Burst limits still apply.
3. Map the spreadsheet column to **VAT or GST Number**. Leave the requester and cache settings blank and keep **Include Company Details** off.
4. Test the step. Expect `outcome = registered`, `valid = true`, `simulated = true` and `source = test`. Repeat with the numbers below before connecting a destination.
5. Add a filter that keeps test results out of production. Create separate paths for a completed answer, a correction and a recheck. Keep the Zap off until the owner has reviewed the fields, destination and plan. Switching to a live connection can consume quota and create real task history.

| Test input | Outcome | Suggested next step |
| --- | --- | --- |
| `DE111111111` | `registered` | Match the supplier's identity to your records |
| `DE000000000` | `unregistered` | Ask the supplier to confirm its registration |
| `DE123` | `malformed` | Check the prefix, number and requester |
| `DE999999999` | `pending` | Hold the row for a later check |
| `DE555555555` | `review` | Inspect the stale result and wait for fresh evidence |
| `RO555555555` | `review` | Inspect the national register and source status on an eligible plan |

Use a test key for these examples. An unsupported country or invalid checksum may also produce `malformed`. A missing company name can be a disclosure choice. A registered number alone cannot establish supplier identity, tax treatment or a right to an exemption.

## Available steps

| Zapier step | What to map | What you receive |
| --- | --- | --- |
| **Check VAT or GST Number** | One number with country prefix | Normalized number on success, registry answer, provenance and optional consultation number |
| **Check EORI Number** | One EORI number such as `NL111111111` | Customs registration answer and availability of trader details |
| **Check VAT or GST Numbers** | Between 1 and 50 line items, each with a number | Ordered results with one-based `position` and counts for each outcome. Requires Pro or Business |
| **Find VAT or GST Rate** | Pick a country or map a two-letter code such as `NL` | Standard percentage, additional rate line items, currency and update time |
| **Find Webhook Delivery** | Select a recent attempt or map a delivery UUID | Event, delivery status, response code, attempt number, duration and time. Requires webhook access |
| **Updated VAT or GST Rate** | Optionally restrict to one country code | A polling trigger for each rate record revision |
| **Failed Webhook Delivery** | An account with webhook access | A polling trigger for each new failed attempt |

The two searches return an empty list for a confirmed missing record. Authentication, permission and service failures stop the search. An additional hidden poll supplies the recent delivery dropdown.

### Choose how to handle evidence

Branch on `outcome`. Treat `valid` as the registry's answer when present. For review results the original answer may still be true or false. A malformed number or an interrupted lookup has no registry answer.

- Require `simulated = false` before acting on a validation. A test account can still read rate records and account delivery history. Use an isolated account when testing those features.
- Check `source`, `source_status`, `stale`, `cached` and `cached_at`. An ordinary cached result can be `registered` or `unregistered`. For fresh evidence choose **Allow Cached Results** set to **No** and require `source_status = live`. Stale, degraded, fallback or incomplete data goes to `review`. The app also checks that the account mode and registry match the requested country. A cached decision requires a valid cache timestamp and permission to use the cache.
- To request a consultation reference, map your own **Requester VAT Number**. This changes the API defaults for cache and national fallback to off. Explicit **Yes** opts back in. Only store `consultation_number` if returned. National fallback answers do not carry a consultation reference.
- **Include Company Details** defaults to **No**. Turn it on only if the workflow needs the published name and address. The `company_available` flag works either way.
- For `pending`, record the source row ID and `request_id` where available. Respect `retry_after_seconds` and cap any rechecks in your own workflow. This step performs a synchronous lookup. It never schedules a job or callback.

### Reconcile a sheet

Pass four line items to **Check VAT or GST Numbers** using `DE111111111`, `DE000000000`, `DE999999999` and `DE111111111` with a test key. The duplicate keeps its position. The third row is pending. Every line item includes `simulated` so a loop can apply the test filter to each row. Send each result through a loop using `position` to match the original row, then delay or review only unresolved rows. A network failure affecting the whole batch leaves each row pending. A rejected request stops the step. The app also stops if returned identifiers fail to match the requested rows in order. Check the original sheet before repeating the entire batch.

### Monitor rates and deliveries

Use **Updated VAT or GST Rate** with a country code to create a review task for your finance team. `standard_rate = 21` means 21 percent. This trigger identifies a record by country and update timestamp. A record refresh may leave the percentage unchanged. Compare the rate against your previous value if you only want price changes.

Use **Failed Webhook Delivery** to alert an operator, then pass the delivery ID to **Find Webhook Delivery** for investigation. The trigger reads up to two pages of 50 failed attempts per poll, newest first. It stops on an inconsistent page or failed request. A burst of more than 100 failures between polls can leave a gap. Use your delivery history to reconcile gaps. Attempts are distinct from source jobs. No Zapier step creates, changes, tests or replays a webhook. The trigger reads stored status and accepts no inbound webhook.

To find an older attempt, choose **Load more** in the delivery dropdown. Zapier stores the next page number and delivery ID for that Zap. Reload the dropdown if the cursor expires or the page order changes. You can also map a known UUID directly.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Reconnect prompt | Check that the selected key is active and belongs to the intended account |
| Plan or permission error | Confirm the selected account has access to batch validation or webhook history |
| Burst limit | Space out calls. An explicit short burst refusal can ask Zapier to retry after a delay |
| Monthly allowance exhausted | Review account usage before repeating checks |
| No company fields | Check disclosure settings and whether the register supplied details |
| Repeated pending results | Pause downstream decisions, inspect source availability and retain the request ID for support |
| No trigger event | Check your polling interval, connection and optional country filter. Existing items may already be deduplicated |

The connector uses one SDK attempt per call. The connection test has an eight-second budget. Other calls have a fifteen-second budget shared across pages. Only a structured burst refusal can ask Zapier to retry. An absent delay defaults to five seconds. A malformed delay or one longer than ten minutes stops the step. Zapier may separately retry tasks according to your account settings. Repeating live checks can consume additional quota.

## Run locally

Use Node.js 22, npm, Git, a POSIX shell, tar and unzip. The [Zapier CLI](https://docs.zapier.com/integrations/build-cli/overview) and platform core are pinned together at 19.4.0. No global installation is needed. The dependency list targets [@avatcado/node](https://www.npmjs.com/package/@avatcado/node) `^0.10.0`. Until that release is approved, use a reviewed source commit or a digest-verified development tarball. The previous registry build lacks required functionality.

```sh
export AVATCADO_NODE_REVISION='<reviewed 40-character public commit>'
sh scripts/check.sh "$PWD/dist"
```

The output directory must be new. The script installs dependencies into temporary directories and reports the path of a fully installed consumer. From that directory run the following commands.

```sh
npm run example
npm test
node consumer.js
```

The example runs a simulated supplier review with a mixed batch. The platform tests exercise the real Zapier handler with synthetic responses. The installed consumer checks 53 SDK cases, five signed callback samples with tampering and freshness controls, and 34 native executions from the same responses. See [Contributing](CONTRIBUTING.md) for SDK verification, offline operation and the local broker.

## Security and releases

Use the password field of a Zapier connection for the key. Keep it out of mapped inputs, labels, screenshots and logs. Review task history retention and connected app permissions. Identifiers and mapped outputs can persist in Zap History. The app uses a fixed HTTPS origin, blocks redirected requests and disables platform HTTP tracing of SDK traffic. See the [security policy](SECURITY.md).

CI builds both ZIPs with the platform CLI, tests their fresh installations and records SHA-256 digests. One `avatcado-zapier-pair-<version>.zip` preserves both original files. Keep this archive intact for candidate verification. Extract the two inner ZIPs only when the authorized release process asks for the original CLI files. Publication requires independent staging, a verified registry SDK, Zapier's online checks and owner authorization. See the [release checklist](docs/release.md).

[MIT](LICENSE) covers the connector code. Dependency licenses and the [Zapier Platform Agreement](https://zapier.com/platform/tos) apply separately.
