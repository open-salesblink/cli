import { test } from "node:test";
import assert from "node:assert/strict";
import { validated, validateBody, Envelope, OkResponseSchema } from "../src/schemas/validate.js";
import { ListCreateBody, ContactsAddBody } from "../src/schemas/lists.schema.js";
import { SequenceStatusBody, SequenceUpdateBody } from "../src/schemas/sequences.schema.js";
import { SenderUpdateBody } from "../src/schemas/senders.schema.js";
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
