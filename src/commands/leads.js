import { printData } from "../output.js";
import { validated, validateBody, OkResponseSchema, AnyEnvelope } from "../schemas/validate.js";
import { makeClient, resolveFormat, loadJson, pick, boolOpt, csvArr } from "./_helpers.js";
import { CliError, EXIT_ERROR } from "../client.js";
import {
  LeadUpdateBody, LeadMoveBody, ContactsAddBody, ContactsRemoveBody, ContactsArchiveBulkBody, ArchiveBody,
  LeadGetResponse, ContactsMutateResponse,
} from "../schemas/lists.schema.js";
import {
  LeadActivityResponse, LeadSequenceMessagesResponse, LeadUnsubscribeResponse,
} from "../schemas/leads.schema.js";

export function registerLeadsCommand(program) {
  const cmd = program.command("leads").description("Manage leads and contacts");

  cmd.command("find")
    .description("Find a lead by email across the lists you can see")
    .usage("--email <email> [--limit <n>] [--skip <n>]")
    .requiredOption("--email <email>", "Lead email")
    .option("--limit <n>", "Page size (default and maximum 100)", parseInt)
    .option("--skip <n>", "Offset", parseInt)
    .addHelpText("after", `
The same person in several lists returns one entry per list, each with its status in every sequence.
`)
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: "/leads", params: { email: opts.email, limit: opts.limit, skip: opts.skip } });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("get")
    .description("Get a lead by ID, with its list and its status in each sequence")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Lead ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: `/leads/${encodeURIComponent(opts.id)}` });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("update")
    .description("Update a lead")
    .usage("--id <id> [--email <email>] [--first-name <name>] [--last-name <name>] [--phone <phone>] [--company <company>] [--title <title>] [--starred <bool>] | --from-json <path>")
    .requiredOption("--id <id>", "Lead/contact ID")
    .option("--email <email>", "Email")
    .option("--first-name <name>", "First name")
    .option("--last-name <name>", "Last name")
    .option("--phone <phone>", "Phone")
    .option("--company <company>", "Company")
    .option("--title <title>", "Title")
    .option("--starred <bool>", "Mark or unmark the lead as starred (true/false)")
    .option("--from-json <path>", "Read request body from JSON file")
    .addHelpText("after", `\nExamples:\n  salesblink leads update --id <id> --email <email>\n  salesblink leads update --id <id> --starred true\n  salesblink leads update --id <id> --from-json <path>\n\nJSON file (--from-json):\n  {\n    "email": "string",\n    "first_name": "string",\n    "last_name": "string",\n    "phone": "string",\n    "company_name": "string",\n    "job_title": "string",\n    "starred": true\n  }\n\nAll field names must be snake_case; requests with other casings are rejected by the API.\nUse the dedicated \`starred\` boolean to mark/unmark a lead; it is a contact setting, not a data field/column.\nUse \`salesblink leads archive --id <id> --archived <bool>\` to archive/unarchive a contact.\nChanging the email to one another lead in the same list already has returns 409.\n\nNote: --from-json accepts the full request body and overrides other flags.\n`)
    .action(async (opts) => {
      const client = makeClient(program);
      const raw = opts.fromJson
        ? loadJson(opts.fromJson)
        : pick({
            email: opts.email, first_name: opts.firstName, last_name: opts.lastName,
            phone: opts.phone, company_name: opts.company, job_title: opts.title,
            starred: boolOpt(opts.starred),
          });
      const body = validateBody(raw, LeadUpdateBody);
      const data = await client.request({ method: "PATCH", path: `/leads/${opts.id}`, body });
      printData(validated(data, LeadGetResponse), resolveFormat(program));
    });

  cmd.command("move")
    .description("Move a lead to another list")
    .usage("--id <id> --list-id <id>")
    .requiredOption("--id <id>", "Lead/contact ID")
    .requiredOption("--list-id <id>", "Target list ID")
    .addHelpText("after", `
The lead is flagged for the target list's verification settings and scheduled like a lead that
entered that list. It returns 409 if the target list already has a lead with the same email, and
400 if the lead is already in that list.
`)
    .action(async (opts) => {
      const client = makeClient(program);
      const body = validateBody({ list_id: opts.listId }, LeadMoveBody);
      const data = await client.request({ method: "PUT", path: `/leads/${opts.id}/move`, body });
      printData(validated(data, OkResponseSchema), resolveFormat(program));
    });

  cmd.command("add")
    .description("Add leads/contacts to a list")
    .usage("--from-json <path> [--list-id <id>] [--remove-duplicates]")
    .option("--list-id <id>", "List ID, used when the JSON file has no list_id")
    .option("--remove-duplicates", "Remove duplicates, used when the JSON file has no remove_duplicates")
    .option("--from-json <path>", "JSON file: { list_id, contacts: [...] } (required: the contacts come from it)")
    .addHelpText("after", `\nExamples:\n  salesblink leads add --from-json <path>\n  salesblink leads add --from-json <path> --list-id <id> --remove-duplicates\n\nJSON file (--from-json):\n  {\n    "list_id": "string",\n    "remove_duplicates": true,\n    "contacts": [\n      {\n        "email": "string",\n        "first_name": "string",\n        "last_name": "string",\n        "starred": true\n      }\n    ]\n  }\n\nAll contact field names must be snake_case (e.g. email, first_name, company_name, lead_score); requests with other casings are rejected by the API.\nUse the dedicated \`starred\` boolean on each contact to mark/unmark it as starred; it is a contact setting and is NOT added as a list column.\nSend 1 to 500 contacts per request. An email that is already in the list updates that lead.\nOptional: "source" (csv_upload, crm_import, lead_database, form_signup, existing_customer or event_attendee) and "source_reference" (up to 500 characters) record where the leads came from.\n\nNote: values in the --from-json file win over --list-id and --remove-duplicates.\n`)
    .action(async (opts) => {
      if (!opts.fromJson) throw new CliError("leads add needs --from-json <path> with the contacts to add", EXIT_ERROR);
      const client = makeClient(program);
      const raw = { ...pick({ list_id: opts.listId, remove_duplicates: opts.removeDuplicates }), ...loadJson(opts.fromJson) };
      const body = validateBody(raw, ContactsAddBody);
      const data = await client.request({ method: "POST", path: "/contacts", body });
      printData(validated(data, ContactsMutateResponse), resolveFormat(program));
    });

  cmd.command("remove")
    .description("Remove one or more leads from a list by email")
    .usage("--list-id <id> --email <email> | --emails <a,b>")
    .requiredOption("--list-id <id>", "List ID")
    .option("--email <email>", "Lead email")
    .option("--emails <emails>", "Comma-separated lead emails (1 to 500)")
    .action(async (opts) => {
      if (!opts.email === !opts.emails) throw new CliError("Pass either --email or --emails", EXIT_ERROR);
      const client = makeClient(program);
      const body = validateBody(pick({ list_id: opts.listId, email: opts.email, emails: csvArr(opts.emails) }), ContactsRemoveBody);
      const data = await client.request({ method: "POST", path: "/contacts/remove", body });
      printData(validated(data, ContactsMutateResponse), resolveFormat(program));
    });

  cmd.command("archive")
    .description("Archive or unarchive one or more contacts")
    .usage("--id <id> | --ids <a,b> --archived <bool>")
    .option("--id <id>", "Contact ID")
    .option("--ids <ids>", "Comma-separated contact IDs (1 to 500)")
    .requiredOption("--archived <bool>", "true to archive, false to unarchive")
    .action(async (opts) => {
      if (!opts.id === !opts.ids) throw new CliError("Pass either --id or --ids", EXIT_ERROR);
      const client = makeClient(program);
      if (opts.ids) {
        const bulk = validateBody({ ids: csvArr(opts.ids), archived: boolOpt(opts.archived) }, ContactsArchiveBulkBody);
        const result = await client.request({ method: "PUT", path: "/contacts/archive", body: bulk });
        return printData(validated(result, AnyEnvelope), resolveFormat(program));
      }
      const body = validateBody({ archived: boolOpt(opts.archived) }, ArchiveBody);
      const data = await client.request({ method: "PUT", path: `/contacts/${opts.id}/archive`, body });
      printData(validated(data, OkResponseSchema), resolveFormat(program));
    });

  cmd.command("activity")
    .description("Get lead activity by email")
    .usage("--email <email>")
    .requiredOption("--email <email>", "Lead email")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: "/leads/activity", params: { email: opts.email } });
      printData(validated(data, LeadActivityResponse), resolveFormat(program));
    });

  cmd.command("activity-by-id")
    .description("Get activity for a lead by ID")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Lead ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: `/leads/${opts.id}/activity` });
      printData(validated(data, LeadActivityResponse), resolveFormat(program));
    });

  cmd.command("unsubscribe")
    .description("Globally unsubscribe a lead")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Lead ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ method: "POST", path: `/leads/${opts.id}/unsubscribe` });
      printData(validated(data, LeadUnsubscribeResponse), resolveFormat(program));
    });

  cmd.command("sequence-leads")
    .description("List leads in a sequence")
    .usage("--id <id> [--limit <n>] [--skip <n>] [--status <status>]")
    .requiredOption("--id <id>", "Sequence ID")
    .option("--limit <n>", "Page size", parseInt)
    .option("--skip <n>", "Offset", parseInt)
    .option("--status <status>", "Filter by lead status: not_contacted, contacted, opened, clicked, replied, bounced, unsubscribed. not_contacted/contacted are evaluated on the lead's first-outreach task; the rest match engagement on any step of the sequence")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({
        path: `/sequences/${opts.id}/leads`,
        params: { limit: opts.limit, skip: opts.skip, status: opts.status },
      });
      printData(validated(data, LeadActivityResponse), resolveFormat(program));
    });

  cmd.command("messages")
    .description("Get message history for a lead in a sequence")
    .usage("--id <id> --lead-id <leadId>")
    .requiredOption("--id <id>", "Sequence ID")
    .requiredOption("--lead-id <leadId>", "Lead ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: `/sequences/${opts.id}/leads/${opts.leadId}/messages` });
      printData(validated(data, LeadSequenceMessagesResponse), resolveFormat(program));
    });

  cmd.command("unsubscribe-from-sequence")
    .description("Unsubscribe a lead from a sequence")
    .usage("--id <id> --lead-id <leadId>")
    .requiredOption("--id <id>", "Sequence ID")
    .requiredOption("--lead-id <leadId>", "Lead ID")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({
        method: "POST",
        path: `/sequences/${opts.id}/leads/${opts.leadId}/unsubscribe`,
      });
      printData(validated(data, LeadUnsubscribeResponse), resolveFormat(program));
    });
}
