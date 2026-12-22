import { test } from "node:test";
import assert from "node:assert/strict";
import { validated, validateBody, Envelope, OkResponseSchema } from "../src/schemas/validate.js";
import { ListCreateBody, ContactsAddBody } from "../src/schemas/lists.schema.js";
import { SequenceStatusBody, SequenceCreateBody, SequenceUpdateBody } from "../src/schemas/sequences.schema.js";
import { SenderUpdateBody } from "../src/schemas/senders.schema.js";
import { InboxUpdateBody, REPLY_TAGS } from "../src/schemas/inbox.schema.js";
import { WorkspaceCreateBody } from "../src/schemas/admin.schema.js";
import { TemplateCreateBody } from "../src/schemas/templates.schema.js";
import { ArchiveBody } from "../src/schemas/lists.schema.js";
import { CliError } from "../src/client.js";
import { z } from "zod";

test("validateBody rejects missing required fields before any network call", () => {
  assert.throws(() => validateBody({}, ListCreateBody), (err) =>
    err instanceof CliError && /Invalid request body/.test(err.message) && /name/.test(err.message));
});

test("validateBody rejects invalid enum values", () => {
  assert.throws(() => validateBody({ status: "BOGUS" }, SequenceStatusBody), (err) =>
    err instanceof CliError && /Invalid enum value/.test(err.message));
  assert.deepEqual(validateBody({ status: "ACTIVE" }, SequenceStatusBody), { status: "ACTIVE" });
});

test("validated rejects malformed API responses", () => {
  const schema = Envelope(z.array(z.object({ id: z.string() })));
  assert.throws(() => validated({ success: true, data: [{ id: 123 }] }, schema), (err) =>
    err instanceof CliError && /Response validation failed/.test(err.message));
});

test("envelope passes through unknown fields (never silently drops them)", () => {
  const parsed = validated(
    { success: true, data: [], brand_new_field: { nested: true } },
    Envelope(z.array(z.unknown())),
  );
  assert.deepEqual(parsed.brand_new_field, { nested: true });
});

test("OkResponseSchema tolerates any extra fields", () => {
  const parsed = validated({ success: true, message: "done", extra: [1, 2] }, OkResponseSchema);
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.extra, [1, 2]);
});

test("ContactsAddBody keeps snake_case contact fields", () => {
  const body = validateBody(
    { list_id: "l1", contacts: [{ email: "a@b.co", first_name: "Ada", company_name: "Acme" }] },
    ContactsAddBody,
  );
  const contact = body.contacts[0];
  assert.equal(contact.email, "a@b.co");
  assert.equal(contact.first_name, "Ada");
  assert.equal(contact.company_name, "Acme");
});

test("ContactsAddBody requires an email on every contact", () => {
  assert.throws(
    () => validateBody({ list_id: "l1", contacts: [{ first_name: "NoEmail" }] }, ContactsAddBody),
    /Each contact must have an email field/,
  );
});

test("outOfOfficeWaitDays must be 1-90", () => {
  assert.doesNotThrow(() => validateBody({ stopOnOutOfOffice: false, outOfOfficeWaitDays: 7 }, SequenceUpdateBody));
  assert.throws(() => validateBody({ outOfOfficeWaitDays: 0 }, SequenceUpdateBody), CliError);
  assert.throws(() => validateBody({ outOfOfficeWaitDays: 91 }, SequenceUpdateBody), CliError);
});

test("senders update accepts a warmup_schedule and null to switch it off", () => {
  const schedule = {
    enabled: true,
    timezone: "America/New_York",
    days: [{ name: "Monday", enabled: true, slots: [{ fromTime: "09:00", toTime: "17:00" }] }],
  };
  assert.deepEqual(validateBody({ warmup_schedule: schedule }, SenderUpdateBody).warmup_schedule, schedule);
  assert.equal(validateBody({ warmup_schedule: null }, SenderUpdateBody).warmup_schedule, null);
  assert.throws(() => validateBody({ warmup_schedule: { timezone: "UTC" } }, SenderUpdateBody), CliError);
});

test("ContactsAddBody takes 1 to 500 contacts per request", () => {
  const contact = { email: "a@b.co" };
  assert.throws(() => validateBody({ list_id: "l1", contacts: [] }, ContactsAddBody), /Invalid request body/);
  validateBody({ list_id: "l1", contacts: Array.from({ length: 500 }, () => contact) }, ContactsAddBody);
  assert.throws(
    () => validateBody({ list_id: "l1", contacts: Array.from({ length: 501 }, () => contact) }, ContactsAddBody),
    /Invalid request body/,
  );
});

test("ArchiveBody carries force for the 409 IN_USE override", () => {
  assert.deepEqual(validateBody({ archived: true, force: true }, ArchiveBody), { archived: true, force: true });
  assert.throws(() => validateBody({ archived: true, force: "yes" }, ArchiveBody), /force/);
});

test("InboxUpdateBody accepts the eight built-in reply tags and custom tag ids", () => {
  assert.equal(REPLY_TAGS.length, 8);
  for (const outcome of [...REPLY_TAGS, "c-pricing-question"]) assert.deepEqual(validateBody({ outcome }, InboxUpdateBody), { outcome });
  // the server checks the id against the workspace's tags; the CLI only rejects what cannot be a tag
  for (const outcome of [5, "x".repeat(43)]) assert.throws(() => validateBody({ outcome }, InboxUpdateBody));
});

test("SenderUpdateBody enforces the warmup limits and defaults the server accepts", () => {
  // new-mailbox defaults: starts at 1, adds 1, stops at 30
  validateBody({ starting_warmup_frequency: 1, ramp_up_frequency: 1, max_daily_frequency: 30 }, SenderUpdateBody);
  validateBody({ max_daily_frequency: 50, open_rate: 100, read_emulation: 1 }, SenderUpdateBody);
  for (const bad of [{ max_daily_frequency: 51 }, { ramp_up_frequency: 0 }, { starting_warmup_frequency: 1.5 }, { open_rate: 101 }]) {
    assert.throws(() => validateBody(bad, SenderUpdateBody), /Invalid request body/, JSON.stringify(bad));
  }
  validateBody({ sequence_max_daily_frequency: 100000, pause_cold_emails_health_threshold: 0 }, SenderUpdateBody);
  assert.throws(() => validateBody({ sequence_max_daily_frequency: 100001 }, SenderUpdateBody), /Invalid request body/);
  assert.throws(() => validateBody({ pause_cold_emails_health_threshold: 101 }, SenderUpdateBody), /Invalid request body/);
});

test("SenderUpdateBody checks the warmup keyword and schedule", () => {
  validateBody({ warmup_keyword: "blue-river" }, SenderUpdateBody);
  assert.throws(() => validateBody({ warmup_keyword: "   " }, SenderUpdateBody), /must not be blank/);
  assert.throws(() => validateBody({ warmup_keyword: "x".repeat(101) }, SenderUpdateBody), /Invalid request body/);
  const day = { name: "Monday", enabled: true, slots: [{ fromTime: "09:00", toTime: "17:00" }] };
  validateBody({ warmup_schedule: { enabled: true, timezone: "America/New_York", days: [day] } }, SenderUpdateBody);
  validateBody({ warmup_schedule: null }, SenderUpdateBody);
  assert.throws(
    () => validateBody({ warmup_schedule: { enabled: true, timezone: "UTC+99", days: [day] } }, SenderUpdateBody),
    /valid IANA timezone/,
  );
  assert.throws(
    () => validateBody({ warmup_schedule: { enabled: true, days: [{ ...day, name: "Funday" }] } }, SenderUpdateBody),
    /Invalid enum value/,
  );
  assert.throws(
    () => validateBody({ warmup_schedule: { enabled: true, days: [{ ...day, slots: [1, 2, 3, 4, 5] }] } }, SenderUpdateBody),
    /at most 4 slots/,
  );
});

test("sequence bodies follow the server's required fields and limits", () => {
  const steps = [{ type: "email", template_id: "t1" }, { type: "delay", days: 3 }];
  const base = { name: "Q1", senders: "m1", lists: ["l1"], steps };
  validateBody(base, SequenceCreateBody);
  for (const bad of [{ lists: [] }, { steps: [] }, { name: "" }, { senders: "" }]) {
    assert.throws(() => validateBody({ ...base, ...bad }, SequenceCreateBody), /Invalid request body/, JSON.stringify(bad));
  }
  assert.throws(() => validateBody({ ...base, steps: [{ type: "delay", days: 0 }] }, SequenceCreateBody), /Invalid request body/);
  validateBody({ outOfOfficeWaitDays: 90, autoTagReplies: false }, SequenceUpdateBody);
  for (const days of [0, 91, 1.5]) {
    assert.throws(() => validateBody({ outOfOfficeWaitDays: days }, SequenceUpdateBody), /Invalid request body/);
  }
});

test("workspace names need at least 4 characters", () => {
  validateBody({ name: "Acme" }, WorkspaceCreateBody);
  assert.throws(() => validateBody({ name: "abc" }, WorkspaceCreateBody), /at least 4 characters/);
  assert.throws(() => validateBody({ name: "  ab  " }, WorkspaceCreateBody), /at least 4 characters/);
});

test("template create needs a non-empty name, subject and content", () => {
  validateBody({ name: "n", subject_line: "s", content: "<p>c</p>" }, TemplateCreateBody);
  assert.throws(() => validateBody({ name: "n", subject_line: "", content: "c" }, TemplateCreateBody), /Invalid request body/);
});
