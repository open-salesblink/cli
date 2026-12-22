import { printData } from "../output.js";
import { CliError, EXIT_ERROR } from "../client.js";
import { validated, validateBody } from "../schemas/validate.js";
import {
  makeClient, resolveFormat, loadJson, pick, csvArr, boolOpt, requireConfirm, toIsoDate, shellQuote,
} from "./_helpers.js";
import {
  WebhookCreateBody, WebhookUpdateBody, WebhookTestBody, WebhookReplayBody, WebhookResponse, WebhookAnyResponse,
} from "../schemas/webhooks.schema.js";

// Table columns: the generic table picks columns by name and would hide url, events and active.
const WEBHOOK_COLUMNS = ["id", "name", "url", "events", "scope", "active", "disabled_reason"];
const DELIVERY_COLUMNS = ["id", "event", "status", "attempts", "last_status_code", "created_at"];
const TEST_COLUMNS = ["ok", "status_code", "duration_ms", "error"];
const EVENT_COLUMNS = ["event", "group", "label", "description"];
const HISTORY_COLUMNS = ["at", "action", "changes"];

const SCOPE_HELP = `
API key scopes:
  webhooks.read   events, list, get, deliveries, stats, history
  webhooks.write  every other command
  leads.read      also needed (leads.write counts) to create, resume, or change the url, events,
                  targets, filters, headers or payload options, because those can send lead data.
                  Renaming, pausing, rate limits and neutral headers need only webhooks.write.

Plans: create, test, rotate-secret, resume, resend, resend-failed and replay, and updates of the url,
events, targets, filters or headers, need a plan with integrations (free and Starter plans get
402 PLAN_UPGRADE_REQUIRED). Listing, reading, pausing, renaming, rate limits, neutral headers,
payload options and deleting work on every plan.
`;

const path = (id, rest = "") => `/webhooks/${encodeURIComponent(id)}${rest}`;

function rateLimit(v) {
  if (v === undefined) return undefined;
  if (String(v).toLowerCase() === "none") return null;
  if (!/^\d+$/.test(String(v))) throw new CliError(`Invalid --rate-limit "${v}": use a whole number from 1 to 600, or none`, EXIT_ERROR);
  return Number(v);
}

function nullableId(v) {
  if (v === undefined) return undefined;
  return String(v).toLowerCase() === "none" ? null : v;
}

function jsonObject(file) {
  if (!file) return {};
  const raw = loadJson(file);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new CliError(`${file} must contain a JSON object (the request body)`, EXIT_ERROR);
  }
  return raw;
}

/** Body fields shared by create and update, from flags. --from-json supplies the rest; flags win. */
function bodyFromFlags(opts, base) {
  const flags = pick({
    url: opts.url,
    events: csvArr(opts.events),
    name: opts.name,
    sequence_ids: csvArr(opts.sequenceIds),
    folder_id: nullableId(opts.folderId),
    rate_limit_per_min: rateLimit(opts.rateLimit),
    neutral_headers: boolOpt(opts.neutralHeaders),
  });
  const omit = pick({
    omit_reply_text: boolOpt(opts.omitReplyText),
    omit_email_body: boolOpt(opts.omitEmailBody),
    omit_lead_fields: boolOpt(opts.omitLeadFields),
  });
  const body = { ...base, ...flags };
  if (Object.keys(omit).length > 0) {
    const fromFile = base.payload_options && typeof base.payload_options === "object" ? base.payload_options : {};
    body.payload_options = { ...fromFile, ...omit };
  }
  return body;
}

function withoutSecret(data) {
  if (!data || typeof data !== "object" || !data.data || typeof data.data !== "object") return data;
  const { secret, ...rest } = data.data;
  return { ...data, data: rest };
}

/**
 * create and rotate-secret return the signing secret once, and the API can't show it again.
 * The generic table would truncate or drop it, so: json prints the response as is, csv adds a secret
 * column (csv is never truncated), and table prints the rest and then the whole secret on its own line.
 */
function printWithSecret(data, format, columns) {
  const secret = data?.data && typeof data.data === "object" ? data.data.secret : undefined;
  if (format === "json") {
    printData(data, format);
  } else if (format === "csv") {
    printData(data, format, columns ? [...columns, "secret"] : undefined);
  } else {
    printData(withoutSecret(data), format, columns);
    if (typeof secret === "string" && secret) {
      process.stdout.write(`Signing secret (shown only once, store it now): ${secret}\n`);
    }
  }
  if (typeof secret === "string" && secret) {
    process.stderr.write(
      "\nStore the signing secret now, in your receiver's secret store: SalesBlink will not show it again.\n" +
      "Use it to verify the signature header of each delivery. Do not paste it into chats, notes or logs.\n",
    );
  } else {
    process.stderr.write("\nWarning: the response did not include a signing secret. Run with --format json to see the full response.\n");
  }
}

function addBodyOptions(c, { update }) {
  return c
    .option("--url <url>", "Receiver URL (https only, at most 2000 characters, no user:password@)")
    .option("--events <events>", "Comma-separated event names, or * for every event (see: salesblink webhooks events)")
    .option("--name <name>", "Name (at most 80 characters)")
    .option("--sequence-ids <ids>", "Comma-separated sequence IDs (scope sequence; at most 50)")
    .option("--folder-id <id>", update ? "Folder ID (scope sequence), or none to clear it" : "Folder ID: every sequence in the folder (scope sequence)")
    .option("--rate-limit <n>", "Most deliveries a minute, 1 to 600, or none for no limit")
    .option("--neutral-headers <bool>", "Send X-Webhook-* headers instead of X-SalesBlink-* (true/false)")
    .option("--omit-reply-text [bool]", "Leave reply text out of payloads")
    .option("--omit-email-body [bool]", "Leave email bodies out of payloads")
    .option("--omit-lead-fields [bool]", "Send only the lead's id, email, list_id and phone")
    .option("--from-json <path>", "Request body as JSON (filters, headers, ...). Flags given as well override its fields");
}

export function registerWebhooksCommand(program) {
  const cmd = program
    .command("webhooks")
    .description("Outbound webhooks: send events (replies, bounces, meetings, ...) to your own URL")
    .addHelpText("after", SCOPE_HELP);

  cmd.command("events")
    .description("List the event names a webhook can subscribe to, with presets")
    .action(async () => {
      const client = makeClient(program);
      const data = await client.request({ path: "/webhooks/events" });
      printData(validated(data, WebhookAnyResponse), resolveFormat(program), EVENT_COLUMNS);
    });

  cmd.command("list")
    .description("List webhooks")
    .usage("[--scope <scope>] [--sequence-id <id>] [--user-id <id>] [--active <bool>] [--limit <n>] [--skip <n>]")
    .option("--scope <scope>", "account | user | sequence | agency")
    .option("--sequence-id <id>", "Only webhooks for this sequence")
    .option("--user-id <id>", "Only webhooks of this user (scope user)")
    .option("--active <bool>", "Only active (true) or paused/disabled (false) webhooks")
    .option("--limit <n>", "Page size (1 to 100, default 25)", parseInt)
    .option("--skip <n>", "Offset", parseInt)
    .action(async (opts) => {
      const active = boolOpt(opts.active);
      const client = makeClient(program);
      const data = await client.request({
        path: "/webhooks",
        params: {
          scope: opts.scope, sequence_id: opts.sequenceId, user_id: opts.userId,
          active: active === undefined ? undefined : String(active), limit: opts.limit, skip: opts.skip,
        },
      });
      printData(validated(data, WebhookAnyResponse), resolveFormat(program), WEBHOOK_COLUMNS);
    });

  cmd.command("get")
    .description("Get a webhook (the secret and header values are never returned)")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Webhook ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: path(opts.id) });
      printData(validated(data, WebhookResponse), resolveFormat(program), WEBHOOK_COLUMNS);
    });

  addBodyOptions(
    cmd.command("create")
      .description("Create a webhook. Prints its signing secret once")
      .usage("--url <https-url> --events <a,b|*> [--name <name>] [--scope <scope>] [options] | --from-json <path>")
      .option("--scope <scope>", "account (default) | user | sequence | agency. Can't be changed later")
      .option("--user-id <id>", "User whose activity triggers it (scope user)")
      .option("--inactive", "Create it paused"),
    { update: false },
  )
    .addHelpText("after", `
Examples:
  salesblink webhooks create --url https://example.com/hooks/salesblink --events email.replied,email.bounced
  salesblink webhooks create --url https://example.com/hooks/salesblink --events '*' --name "All events"
  salesblink webhooks create --url https://example.com/hooks/salesblink --events email.replied \\
    --scope sequence --sequence-ids <id1>,<id2>
  salesblink webhooks create --from-json webhook.json

JSON file (--from-json), for filters and custom headers:
  {
    "url": "https://example.com/hooks/salesblink",
    "events": ["email.replied", "lead.interested"],
    "filters": { "first_reply_only": true, "list_ids": ["<list id>"] },
    "headers": [{ "name": "Authorization", "value": "Bearer <token>" }]
  }

The response carries the signing secret (whsec_...) once. It is printed on its own line in table
output, in a secret column in csv, and in data.secret in json. Store it right away: the API can't
show it again, and rotate-secret is the only way to get a new one.
Needs webhooks.write and leads.read on the API key, and a plan with integrations.
`)
    .action(async (opts) => {
      const base = jsonObject(opts.fromJson);
      const body = bodyFromFlags(opts, base);
      Object.assign(body, pick({ scope: opts.scope, user_id: opts.userId, active: opts.inactive ? false : undefined }));
      const valid = validateBody(body, WebhookCreateBody);
      const client = makeClient(program);
      const data = await client.request({ method: "POST", path: "/webhooks", body: valid });
      // loose check: the webhook already exists, so a surprise in the response must not hide its secret
      printWithSecret(validated(data, WebhookAnyResponse), resolveFormat(program), WEBHOOK_COLUMNS);
    });

  addBodyOptions(
    cmd.command("update")
      .description("Change a webhook's settings (only the fields you pass)")
      .usage("--id <id> [--name <name>] [--url <url>] [--events <a,b|*>] [options] | --from-json <path>")
      .requiredOption("--id <id>", "Webhook ID"),
    { update: true },
  )
    .addHelpText("after", `
Needs only webhooks.write: --name, --rate-limit, --neutral-headers.
Also needs leads.read (or leads.write): --url, --events, --sequence-ids, --folder-id, the --omit-*
options, and filters or headers from --from-json. All of these except the --omit-* options also need
a plan with integrations.

The scope can't be changed. The CLI never sends it from flags; a "scope" in --from-json is sent as is,
needs leads.read even when unchanged, and a different value is refused (400 SCOPE_IMMUTABLE).
Don't pass the output of "webhooks get" as --from-json: read-only fields such as id and created_at
are refused (400). "headers" replaces the whole list; an item with a name and no value keeps that
header's stored value.

To pause or re-enable a webhook use "webhooks pause" / "webhooks resume".
`)
    .action(async (opts) => {
      const base = jsonObject(opts.fromJson);
      const body = validateBody(bodyFromFlags(opts, base), WebhookUpdateBody);
      const client = makeClient(program);
      const data = await client.request({ method: "PATCH", path: path(opts.id), body });
      printData(validated(data, WebhookResponse), resolveFormat(program), WEBHOOK_COLUMNS);
    });

  cmd.command("pause")
    .description("Stop deliveries to a webhook (keeps it and its settings; needs only webhooks.write)")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Webhook ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ method: "PATCH", path: path(opts.id), body: { active: false } });
      printData(validated(data, WebhookResponse), resolveFormat(program), WEBHOOK_COLUMNS);
    });

  cmd.command("resume")
    .description("Re-enable a paused or auto-disabled webhook (needs leads.read and a plan with integrations)")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Webhook ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ method: "PATCH", path: path(opts.id), body: { active: true } });
      printData(validated(data, WebhookResponse), resolveFormat(program), WEBHOOK_COLUMNS);
    });

  cmd.command("delete")
    .description("Delete a webhook and drop its pending deliveries (to only stop deliveries, use pause)")
    .usage("--id <id> --confirm")
    .requiredOption("--id <id>", "Webhook ID")
    .option("--confirm", "Confirm the deletion")
    .action(async (opts) => {
      requireConfirm(opts.confirm, "delete the webhook");
      const client = makeClient(program);
      const data = await client.request({ method: "DELETE", path: path(opts.id) });
      printData(validated(data, WebhookAnyResponse), resolveFormat(program));
    });

  cmd.command("test")
    .description("Send a sample event to the webhook's URL now. Exits 1 if the endpoint did not accept it")
    .usage("--id <id> --event <event>")
    .requiredOption("--id <id>", "Webhook ID")
    .requiredOption("--event <event>", "Event name whose sample payload is sent (see: salesblink webhooks events)")
    .addHelpText("after", `
Sends the event catalog's sample payload (no real lead data), signed like a real delivery, and waits
for the answer. A 2xx answer clears the webhook's failing state. Limit: 5 tests a minute per workspace.
`)
    .action(async (opts) => {
      const body = validateBody({ event: opts.event }, WebhookTestBody);
      const client = makeClient(program);
      const data = validated(await client.request({ method: "POST", path: path(opts.id, "/test"), body }), WebhookAnyResponse);
      printData(data, resolveFormat(program), TEST_COLUMNS);
      const result = data?.data;
      if (result && typeof result === "object" && result.ok === false) {
        const why = result.status_code ? `it answered HTTP ${result.status_code}` : result.error ? `error: ${result.error}` : "no answer";
        process.stderr.write(`\nThe endpoint did not accept the test event (${why}).\n`);
        process.exitCode = EXIT_ERROR;
      }
    });

  cmd.command("rotate-secret")
    .description("Issue a new signing secret. The old one keeps working for 24 hours")
    .usage("--id <id> --confirm")
    .requiredOption("--id <id>", "Webhook ID")
    .option("--confirm", "Confirm the rotation")
    .addHelpText("after", `
Prints the new secret once (see "webhooks create --help" for where it appears). During the next
24 hours deliveries carry signatures for both secrets; update your receiver before the old one
expires. Another rotation is refused until then (409 ROTATION_IN_PROGRESS).
`)
    .action(async (opts) => {
      requireConfirm(opts.confirm, "rotate the webhook's signing secret");
      const client = makeClient(program);
      const data = await client.request({ method: "POST", path: path(opts.id, "/rotate-secret") });
      printWithSecret(validated(data, WebhookAnyResponse), resolveFormat(program), ["previous_secret_expires_at"]);
    });

  cmd.command("deliveries")
    .description("List a webhook's deliveries from the last 7 days, newest first")
    .usage("--id <id> [--status <status>] [--event <event>] [--lead-email <email>] [--limit <n>] [--skip <n>]")
    .requiredOption("--id <id>", "Webhook ID")
    .option("--status <status>", "pending | processing | delivered | failed")
    .option("--event <event>", "Only this event")
    .option("--lead-email <email>", "Only deliveries about this lead (needs leads.read)")
    .option("--limit <n>", "Page size (1 to 100, default 25)", parseInt)
    .option("--skip <n>", "Offset", parseInt)
    .addHelpText("after", `
Without leads.read on the API key, payloads and lead emails are left out (payload_omitted: true).
Use --format json to see payloads and errors.
`)
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({
        path: path(opts.id, "/deliveries"),
        params: { status: opts.status, event: opts.event, lead_email: opts.leadEmail, limit: opts.limit, skip: opts.skip },
      });
      printData(validated(data, WebhookAnyResponse), resolveFormat(program), DELIVERY_COLUMNS);
    });

  cmd.command("resend")
    .description("Send one delivery again (it carries the original lead data)")
    .usage("--id <id> --delivery-id <id> --confirm")
    .requiredOption("--id <id>", "Webhook ID")
    .requiredOption("--delivery-id <id>", "Delivery ID from webhooks deliveries")
    .option("--confirm", "Confirm sending the delivery's data again")
    .action(async (opts) => {
      requireConfirm(opts.confirm, "send the delivery again");
      const client = makeClient(program);
      const data = await client.request({
        method: "POST",
        path: path(opts.id, `/deliveries/${encodeURIComponent(opts.deliveryId)}/resend`),
      });
      printData(validated(data, WebhookAnyResponse), resolveFormat(program), DELIVERY_COLUMNS);
    });

  cmd.command("resend-failed")
    .description("Queue up to 1000 failed deliveries again, newest first")
    .usage("--id <id> [--since <date>] --confirm")
    .requiredOption("--id <id>", "Webhook ID")
    .option("--since <date>", "Only deliveries created since this date (ISO 8601 or Unix ms)")
    .option("--confirm", "Confirm sending the failed deliveries again")
    .addHelpText("after", `
Shares a limit of 1 call a minute per webhook with replay. The webhook must be active.
`)
    .action(async (opts) => {
      requireConfirm(opts.confirm, "send the failed deliveries again");
      const body = pick({ since: toIsoDate(opts.since, "--since") });
      const client = makeClient(program);
      const data = await client.request({ method: "POST", path: path(opts.id, "/deliveries/resend-failed"), body });
      printData(validated(data, WebhookAnyResponse), resolveFormat(program));
    });

  cmd.command("replay")
    .description("Queue past deliveries again (up to 1000 a call, oldest first)")
    .usage("--id <id> [--from <date>] [--to <date>] [--status <status>] [--batch-id <id>] --confirm")
    .requiredOption("--id <id>", "Webhook ID")
    .option("--from <date>", "Start (ISO 8601 or Unix ms; default and oldest: 7 days ago)")
    .option("--to <date>", "End (ISO 8601 or Unix ms; default: now)")
    .option("--status <status>", "failed (default) | delivered | all")
    .option("--batch-id <id>", "Continue an earlier replay: the batch_id it printed")
    .option("--confirm", "Confirm sending the deliveries again")
    .addHelpText("after", `
When more deliveries match than one call queues, the output says so and prints the command that
queues the next part (same --from/--to/--status, plus --batch-id). Run it after a minute: replay and
resend-failed share a limit of 1 call a minute per webhook. A batch never queues a delivery twice.
Without --from/--to the window is worked out again on each call (the last 7 days up to now).
Pending and in-progress deliveries are never replayed, and the webhook must be active.
`)
    .action(async (opts) => {
      requireConfirm(opts.confirm, "send the deliveries again");
      const body = validateBody(
        pick({
          from: toIsoDate(opts.from, "--from"),
          to: toIsoDate(opts.to, "--to"),
          status: opts.status,
          batch_id: opts.batchId,
        }),
        WebhookReplayBody,
      );
      const client = makeClient(program);
      const data = validated(
        await client.request({ method: "POST", path: path(opts.id, "/deliveries/replay"), body }),
        WebhookAnyResponse,
      );
      printData(data, resolveFormat(program));
      const result = data?.data;
      if (result && typeof result === "object" && result.more && result.batch_id) {
        const next = ["salesblink", "webhooks", "replay", "--id", shellQuote(opts.id)];
        if (body.from) next.push("--from", shellQuote(body.from));
        if (body.to) next.push("--to", shellQuote(body.to));
        if (body.status) next.push("--status", shellQuote(body.status));
        next.push("--batch-id", shellQuote(result.batch_id), "--confirm");
        process.stderr.write(
          `\nMore deliveries match. Wait a minute (1 replay a minute per webhook), then queue the next part:\n  ${next.join(" ")}\n`,
        );
      }
    });

  cmd.command("stats")
    .description("Delivery stats per day (success rate, response time)")
    .usage("--id <id> [--days <n>]")
    .requiredOption("--id <id>", "Webhook ID")
    .option("--days <n>", "Days, today included: 1 to 7 (default 7)")
    .action(async (opts) => {
      let days;
      if (opts.days !== undefined) {
        if (!/^\d+$/.test(String(opts.days)) || Number(opts.days) < 1 || Number(opts.days) > 7) {
          throw new CliError(`Invalid --days "${opts.days}": use a whole number from 1 to 7`, EXIT_ERROR);
        }
        days = Number(opts.days);
      }
      const client = makeClient(program);
      const data = await client.request({ path: path(opts.id, "/stats"), params: { days } });
      printData(validated(data, WebhookAnyResponse), resolveFormat(program));
    });

  cmd.command("history")
    .description("Change history of a webhook, newest first (also for 7 days after it is deleted)")
    .usage("--id <id> [--limit <n>] [--skip <n>]")
    .requiredOption("--id <id>", "Webhook ID")
    .option("--limit <n>", "Page size (1 to 100, default 25)", parseInt)
    .option("--skip <n>", "Offset", parseInt)
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: path(opts.id, "/history"), params: { limit: opts.limit, skip: opts.skip } });
      printData(validated(data, WebhookAnyResponse), resolveFormat(program), HISTORY_COLUMNS);
    });
}
