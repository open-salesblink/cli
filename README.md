# @salesblink/cli

[![npm version](https://img.shields.io/npm/v/@salesblink/cli.svg)](https://www.npmjs.com/package/@salesblink/cli)
[![npm downloads](https://img.shields.io/npm/dm/@salesblink/cli.svg)](https://www.npmjs.com/package/@salesblink/cli)
[![CI](https://github.com/open-salesblink/cli/actions/workflows/ci.yml/badge.svg)](https://github.com/open-salesblink/cli/actions/workflows/ci.yml)
[![GitHub release](https://img.shields.io/github/v/release/open-salesblink/cli)](https://github.com/open-salesblink/cli/releases/latest)
[![node >=20](https://img.shields.io/node/v/@salesblink/cli.svg)](https://www.npmjs.com/package/@salesblink/cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Command-line interface for the [SalesBlink](https://salesblink.io) cold-email outreach platform. Wraps the SalesBlink Public API for use in terminals, scripts, CI/CD pipelines, and AI-assisted workflows.

## Installation

### [npm](https://www.npmjs.com/package/@salesblink/cli) (recommended)

```bash
npm install -g @salesblink/cli
```

### npx (no install)

```bash
npx @salesblink/cli sequences list
```

### Binary download

Standalone binaries for every release are available on [GitHub Releases](https://github.com/open-salesblink/cli/releases/latest):

| Platform | Binary |
|---|---|
| macOS Apple Silicon | `salesblink-macos-arm64` |
| macOS Intel | `salesblink-macos-x64` |
| Linux x64 | `salesblink-linux-x64` |
| Windows x64 | `salesblink-win-x64.exe` |

## Quick Start

```bash
# 1. Set your API key (stored in ~/.salesblink/config.json)
salesblink config set api_key key-xxxxxxxxxxxxxxxx

# 2. List your sequences (campaigns)
salesblink sequences list

# 3. Get sequence stats
salesblink sequences stats --id <sequence-id>

# 4. List leads in a list, export as CSV
salesblink lists leads --id <list-id> --format csv > leads.csv
```

Get your API key at <https://run.salesblink.io/account/integration/api>.

## Authentication

The CLI resolves your API key in this order:

| Priority | Method | Example |
|---|---|---|
| 1 | `--api-key` flag | `salesblink --api-key key-xxx sequences list` |
| 2 | Config file | `salesblink config set api_key key-xxx` |

The config file is stored at `~/.salesblink/config.json` with `0600` permissions.

`config set` saves the key without checking it. Run `salesblink auth verify` to confirm the key works and see which account it belongs to.

> SalesBlink expects the **raw** key in the `Authorization` header (no `Bearer` prefix, no query param) — the CLI handles this for you.

```bash
salesblink config set api_key key-xxxxxxxxxxxxxxxx
salesblink config get api_key
salesblink config clear
```

### API key scopes

An API key can be limited to some scopes, for example `sequences.read` or `senders.write`. A request the key's scopes don't allow fails with HTTP 403 and the message `This API key does not have the "<scope>" scope.` The CLI exits with code 2. Each command needs the scope for its resource, such as `senders.write` for `senders update`. Commands that return a sign-in link (`senders connect-link`, `senders bulk-connect-link`, `auth login-link`, `keys create`, `keys refresh`, `billing` and the `dfy` link commands) need the `login_link` scope. An account with no mailboxes gets a connect link in the `senders list` response only if the key has that scope. Manage keys on the [API keys page](https://run.salesblink.io/account/integration/api).

## Output Formats

The CLI auto-detects the best output format:

- **Table** when stdout is a TTY (interactive terminal)
- **JSON** when stdout is piped

Override with `--format`:

```bash
salesblink sequences list --format json          # JSON (default when piped)
salesblink sequences list | jq '.data[].name'     # pipe to jq
salesblink sequences list --format table          # table (default in terminal)
salesblink sequences list --format csv > seq.csv  # CSV for spreadsheets
```

The standard SalesBlink response envelope `{ success, data, message }` is automatically unwrapped for table/CSV output, so the payload rows are what you see. JSON output always preserves the full envelope.

All data goes to **stdout**, all errors and warnings go to **stderr**.

## Validation

All request bodies and responses are validated with **strict zod schemas** derived from the SalesBlink OpenAPI spec. Invalid bodies are rejected client-side before any network call:

```bash
$ salesblink sequences status --id 123 --status bogus
Error: Invalid request body: status: Invalid enum value. Expected 'ACTIVE' | 'PAUSED' | 'STOPPED' | 'ARCHIVED'...
```

Where the OpenAPI spec does not define a response shape, the CLI validates the `{ success, data, message }` envelope and **passes through** unknown fields (never silently drops them).

## Rate Limits

The SalesBlink API uses tiered rate limiting:

| Tier | Limit | Methods |
|---|---|---|
| General | 30 / min | GET |
| Sensitive | 15 / min | POST, PATCH |
| Restricted | 10 / min | PUT, DELETE |

Pass `--retry` to automatically back off and retry on HTTP 429 with exponential backoff (honors the `Retry-After` header):

```bash
salesblink --retry sequences list
```

## Upgrading to 0.5.0

0.5.0 adds the `webhooks` commands and the newer API endpoints (tasks, reply tags, account usage, mailbox details and more), and the dashboard's "mailbox" naming (`salesblink mailboxes` is an alias of `senders`). A few things behave differently; see [CHANGELOG.md](CHANGELOG.md) for the full list:

- A true/false option with any other value (`--archived flase`) now fails with exit code 1 instead of being ignored.
- `--sort-type asc|desc` is sent upper-case, so `desc` really sorts descending (0.4 sorted ascending).
- `leads add` needs `--from-json`; values in the file win over flags.
- Request bodies are checked against the API's limits before sending (warmup and sequence limits, outcome length, workspace name length, and more).

## Command Reference

Date options accept either a **Unix timestamp in milliseconds** or an **ISO 8601 datetime string** (e.g. `2026-07-22T14:17:00-04:00`); the CLI converts ISO strings to milliseconds before sending. The `webhooks` date options take the same input and send ISO strings.

`--limit` is capped at 100 on list commands (500 on `sequences leads`, `leads sequence-leads`, `analytics lead-stats` and `analytics mailbox-stats`). What `--skip` means depends on the endpoint:

- A **page number** (0-based, so `--skip 1 --limit 50` returns rows 51 to 100) on `lists list`, `sequences list`, `templates list`, `senders list` and `reports list`.
- A **row offset** on `sequences leads`, `leads sequence-leads`, `inbox list`, `inbox-placement list` and `analytics lead-stats` / `mailbox-stats`.
- A **row offset that must be a multiple of `--limit`** (the API answers 400 otherwise) on `lists leads` and `blocklist list`.
- The activity feeds (`sent`, `opens`, `clicks`, `replies`) use `--page` (1-based) and `--per-page` instead.

### config

```
salesblink config set <key> <value>    Set a configuration value (api_key, base_url, format)
salesblink config get <key>            Get a configuration value
salesblink config list                 Show all configuration values
salesblink config clear                Clear all configuration
```

### lists

```
salesblink lists list [--limit N] [--skip N] [--search Q] [--folder ID] [--integration NAME] [--sort-by FIELD] [--sort-type asc|desc]
salesblink lists get --id ID
salesblink lists create --name NAME [--folder F] [--starred] [--verification] [--archive-invalid] [--archive-risky] | --from-json file.json
salesblink lists update --id ID [--name NAME] [--folder ID] [--starred true|false] [--verification true|false] [--archive-invalid true|false] [--archive-risky true|false] [--duplicate-removal true|false] [--duplicate-removal-other-list true|false] [--duplicate-removal-team-list true|false] | --from-json file.json
salesblink lists archive --id ID --archived true|false [--force]
salesblink lists leads --id ID [--limit N] [--skip N] [--search Q] [--archived true|false] [--sequence ID] [--status STATUS] [--updated-since TIME] [--created-since TIME]
```

Archiving a list a sequence uses fails with `409 IN_USE` and the sequence names. Repeat with `--force` after you confirm. Once verification (`--verification`, `--archive-invalid`, `--archive-risky`) is on for a list, it can't be turned off.

### leads

```
salesblink leads find --email user@example.com [--limit N] [--skip N]
salesblink leads get --id ID
salesblink leads update --id ID [--email E] [--first-name N] [--last-name N] [--phone P] [--company C] [--title T] [--starred true|false] | --from-json file.json
salesblink leads move --id ID --list-id LIST_ID
salesblink leads add --list-id ID --from-json contacts.json
salesblink leads remove --list-id ID --email user@example.com | --emails A,B
salesblink leads archive --id ID | --ids ID1,ID2 --archived true|false
salesblink leads activity --email user@example.com
salesblink leads activity-by-id --id ID
salesblink leads unsubscribe --id ID
salesblink leads sequence-leads --id SEQUENCE_ID [--limit N] [--skip N] [--status STATUS]
salesblink leads messages --id SEQUENCE_ID --lead-id LEAD_ID
salesblink leads unsubscribe-from-sequence --id SEQUENCE_ID --lead-id LEAD_ID
```

`leads add`, `leads remove --emails` and `leads archive --ids` take 1 to 500 entries per request. The bulk forms report the ones that were not found. `leads move` fails with `409` if the target list already has the email.

### sequences (campaigns)

```
salesblink sequences list [--limit N] [--skip N] [--search Q] [--status running|paused|draft|completed|needs-attention] [--folder ID] [--send-all] [--sort-by FIELD] [--sort-type asc|desc]
salesblink sequences get --id ID
salesblink sequences create --name N --senders IDS --list-id IDS --from-json steps.json [--paused false] [options]
salesblink sequences update --id ID [--paused true|false] [--from-json update.json] [--force] [options]
salesblink sequences archive --id ID --archived true|false
salesblink sequences clone --id ID
salesblink sequences stats --id ID [--from DATE] [--to DATE] [--sender EMAIL]
salesblink sequences export --id ID [--limit N] [--cursor C | --all] [--output PATH]
salesblink sequences status --id ID --status ACTIVE|PAUSED|STOPPED|ARCHIVED
salesblink sequences leads --id ID [--limit N] [--skip N] [--status STATUS]
salesblink sequences lead-messages --id ID --lead-id LEAD_ID
salesblink sequences unsubscribe-lead --id ID --lead-id LEAD_ID
salesblink sequences step-stats --id ID
salesblink sequences sender-conflicts --id ID
salesblink sequences retry-scheduling --id ID
```

Sending `steps` to a sequence that has branches fails with `409 FLOWCHART_BRANCHED`. `--force` goes ahead and erases the branches. To edit a branching sequence, send its `flowchart` with the `revision` from `sequences get` in `--from-json`.

Create/update options include: scheduling (`--launch-timing-mode`, `--scheduled-at`, `--timezone`), delay windows (`--delay-enabled`, `--delay-from`, `--delay-to`), reply handling (`--stop-when-reply-received`, `--stop-when-reply-received-when`), and outbox approval (`--check-email-before-sending`). Advanced fields are available via `--from-json`. These include out-of-office handling (`stopOnOutOfOffice`, `outOfOfficeWaitDays` 1-90, default 7). The default timezone is UTC.

New sequences are drafts until launched: list them with `salesblink sequences list --status draft`.

Sequences are created `paused: true` by default, and a sequence that was never launched is a draft. Pass `--paused false` during create (or `sequences update --id ID --paused false` later) to schedule contacts and populate the lead count. The API holds emails in the Outbox for approval unless `checkEmailBeforeSending` is `false`; the CLI sets it to `false` when you launch a scheduled sequence and don't say otherwise.

### templates

```
salesblink templates list [--limit N] [--skip N] [--search Q] [--folder ID] [--type TYPE] [--task-type TYPE] [--include-tests] [--sort-by FIELD] [--sort-type asc|desc]
salesblink templates get --id ID
salesblink templates create --name N --subject S --content HTML [--folder F] [--attachments PATH1,PATH2,PATH3] | --from-json t.json
salesblink templates update --id ID [--from-json update.json] [--attachments PATH1,PATH2,PATH3] [--remove-attachments NAME1,NAME2]
salesblink templates archive --id ID --archived true|false [--force]
salesblink templates send-test --id ID --sender-id MAILBOX_ID    # goes to your own address
```

Archiving a template a sequence uses fails with `409 IN_USE` and the sequence names. Repeat with `--force` after you confirm.

### senders (mailboxes)

The dashboard calls them mailboxes, but the API paths and the command are `senders`. `salesblink mailboxes` works as an alias, so `salesblink mailboxes list` and `salesblink senders list` do the same thing.

```
salesblink senders list [--limit N] [--skip N] [--search Q] [--folder ID] [--filter STRING] [--owned-by EMAIL]
salesblink senders connect-link
salesblink senders bulk-connect-link
salesblink senders add-sender --from-json mailbox.json
salesblink senders add-bulk-senders --csv-file mailboxes.csv
salesblink senders update --id ID [--folder FOLDER-ID] [--from-json warmup.json]
salesblink senders reconnect --id ID
salesblink senders health --id ID
salesblink senders warmup-stats --id ID [--days N]
salesblink senders fetch-messages --id ID
salesblink senders fetch-messages-multi --ids ID1,ID2,... | --from-json ids.json
salesblink senders warmup-links [--owned-by EMAIL]
salesblink senders get --id ID
salesblink senders usage --id ID
salesblink senders domain-health --id ID
salesblink senders delete --id ID --confirm [--force]
```

Deleting a mailbox a sequence uses fails with `409 IN_USE` and the sequence names. Repeat with `--force` after you confirm.

Warmup limits are whole numbers from 1 to 50 a day. A new mailbox starts at 1 a day, adds 1 a day and stops at 30, and replies count inside the daily limit. A warmup schedule needs a valid IANA timezone, and an invalid one is rejected. Trial accounts can connect up to 10 mailboxes. `senders update --from-json` accepts warmup settings, including a `warmup_schedule` (days and whole-hour time slots for warmup sends). Run `salesblink senders update --help` for every setting.

### inbox

```
salesblink inbox list [--type draft|scheduled|sent|archived] [--sequence ID] [--search Q] [--date START-END] [--sender MAILBOX_ID] [--limit N] [--skip N]
salesblink inbox thread --message-id ID
salesblink inbox update --message-id ID [--unread true|false] [--outcome TAG]
salesblink inbox reply --message-id ID --content HTML [--content-file PATH] [--cc E] [--bcc E]
salesblink inbox forward --message-id ID [--email E] [--content HTML] [--content-file PATH] [--cc E] [--bcc E]
salesblink inbox cancel --message-id ID [--id REPLY_ID]
salesblink inbox preview --message-id ID --mode reply|forward [--email E] [--cc E] [--bcc E]
```

`inbox preview` shows what would be sent without sending it. `--outcome` takes one of the reply tags: `interested`, `not-interested`, `automatic-response`, `meeting-request`, `out-of-office`, `do-not-contact`, `wrong-person`, `closed`, or a custom tag id from your workspace (`salesblink reply-tags list`, for example `c-pricing-question`). Replies and forwards to a recipient on your blocklist (or who unsubscribed) are refused with `403`, and nothing is sent.

### reply-tags

```
salesblink reply-tags list
salesblink reply-tags create --name NAME --color gray|green|orange|red|blue|yellow --description TEXT
salesblink reply-tags update --id ID [--name NAME] [--color COLOR] [--description TEXT]
salesblink reply-tags delete --id ID --confirm [--force]
```

Only owners and admins can manage reply tags. Deleting a tag a sequence uses fails with `409 IN_USE` unless you add `--force`.

### tasks

```
salesblink tasks list [--status due|upcoming|completed|review] [--sequence ID] [--limit N] [--skip N]
salesblink tasks complete --id ID
salesblink tasks approve --ids ID1,ID2 [--mode schedule|now]
```

`--status review` lists the emails waiting in the Outbox for approval. `tasks approve` approves them, up to 200 per request. AI-personalized emails are skipped (`personalized`): approve those one at a time in the Outbox.

### webhooks (outbound events to your URL)

Send events such as replies, bounces, unsubscribes, booked meetings and mailbox problems to your own HTTPS endpoint as they happen.

```
salesblink webhooks events                                     # event names, groups and presets
salesblink webhooks list [--scope account|user|sequence|agency] [--sequence-id ID] [--user-id ID] [--active true|false] [--limit N] [--skip N]
salesblink webhooks get --id ID
salesblink webhooks create --url https://example.com/hook --events email.replied,email.bounced [--name NAME] [--scope SCOPE] [--sequence-ids IDS] [--folder-id ID] [--user-id ID] [--rate-limit N] [--inactive] [--from-json webhook.json]
salesblink webhooks update --id ID [--name NAME] [--url URL] [--events A,B|*] [--rate-limit N|none] [--from-json PATH]
salesblink webhooks pause --id ID
salesblink webhooks resume --id ID
salesblink webhooks delete --id ID --confirm
salesblink webhooks test --id ID --event email.replied        # exits 1 if your endpoint did not accept it
salesblink webhooks rotate-secret --id ID --confirm
salesblink webhooks deliveries --id ID [--status pending|processing|delivered|failed] [--event NAME] [--lead-email EMAIL]
salesblink webhooks resend --id ID --delivery-id ID --confirm
salesblink webhooks resend-failed --id ID [--since DATE] --confirm
salesblink webhooks replay --id ID [--from DATE] [--to DATE] [--status failed|delivered|all] [--batch-id ID] --confirm
salesblink webhooks stats --id ID [--days 1-7]
salesblink webhooks history --id ID [--limit N] [--skip N]
```

- **Signing secret:** `create` and `rotate-secret` return the webhook's `whsec_...` secret **once**; the API can't show it again. In table output the CLI prints it on its own line (`Signing secret (shown only once, store it now): ...`), in CSV it is the `secret` column, and in JSON it is `data.secret`. Store it in your receiver's secret store. After `rotate-secret` the old secret keeps working for 24 hours, and deliveries carry signatures for both.
- **Scopes:** `webhooks.read` to list and read, `webhooks.write` to change. Creating, resuming, or changing the URL, events, targets, filters, headers or payload options also needs `leads.read` (or `leads.write`), because a webhook sends lead data. Renaming, pausing (`pause`), rate limits and neutral headers need only `webhooks.write`. Without `leads.read`, `deliveries` leaves out payloads and lead emails.
- **Plans:** create, test, rotate-secret, resume, resend, resend-failed and replay, and updates of the URL, events, targets, filters or headers, need a plan with integrations; free and Starter plans get `402 PLAN_UPGRADE_REQUIRED` (exit code 1). Listing, reading, pausing, renaming, rate limits, neutral headers, payload options and deleting work on every plan.
- **Events:** pass names from `webhooks events`, comma-separated, or `*` for all. The API checks them, so new events work without a CLI update.
- **Filters and custom headers** go in `--from-json` (for example `{"filters": {"first_reply_only": true}, "headers": [{"name": "Authorization", "value": "Bearer ..."}]}`). Flags given as well override the file's fields. `update` never sends `scope` from flags; the scope of a webhook can't be changed.
- **Replay:** each call queues up to 1000 deliveries. When more match, the CLI prints the next command to run (with `--batch-id`); `replay` and `resend-failed` share a limit of 1 call a minute per webhook. Webhook dates (`--since`, `--from`, `--to`) take ISO 8601 or Unix milliseconds and are sent as ISO strings. Deliveries, stats and history are kept for 7 days.
- **Limits:** 100 webhooks per workspace, HTTPS URLs only, 5 test events a minute per workspace.

### inbox-placement (deliverability tests)

```
salesblink inbox-placement list [--limit N] [--skip N] [--owned-by EMAIL]
salesblink inbox-placement create --name NAME --mode one-time|recurring --source from-salesblink|from-outside [--content-type custom|sequence|template] [--sender-id ID] [--email-senders PATH] [--subject S] [--body HTML] [--sequence-id ID] [--template-id ID] [--schedule-day 0-6] [--plain-text] [--from-json PATH]
salesblink inbox-placement pause --id ID
salesblink inbox-placement delete --id ID --confirm
```

### blocklist

Emails and domains on the blocklist will not receive outreach. Uses the unsubscribe API behind the scenes.

```
salesblink blocklist list [--limit N] [--skip N] [--search Q] [--type email|domain] [--updated-since TIME] [--created-since TIME]
salesblink blocklist add [--emails A,B] [--domains A,B] | --from-json file.json
salesblink blocklist remove [--emails A,B] | --from-json file.json [--preview]
salesblink blocklist delete --id ID [--preview]
salesblink blocklist delete-all --confirm
salesblink blocklist check --email user@example.com
```

`blocklist add` and `blocklist remove` take up to 500 entries per request. `add` reports how many were added, already existed or were invalid.

### analytics

```
salesblink analytics overall [--from DATE] [--to DATE]
salesblink analytics daily [--from DATE] [--to DATE] [--timezone TZ]
salesblink analytics lead-stats [--from DATE] [--to DATE] [--limit N] [--skip N]
salesblink analytics mailbox-stats [--from DATE] [--to DATE] [--limit N] [--skip N]
```

### activity feeds

```
salesblink sent    list [--per-page N] [--page N] [--sequence-id ID] [--recipient-email E] [--since DATE] [--from DATE] [--to DATE]
salesblink opens   list [...same filters...]
salesblink clicks  list [...same filters...]
salesblink replies list [...same filters...]
```

### reports

```
salesblink reports list [--limit N] [--skip N] [--from DATE] [--to DATE] [--type TYPE] [--sequence ID] [--node ID] [--email EMAIL] [--sender MAILBOX_ID] [--message MSG] [--sort-by FIELD] [--sort-type asc|desc]
```

### folders

```
salesblink folders list [--type all|general|email-sender] [--search Q] [--owned-by EMAIL]
salesblink folders create --name NAME [--type email-sender]
salesblink folders rename --id ID --name NAME
salesblink folders delete --id ID --confirm [--force]
```

`--type email-sender` is a folder for mailboxes. Leave `--type` out to create a general folder for lists, templates and sequences.

### domains / signatures

```
salesblink domains list [--owned-by EMAIL]
salesblink domains search --keyword KW
salesblink signatures list [--owned-by EMAIL]
salesblink signatures create --name NAME --content HTML | --content-file PATH
salesblink signatures update --id ID [--name NAME] [--content HTML | --content-file PATH] [--default true|false]
salesblink signatures delete --id ID --confirm
```

### users

```
salesblink users list
salesblink users get --id ID
salesblink users add --email E [--role client|user|admin|developer] [--url URL]
salesblink users update --id ID [--name N] [--role R] | --from-json u.json
salesblink users remove --id ID --confirm [--force]
salesblink users invites
salesblink users cancel-invite --id ID
```

`users remove` also deletes the member's mailboxes in the workspace, and their API keys for it stop working. It is refused with 400 `DFY_MAILBOX`, even with `--force`, while the member has an active done-for-you mailbox.

### workspaces

```
salesblink workspaces list
salesblink workspaces create --name NAME
salesblink workspaces update --id ID --name NAME
```

Only workspace owners can list, create and update workspaces. Names need at least 4 characters. Free and expired plans can't create workspaces (`402`).

### keys (API keys)

```
salesblink keys list
salesblink keys create                 # returns a login link to the API keys page
salesblink keys refresh --id ID        # returns a login link to the API keys page
salesblink keys delete --id ID --confirm
```

Keys are created and refreshed in the web UI. `keys delete` refuses to delete the key you are using or the last active key.

### auth (OAuth + signup link + login link)

```
salesblink auth google
salesblink auth outlook
salesblink auth signup                 # returns the sign-up page link
salesblink auth verify
salesblink auth login-link [--redirect-url PATH] [--expiry-minutes N]
```

> `google` and `outlook` print the OAuth URL to stdout. The API ignores any custom redirect URL; open the returned URL in a browser to connect the mailbox.

### account

```
salesblink account usage           # plan limits, usage and credits
```

### billing

```
salesblink billing add-card        # returns the add-card login link
salesblink billing remove-card     # returns the remove-card login link
```

### dfy (Done-For-You mailbox orders)

```
salesblink dfy orders
salesblink dfy place-order                                    # returns a login link to the Mailboxes page
salesblink dfy add-mailbox --order-id ID                      # returns a login link to the billing subscriptions page
salesblink dfy cancel-mailbox --order-id ID --mailbox-id ID   # returns a login link to the billing subscriptions page
```

Orders, extra mailboxes and cancellations are handled in the web UI. `place-order`, `add-mailbox` and `cancel-mailbox` print the link that opens the right page.

## `--from-json` pattern

Complex create/update bodies (sequences with steps, mailboxes, bulk imports) are easiest via a JSON file:

```json
// sequence.json
{
  "name": "Q1 Outbound",
  "senders": "mailbox-id-1",
  "lists": ["list-id-1"],
  "steps": [
    { "type": "email", "template_id": "tmpl-id-1" },
    { "type": "delay", "days": 3 }
  ]
}
```

```bash
salesblink sequences create --from-json sequence.json
```

## Usage in Scripts and Cron Jobs

JSON output when piped, stable exit codes, all errors on stderr.

```bash
#!/bin/bash
set -euo pipefail

salesblink config set api_key key-xxxxxxxxxxxxxxxx

salesblink sequences list --format json | jq -r '.data[].id' | while read id; do
  echo "--- $id ---"
  salesblink sequences stats --id "$id" --format json
done
```

Nightly lead export:

```cron
0 2 * * * salesblink lists leads --id LIST_ID --format csv > /data/leads-$(date +\%F).csv
```

## Exit Codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | General error (bad input, validation failure, API error, a `webhooks test` your endpoint did not accept) |
| `2` | Authentication or permission failure (missing or invalid API key, a key without the needed scope, or another 403) |
| `3` | Resource not found (404) |
| `4` | Rate limited (429) — re-run with `--retry` |

## Environment Variables

| Variable | Description |
|---|---|
| `NO_COLOR` | Disable table borders/formatting |

## Requirements

- Node.js 20+ (for npm install)
- No runtime dependencies for standalone binaries

## Development

No build step — the package runs directly from `src/*.js` via native ESM.

```bash
npm install
npm run check          # syntax-check every source file (node --check)
npm test               # unit + end-to-end tests (node:test, no extra dependencies)
node src/index.js --help
```

## Trademark

"SalesBlink" and the SalesBlink logo are trademarks of FUTUREBLINK Inc. The MIT license grants rights to the code only — it does not grant any rights to use the SalesBlink name, logo, or trademarks, except as required for reasonable and customary use in describing the origin of the software.

## License

MIT — see [LICENSE](LICENSE).