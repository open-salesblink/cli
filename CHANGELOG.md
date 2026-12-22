# Changelog

## 0.5.0

### Added

- **`webhooks` command group** for outbound webhooks: `events`, `list`, `get`, `create`, `update`, `pause`, `resume`, `delete`, `test`, `rotate-secret`, `deliveries`, `resend`, `resend-failed`, `replay`, `stats` and `history`.
  - `create` and `rotate-secret` print the one-time `whsec_...` signing secret in full: on its own line after the table, in a `secret` column in CSV, and as `data.secret` in JSON.
  - `delete`, `rotate-secret`, `resend`, `resend-failed` and `replay` need `--confirm`.
  - `test` exits 1 when your endpoint did not accept the sample event.
  - `replay` queues one batch per call and prints the command for the next batch (`--batch-id`).
  - Webhooks need a plan with integrations for create, test, rotate-secret, resume, resend, resend-failed, replay and updates of the URL, events, targets, filters or headers (free and Starter plans get `402 PLAN_UPGRADE_REQUIRED`).
  - Creating, resuming or retargeting a webhook needs `leads.read` (or `leads.write`) as well as `webhooks.write` on the API key. A 403 for that adds a hint after `Forbidden (403): ...`.
- New commands:
  - `tasks list|complete|approve`
  - `reply-tags list|create|update|delete`
  - `account usage`
  - `folders rename|delete`
  - `inbox preview|cancel`
  - `leads find|get`
  - `senders get|usage|domain-health|delete`
  - `sequences step-stats|sender-conflicts|retry-scheduling`
  - `signatures create|update|delete`
  - `templates send-test`
  - `users invites|cancel-invite|remove`
- New options:
  - `sequences export --cursor` and `--all`
  - `sequences update --force`
  - `leads remove --emails`
  - `leads archive --ids`
  - `lists create --verify-at-send`
  - `--created-since` / `--updated-since` on `blocklist list` and `lists leads`
- `salesblink mailboxes` is an alias of `senders`, and help text uses the dashboard's "mailbox" naming.

### Changed (check your scripts)

- **True/false options are strict.** A value other than true/false/yes/no/1/0 (for example `--archived flase`) now exits 1 with `Invalid value "flase": use true or false`. 0.4 silently ignored it, so the API's default applied.
- **`--sort-type` is sent upper-case** (`ASC`/`DESC`) on lists, templates, sequences and activity commands. 0.4 sent `desc`, which the API treated as ascending, so the output order of `--sort-type desc` changes.
- **`leads add` needs `--from-json`.** `--list-id` is now optional when the file has a `list_id`, and values in the file win over flags. 0.4 accepted `leads add --list-id X` alone and sent an empty contact list.
- **`leads remove` and `leads archive`** take exactly one of `--email`/`--emails` and `--id`/`--ids`.
- **Request bodies are checked before sending**, mirroring the server's limits:
  - warmup limits 1–50 and rates 1–100;
  - warmup schedule days and timezone;
  - sequence limits up to 100,000 and health threshold 0–100;
  - up to 500 contacts per request;
  - workspace names of at least 4 characters;
  - reply outcomes of at most 42 characters.

  A few checks are stricter than the server: a delay must be more than 0 days, and an out-of-range value copied unchanged from an old record is refused.
- The 409 `IN_USE` hint now covers every command that can return it (archive, mailbox, folder and reply-tag deletes, user removal) and still asks you to confirm before using `--force`.
- The User-Agent is `salesblink-cli/0.5.0`. It was stuck at `salesblink-cli/0.1.0`.

### Fixed

- Activity, analytics and report date options accept Unix milliseconds given as digits (`1700000000000`), as their help always said. A value made only of digits is now always read as milliseconds, so write a year-only date as `2026-01-01`, not `2026`.
- `sequences export --all` stops, and saves nothing, if the API repeats a page cursor or after 1000 pages, instead of looping forever. The next-page hint quotes the cursor for the shell.
- `npm run check` works on Windows.

Unchanged:
- the JSON output shape;
- the config file location and format;
- exit codes;
- error messages for 401 / 403 / 404 / 429.
