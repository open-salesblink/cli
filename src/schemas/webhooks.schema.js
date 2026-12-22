import { z } from "zod";
import { Envelope, AnyEnvelope } from "./validate.js";

// Mirrors the server's limits (utils/schemas.js webhookCreate / webhookUpdate) so mistakes fail before a
// request. Event names are NOT listed here: the server checks them, and `webhooks events` lists them, so a new
// event works without a CLI release. passthrough: a key the CLI does not know reaches the server, which is the
// authority (it refuses unknown keys with 400), instead of being dropped silently.

const id = z.string().min(1);
const ids = (label) => z.array(z.string().min(1)).max(50, `${label} can have at most 50 items`);
const bool = z.boolean();

export const WebhookScope = z.enum(["account", "user", "sequence", "agency"]);

const Filters = z
  .object({
    outcomes: z.array(z.string()).optional(),
    mailbox_ids: ids("mailbox_ids").optional(),
    list_ids: ids("list_ids").optional(),
    first_reply_only: bool.optional(),
  })
  .passthrough();

const PayloadOptions = z
  .object({ omit_reply_text: bool.optional(), omit_email_body: bool.optional(), omit_lead_fields: bool.optional() })
  .passthrough();

const header = (requireValue) =>
  z
    .object({
      name: z.string().min(1).max(64),
      value: requireValue
        ? z.string().min(1).refine((v) => !/[\r\n]/.test(v), "header value cannot contain line breaks")
        : z.string().min(1).refine((v) => !/[\r\n]/.test(v), "header value cannot contain line breaks").optional(),
    })
    .passthrough();

const fields = {
  url: z.string().min(1).max(2000),
  events: z.array(z.string().min(1)).min(1, "Pick at least one event").max(50, "Too many events"),
  name: z.string().max(80, "name must be at most 80 characters").optional(),
  user_id: id.optional(),
  sequence_id: id.nullable().optional(),
  sequence_ids: ids("sequence_ids").optional(),
  folder_id: id.nullable().optional(),
  active: bool.optional(),
  filters: Filters.optional(),
  neutral_headers: bool.optional(),
  payload_options: PayloadOptions.optional(),
  rate_limit_per_min: z.number().int().min(1).max(600, "rate_limit_per_min must be between 1 and 600").nullable().optional(),
};

export const WebhookCreateBody = z
  .object({ ...fields, headers: z.array(header(true)).max(5, "headers can have at most 5 items").optional(), scope: WebhookScope.optional() })
  .passthrough();

export const WebhookUpdateBody = z
  .object({ ...fields, headers: z.array(header(false)).max(5, "headers can have at most 5 items").optional(), scope: WebhookScope.optional() })
  .partial()
  .passthrough()
  .refine((b) => Object.keys(b).length > 0, "Nothing to update: pass at least one field");

export const WebhookTestBody = z.object({ event: z.string().min(1) });

export const WebhookReplayBody = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  status: z.enum(["failed", "delivered", "all"]).optional(),
  batch_id: z.string().regex(/^[0-9a-f]{16}$/, "batch_id must be the 16-character batch_id of an earlier replay").optional(),
});

const Webhook = z.object({ id: z.string() }).passthrough();
export const WebhookResponse = Envelope(Webhook);
export const WebhookAnyResponse = AnyEnvelope;
