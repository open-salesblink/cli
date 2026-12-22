import { z } from "zod";
import { Envelope, AnyEnvelope } from "./validate.js";

// Limits match PATCH /senders/:id (publicController.updateSenderV1): warmup limits are whole
// numbers from 1 to 50, warmup rates 1 to 100, sequence limits 1 to 100,000, health threshold 0 to 100.
const whole = (min, max) => z.number().int().min(min).max(max);
const WARMUP_DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const isTimeZone = (tz) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const WarmupDaySchema = z
  .object({
    name: z.enum(WARMUP_DAY_NAMES),
    enabled: z.boolean(),
    slots: z.array(z.unknown()).max(4, "at most 4 slots per day").optional(),
  })
  .passthrough();

export const SenderUpdateBody = z
  .object({
    warmup_enabled: z.boolean().optional(),
    warmup_urls: z.array(z.unknown()).optional(),
    warmup_templates: z.array(z.unknown()).optional(),
    auto_ramp_up_enabled: z.boolean().optional(),
    ramp_up_frequency: whole(1, 50).optional(),
    max_daily_frequency: whole(1, 50).optional(),
    starting_warmup_frequency: whole(1, 50).optional(),
    open_rate: whole(1, 100).optional(),
    spam_protection: whole(1, 100).optional(),
    read_emulation: whole(1, 100).optional(),
    warmup_keyword: z
      .string()
      .max(100)
      .refine((v) => v.trim().length > 0, "must not be blank")
      .optional(),
    warmup_schedule: z
      .object({
        enabled: z.boolean(),
        timezone: z.string().refine(isTimeZone, "must be a valid IANA timezone, e.g. America/New_York").optional(),
        days: z.array(WarmupDaySchema).optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    sequence_auto_ramp_up_enabled: z.boolean().optional(),
    sequence_initial_daily_frequency: whole(1, 100000).optional(),
    sequence_ramp_up_frequency: whole(1, 100000).optional(),
    sequence_max_daily_frequency: whole(1, 100000).optional(),
    pause_cold_emails_when_health_low: z.boolean().optional(),
    pause_cold_emails_health_threshold: whole(0, 100).optional(),
    inbox_enabled: z.boolean().optional(),
    inbox_path: z.string().optional(),
    spam_path: z.string().optional(),
    signature: z.string().optional(),
    reply_to: z.string().optional(),
    dkim_identifier: z.string().optional(),
    use_custom_tracking_domain: z.boolean().optional(),
    tracking_domain: z.string().optional(),
    folder: z.string().optional(),
  })
  .passthrough();

export const SenderSchema = z
  .object({
    id: z.string().optional(),
    email: z.string().optional(),
    senderName: z.string().optional(),
    connected: z.boolean().optional(),
    connecting: z.boolean().optional(),
    has_error: z.boolean().optional(),
    warmup_active: z.boolean().optional(),
    warmup_paused: z.boolean().optional(),
    owned_by: z.string().optional(),
    folder: z.string().optional(),
    folderName: z.string().optional(),
  })
  .passthrough();

export const SendersListResponse = Envelope(z.array(SenderSchema).optional());
export const SenderMutateResponse = AnyEnvelope;
export const WarmupLinksResponse = AnyEnvelope;
export const SenderHealthResponse = AnyEnvelope;
export const SenderWarmupStatsResponse = AnyEnvelope;
export const SenderFetchMessagesResponse = AnyEnvelope;
export const SenderIdsBody = z.object({ ids: z.array(z.string()) }).passthrough();

