import { readFileSync } from "node:fs";
import { printData } from "../output.js";
import { CliError, EXIT_ERROR } from "../client.js";
import { validated, validateBody, OkResponseSchema, AnyEnvelope } from "../schemas/validate.js";
import { makeClient, resolveFormat, pick, boolOpt, requireConfirm } from "./_helpers.js";
import {
  FolderCreateBody, SignatureCreateBody, SignatureUpdateBody, FoldersListResponse, FolderCreateResponse,
  DomainsListResponse, DomainsSearchResponse, SignaturesListResponse,
} from "../schemas/org.schema.js";

export function registerFoldersCommand(program) {
  const cmd = program.command("folders").description("Manage folders");

  cmd.command("list")
    .description("Get all folders")
    .usage("[--type <type>] [--search <q>] [--owned-by <email>]")
    .addHelpText("after", `
Filter by folder type:
  --type email-sender  Mailbox folders only
  --type general       General folders (lists, templates, sequences) only
  --type all           All folders (default if omitted)

To view the full API response, append --format json to your command.
`)
    .option("--type <type>", "Folder type filter: all, general, or email-sender (mailbox folders)")
    .option("--search <q>", "Search query")
    .option("--owned-by <email>", "Filter by owner email")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({
        path: "/folders",
        params: { type: opts.type, search: opts.search, owned_by: opts.ownedBy },
      });
      printData(validated(data, FoldersListResponse), resolveFormat(program));
    });

  cmd.command("create")
    .description("Create a folder")
    .usage("--name <name> [--type <type>]")
    .addHelpText("after", `
Required:
  --name <name>    Folder name

Optional:
  --type <type>    Only include "email-sender" when creating a folder for mailboxes.
                   For general folders (lists, templates, sequences), do not include --type.

To view the full API response, append --format json to your command.
`)
    .requiredOption("--name <name>", "Folder name")
    .option("--type <type>", 'Folder type: "email-sender" (a mailbox folder) or omitted for general')
    .action(async (opts) => {
      const client = makeClient(program);
      const body = validateBody(pick({ name: opts.name, type: opts.type }), FolderCreateBody);
      const data = await client.request({ method: "POST", path: "/folders", body });
      printData(validated(data, FolderCreateResponse), resolveFormat(program));
    });

  cmd.command("rename")
    .description("Rename a folder")
    .usage("--id <id> --name <name>")
    .requiredOption("--id <id>", "Folder ID")
    .requiredOption("--name <name>", "New name (up to 100 characters)")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ method: "PATCH", path: `/folders/${encodeURIComponent(opts.id)}`, body: { name: opts.name } });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("delete")
    .description("Delete a folder")
    .usage("--id <id> --confirm [--force]")
    .requiredOption("--id <id>", "Folder ID")
    .option("--confirm", "Required confirmation")
    .option("--force", "Delete even if sequences use the mailbox folder")
    .addHelpText("after", `
If a sequence uses a mailbox folder, the API returns 409 IN_USE with the sequence names.
Add --force only when those sequences can stop using it.
`)
    .action(async (opts) => {
      requireConfirm(opts.confirm, `delete folder ${opts.id}`);
      const client = makeClient(program);
      const data = await client.request({ method: "DELETE", path: `/folders/${encodeURIComponent(opts.id)}`, params: { force: opts.force } });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });
}

export function registerDomainsCommand(program) {
  const cmd = program.command("domains").description("Custom tracking domains");

  cmd.command("list")
    .description("Get custom domains")
    .usage("[options]")
    .addHelpText("after", `
Note: the API returns all matching domains; limit/skip pagination is not supported.

To view the full API response, append --format json to your command.
`)
    .option("--owned-by <email>", "Filter by owner (admin/owner only)")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: "/domains", params: { owned_by: opts.ownedBy } });
      printData(validated(data, DomainsListResponse), resolveFormat(program));
    });

  cmd.command("search")
    .description("Search available domains")
    .usage("--keyword <kw>")
    .addHelpText("after", `
Required:
  --keyword <kw>   Keyword to search

To view the full API response, append --format json to your command.
`)
    .requiredOption("--keyword <kw>", "Keyword to search")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: "/domains/search", params: { keyword: opts.keyword } });
      printData(validated(data, DomainsSearchResponse), resolveFormat(program));
    });
}

/** Signature HTML from --content or --content-file (not both). */
function signatureContent(opts) {
  if (opts.content !== undefined && opts.contentFile) throw new CliError("Use either --content or --content-file, not both", EXIT_ERROR);
  if (!opts.contentFile) return opts.content;
  try {
    return readFileSync(opts.contentFile, "utf8");
  } catch (err) {
    throw new CliError(`Failed to read ${opts.contentFile}: ${err.message}`, EXIT_ERROR);
  }
}

export function registerSignaturesCommand(program) {
  const cmd = program.command("signatures").description("Email signatures");
  cmd.command("list")
    .description("Get email signatures")
    .usage("[options]")
    .addHelpText("after", `
Note: the API returns all matching signatures; limit/skip pagination is not supported.

To view the full API response, append --format json to your command.
`)
    .option("--owned-by <email>", "Filter by owner (admin/owner only)")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ path: "/signatures", params: { owned_by: opts.ownedBy } });
      printData(validated(data, SignaturesListResponse), resolveFormat(program));
    });

  cmd.command("create")
    .description("Create an HTML signature")
    .usage("--name <name> --content <html> | --content-file <path>")
    .requiredOption("--name <name>", "Signature name (up to 200 characters)")
    .option("--content <html>", "Signature HTML (up to 100 KB)")
    .option("--content-file <path>", "Read the HTML from this file")
    .action(async (opts) => {
      const body = validateBody(pick({ name: opts.name, content: signatureContent(opts) }), SignatureCreateBody);
      const client = makeClient(program);
      const data = await client.request({ method: "POST", path: "/signatures", body });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("update")
    .description("Change the name, HTML or default flag of a signature")
    .usage("--id <id> [--name <name>] [--content <html> | --content-file <path>] [--default <bool>]")
    .requiredOption("--id <id>", "Signature ID")
    .option("--name <name>", "New name")
    .option("--content <html>", "Signature HTML (up to 100 KB)")
    .option("--content-file <path>", "Read the HTML from this file")
    .option("--default <bool>", "true makes this the default signature")
    .action(async (opts) => {
      const body = validateBody(pick({ name: opts.name, content: signatureContent(opts), default: boolOpt(opts.default) }), SignatureUpdateBody);
      const client = makeClient(program);
      const data = await client.request({ method: "PATCH", path: `/signatures/${encodeURIComponent(opts.id)}`, body });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("delete")
    .description("Delete a signature")
    .usage("--id <id> --confirm")
    .requiredOption("--id <id>", "Signature ID")
    .option("--confirm", "Required confirmation")
    .action(async (opts) => {
      requireConfirm(opts.confirm, `delete signature ${opts.id}`);
      const client = makeClient(program);
      const data = await client.request({ method: "DELETE", path: `/signatures/${encodeURIComponent(opts.id)}` });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });
}
