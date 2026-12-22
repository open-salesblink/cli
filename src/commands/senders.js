import { printData } from "../output.js";
import { validated, validateBody, AnyEnvelope } from "../schemas/validate.js";

import { makeClient, resolveFormat, loadJson, pick, csvArr, requireConfirm } from "./_helpers.js";
import {
  SenderUpdateBody, SenderIdsBody,
  SendersListResponse, SenderMutateResponse, WarmupLinksResponse,
  SenderHealthResponse, SenderWarmupStatsResponse, SenderFetchMessagesResponse,

} from "../schemas/senders.schema.js";


export function registerSendersCommand(program) {
  const cmd = program.command("senders").alias("mailboxes").description("Manage mailboxes (called senders in the API paths)");

  cmd.command("list")
    .description("Get all mailboxes (flat list, not grouped by folder)")
    .usage("[--limit <n>] [--skip <n>] [--search <q>] [--folder <id>] [--filter <string>] [--owned-by <email>]")
    .option("--limit <n>", "Page size", parseInt)
    .option("--skip <n>", "Page number, 0-based (the API skips skip x limit mailboxes)", parseInt)
    .option("--search <q>", "Search by email address or alias")
    .option("--folder <id>", "Mailbox folder UUID filter (a folder created with --type email-sender)")
    .option("--filter <string>", "has-error | connecting | connected | warmup-active | warmup-paused | ready-for-outreach | no-custom-domain")
    .option("--owned-by <email>", "Filter by owner email")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({
        path: "/senders",
        params: {
          limit: opts.limit, skip: opts.skip, search: opts.search,
          folder: opts.folder, filter: opts.filter, owned_by: opts.ownedBy,
        },
      });
      printData(validated(data, SendersListResponse), resolveFormat(program));
    });

  cmd.command("connect-link")
    .description("Get the mailbox connection link")
    .usage("[options]")
    .addHelpText("after", `
The public endpoint returns a magic login link to the mailbox connection page in the SalesBlink web UI.
Needs an API key with the login_link scope.

To view the full API response, append --format json to your command.
`)
    .action(async () => {
      const client = makeClient(program);
      const data = await client.request({ path: "/senders/connect-link" });
      printData(data, resolveFormat(program));
    });

  cmd.command("bulk-connect-link")
    .description("Get the bulk mailbox upload link")
    .usage("[options]")
    .addHelpText("after", `
The public bulk endpoint returns a magic login link to the mailbox connection page in the SalesBlink web UI.
Needs an API key with the login_link scope.

To view the full API response, append --format json to your command.
`)
    .action(async () => {
      const client = makeClient(program);
      const data = await client.request({ path: "/senders/bulk-connect-link" });
      printData(data, resolveFormat(program));
    });

  cmd.command("add-sender")
    .description("Add a new mailbox (SMTP/IMAP) directly")
    .usage("--from-json <path>")
    .requiredOption("--from-json <path>", "JSON file with mailbox details")
    .addHelpText("after", `
The public add-sender endpoint connects a mailbox directly using SMTP/IMAP credentials.

JSON file (--from-json) — minimal example (required fields only):
  {
    "from_email": "example@domain.com",
    "password": "smtp_password",
    "smtp_host": "smtp.domain.com",
    "smtp_port": 465
  }

All supported fields:

  Required:  from_email, password, smtp_host, smtp_port
  Core:      from_name (defaults to "Admin User"), user_name (defaults to from_email)
  IMAP:      imap_host, imap_port, imap_user_name (defaults to from_email),
             imap_password (defaults to password)
  Warmup:    warmup_enabled, auto_ramp_up_enabled, total_warmup_per_day,
             ramp_up_frequency, max_daily_frequency, starting_warmup_frequency,
             warmup_tag, inbox_path, spam_path, pause_cold_emails_when_health_low,
             pause_cold_emails_health_threshold
  Sequence:  sequence_auto_ramp_up_enabled, sequence_initial_daily_frequency,
             sequence_ramp_up_frequency, sequence_max_daily_frequency
  Other:     signature_id, custom_tracking_url, dkim_identifier, reply_to_email

Omit imap_host for an SMTP-only mailbox (no inbox, replies or warmup). With IMAP,
inbox monitoring is always on. The mailbox connects in the background; check
"salesblink senders list" for sendingEnabled: true before using it.

Warmup limits are whole numbers from 1 to 50 per day. A new mailbox starts at
1 a day, adds 1 a day (auto_ramp_up_enabled defaults to true) and stops at 30
(max_daily_frequency). Replies count inside the daily limit.
Sequence limits are whole numbers from 1 to 100,000 (defaults 30, +3, 30).
An account over its plan limit gets a 403 "Mailbox limit reached". Trial
accounts can connect up to 10 mailboxes.

To view the full API response, append --format json to your command.
`)
    .action(async (opts) => {
      const client = makeClient(program);
      const raw = loadJson(opts.fromJson);
      const data = await client.request({ method: "POST", path: "/senders/add-sender", body: raw });
      printData(data, resolveFormat(program));
    });

  cmd.command("add-bulk-senders")
    .description("Upload a CSV file containing multiple mailboxes")
    .usage("--csv-file <path>")
    .requiredOption("--csv-file <path>", "Path to the CSV file")
    .addHelpText("after", `
The public add-bulk-senders endpoint uploads a CSV file to connect multiple mailboxes.
Existing mailboxes (matched by from_email) are updated; new mailboxes are created.
A new mailbox needs its password. A blank cell on an existing mailbox keeps its stored value.
Rows matching a Gmail/Outlook OAuth mailbox are skipped. Leave imap_host empty
for SMTP-only rows; inbox monitoring is only enabled when inbox_enable is true.

CSV columns:

  Required:  from_email, password, smtp_host, smtp_port
  Core:      from_name, user_name
  IMAP:      imap_host, imap_port, imap_user_name, imap_password
  Warmup:    warmup_enabled, warmup_auto_ramp_up_enabled,
             warmup_initial_daily_frequency, warmup_ramp_up_frequency,
             warmup_max_daily_frequency, warmup_tag, inbox_enable,
             inbox_path, spam_path, pause_cold_emails_when_health_low,
             pause_cold_emails_health_threshold
  Sequence:  sequence_auto_ramp_up_enabled, sequence_initial_daily_frequency,
             sequence_ramp_up_frequency, sequence_max_daily_frequency
             (or max_emails_per_day)
  Other:     signature_id, custom_tracking_url, dkim_identifier, reply_to_email

Blank warmup cells use the new-mailbox defaults: 1 a day, +1 a day, maximum 30.
Warmup limits are whole numbers from 1 to 50. An upload that would pass the plan's mailbox limit is rejected.

To view the full API response, append --format json to your command.
`)
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ 
        method: "POST", 
        path: "/senders/add-bulk-senders", 
        files: [{ field: "csvFile", path: opts.csvFile }]
      });
      printData(data, resolveFormat(program));
    });

  cmd.command("update")
    .description("Update a mailbox (warmup, tracking, signature, folder, etc.)")
    .usage("--id <id> [--folder <folder-id>] [--from-json <path>]")
    .requiredOption("--id <id>", "Mailbox ID")
    .option("--folder <folder-id>", "Mailbox folder ID to move the mailbox into (a folder created with --type email-sender). Pass an empty string to remove from folder.")
    .option("--from-json <path>", "Read request body from JSON file (recommended)")
    .addHelpText("after", `
Examples:
  salesblink senders update --id <id> --from-json <path>
  salesblink senders update --id <id> --folder <folder-id>

JSON file (--from-json):
  {
    "warmup_enabled": true,
    "max_daily_frequency": 40,
    "warmup_urls": ["<warmup-link-id>"],
    "warmup_schedule": {
      "enabled": true,
      "timezone": "America/New_York",
      "days": [{ "name": "Monday", "enabled": true, "slots": [{ "fromTime": "09:00", "toTime": "17:00" }] }]
    },
    "signature": "<p>...</p>",
    "folder": "folder_uuid"
  }

Warmup fields:
  warmup_enabled, auto_ramp_up_enabled   true or false. A new DFY mailbox starts with warmup off and
                                         turns it on 48 hours after it first connects; turning
                                         warmup on sooner cancels that automatic start.
  starting_warmup_frequency,
  ramp_up_frequency, max_daily_frequency Whole numbers from 1 to 50 a day. A new mailbox starts at 1,
                                         adds 1 a day and stops at 30. Replies count inside the limit.
  open_rate, spam_protection,
  read_emulation                         Whole numbers from 1 to 100
  warmup_keyword                         The mailbox's warmup tag, a non-empty string of up to 100
                                         characters, for example "blue-river"
  warmup_urls                            Link IDs from "senders warmup-links"
  warmup_templates                       IDs of your email templates (not archived or deleted)
  warmup_schedule                        enabled, timezone, days. Pass null to turn it off.

Changing open_rate, spam_protection, warmup_urls or warmup_templates needs a plan that includes them
(otherwise 403).

warmup_schedule rules: timezone is an IANA name such as "America/New_York" (default UTC; an invalid name
is rejected). Day names are Sunday to Saturday. Each day has at most 4 slots, and slots do not overlap. Slot times are
whole hours ("HH:00"), and toTime can be "24:00". An enabled day needs a slot, and an enabled schedule
needs at least one enabled day.

Sequence and health fields: sequence_auto_ramp_up_enabled, sequence_initial_daily_frequency,
sequence_ramp_up_frequency, sequence_max_daily_frequency (whole numbers from 1 to 100,000),
pause_cold_emails_when_health_low, pause_cold_emails_health_threshold (0 to 100).
Other fields: inbox_enabled, inbox_path, spam_path, signature, reply_to, dkim_identifier,
use_custom_tracking_domain, tracking_domain.

Use the "folder" field to move a mailbox into a mailbox folder, or pass an empty string to remove it
from its current folder. Lists and other assets use general folders and cannot be placed in a mailbox folder.

Note: --from-json accepts the full request body and overrides other flags.
`)
    .action(async (opts) => {
      const client = makeClient(program);
      const raw = opts.fromJson ? loadJson(opts.fromJson) : pick({ folder: opts.folder });
      const body = validateBody(raw, SenderUpdateBody);
      const data = await client.request({ method: "PATCH", path: `/senders/${opts.id}`, body });
      printData(validated(data, SenderMutateResponse), resolveFormat(program));
    });

  cmd.command("warmup-links")
    .description("Get warmup links")
    .usage("[options]")
    .addHelpText("after", `
Note: the API returns all matching warmup links; limit/skip pagination is not supported.

To view the full API response, append --format json to your command.
`)
    .option("--owned-by <email>", "Filter by owner (admin/owner only)")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: "/warmup-links", params: { owned_by: opts.ownedBy } });
      printData(validated(data, WarmupLinksResponse), resolveFormat(program));
    });


  cmd.command("reconnect")
    .description("Reconnect a mailbox")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Mailbox ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ method: "POST", path: `/senders/${opts.id}/reconnect` });
      printData(validated(data, SenderMutateResponse), resolveFormat(program));
    });

  cmd.command("health")
    .description("Get mailbox health and reputation score")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Mailbox ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: `/senders/${opts.id}/health` });
      printData(validated(data, SenderHealthResponse), resolveFormat(program));
    });

  cmd.command("warmup-stats")
    .description("Get mailbox warmup daily stats")
    .usage("--id <id> [--days <n>]")
    .requiredOption("--id <id>", "Mailbox ID")
    .option("--days <n>", "Number of days (max 90)", parseInt)
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: `/senders/${opts.id}/warmup-stats`, params: { days: opts.days } });
      printData(validated(data, SenderWarmupStatsResponse), resolveFormat(program));
    });

  cmd.command("fetch-messages")
    .description("Fetch messages from a mailbox's inbox")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Mailbox ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ method: "POST", path: `/senders/${opts.id}/fetch-messages` });
      printData(validated(data, SenderFetchMessagesResponse), resolveFormat(program));
    });

  cmd.command("fetch-messages-multi")
    .description("Bulk fetch messages across multiple mailboxes")
    .usage("--ids <id1,id2,...> | --from-json <path>")
    .option("--ids <ids>", "Comma-separated mailbox IDs", csvArr)
    .option("--from-json <path>", "JSON file: { ids: [...] }")
    .action(async (opts) => {
      const client = makeClient(program);
      const raw = opts.fromJson ? loadJson(opts.fromJson) : pick({ ids: opts.ids });
      const body = validateBody(raw, SenderIdsBody);
      const data = await client.request({ method: "POST", path: "/senders/multi/fetch-messages", body });
      printData(validated(data, SenderFetchMessagesResponse), resolveFormat(program));
    });


  cmd.command("get")
    .description("Get one mailbox")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Mailbox ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: `/senders/${encodeURIComponent(opts.id)}` });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("usage")
    .description("Show which sequences use a mailbox and what is waiting on it")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Mailbox ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: `/senders/${encodeURIComponent(opts.id)}/usage` });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("domain-health")
    .description("Check the mailbox's domain (SPF, DKIM, DMARC, MX, website, blacklists)")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Mailbox ID")
    .addHelpText("after", `
Runs a live check, which can take a few seconds. It counts against the 10-per-minute PUT/DELETE limit.
`)
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: `/senders/${encodeURIComponent(opts.id)}/domain-health` });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("delete")
    .description("Delete a mailbox")
    .usage("--id <id> --confirm [--force]")
    .requiredOption("--id <id>", "Mailbox ID")
    .option("--confirm", "Required confirmation")
    .option("--force", "Delete even if sequences use the mailbox")
    .addHelpText("after", `
If a sequence uses the mailbox, the API returns 409 IN_USE with the sequence names. Check with
\`salesblink senders usage --id <id>\` first, and add --force only when those sequences can stop using it.
An active done-for-you mailbox can't be deleted here (400 DFY_MAILBOX).
`)
    .action(async (opts) => {
      requireConfirm(opts.confirm, `delete mailbox ${opts.id}`);
      const client = makeClient(program);
      const data = await client.request({ method: "DELETE", path: `/senders/${encodeURIComponent(opts.id)}`, params: { force: opts.force } });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });
}
