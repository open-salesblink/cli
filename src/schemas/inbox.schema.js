import { z } from "zod";
import { Envelope, AnyEnvelope } from "./validate.js";

// The built-in reply tags. PATCH /inbox/:messageId also accepts a custom tag id (c-...) of the workspace.
export const REPLY_TAGS = [
  "interested",
  "not-interested",
  "automatic-response",
  "meeting-request",
  "out-of-office",
  "do-not-contact",
  "wrong-person",
  "closed",
];

export const InboxUpdateBody = z
  .object({ unread: z.boolean().optional(), outcome: z.string().max(42).optional() })
  .passthrough();

export const InboxReplyBody = z
  .object({ content: z.string(), cc: z.string().optional(), bcc: z.string().optional() })
  .passthrough();


export const InboxForwardBody = z
  .object({
    messageID: z.string().optional(),
    email: z.string().optional(),
    content: z.string().optional(),
    cc: z.string().optional(),
    bcc: z.string().optional(),
    scheduled_time: z.union([z.string(), z.number()]).optional(),
    tzMode: z.string().optional(),
    selectedTimezone: z.string().optional(),
  })
  .passthrough();


export const InboxPreviewBody = z.object({
  mode: z.enum(["reply", "forward"]),
  email: z.string().optional(),
  cc: z.string().optional(),
  bcc: z.string().optional(),
});

export const REPLY_TAG_COLORS = ["gray", "green", "orange", "red", "blue", "yellow"];

export const ReplyTagCreateBody = z.object({
  name: z.string().min(1).max(30),
  color: z.enum(REPLY_TAG_COLORS),
  description: z.string().min(10).max(200),
});

export const ReplyTagUpdateBody = ReplyTagCreateBody.partial().refine((b) => Object.keys(b).length > 0, {
  message: "Send at least one of name, color or description",
});

export const ThreadSchema = z
  .object({
    id: z.string().optional(),
    messageId: z.string().optional(),
    task_type: z.string().optional(),
    email: z.string().optional(),
  })
  .passthrough();

export const InboxListResponse = Envelope(
  z.object({ totalCount: z.number().optional(), result: z.array(ThreadSchema).optional() }).passthrough(),
);
export const InboxThreadResponse = AnyEnvelope;
export const InboxMutateResponse = AnyEnvelope;
