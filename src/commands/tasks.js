import { z } from "zod";
import { printData } from "../output.js";
import { validated, validateBody, AnyEnvelope } from "../schemas/validate.js";
import { makeClient, resolveFormat, pick, csvArr } from "./_helpers.js";

const TasksApproveBody = z.object({
  ids: z.array(z.string()).min(1).max(200),
  mode: z.enum(["schedule", "now"]).optional(),
});

export function registerTasksCommand(program) {
  const cmd = program.command("tasks").description("Manual tasks and emails waiting for approval in the Outbox");

  cmd.command("list")
    .description("List manual tasks, or emails waiting for approval")
    .usage("[--status <status>] [--sequence <id>] [--limit <n>] [--skip <n>]")
    .option("--status <status>", "due (default) | upcoming | completed | review (emails waiting for approval)")
    .option("--sequence <id>", "Only tasks of this sequence")
    .option("--limit <n>", "Page size (default 20, max 100)", parseInt)
    .option("--skip <n>", "Offset", parseInt)
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({
        path: "/tasks",
        params: { status: opts.status, sequence: opts.sequence, limit: opts.limit, skip: opts.skip },
      });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("complete")
    .description("Mark a manual task done and move the lead to the next step")
    .usage("--id <id>")
    .requiredOption("--id <id>", "Task ID from tasks list")
    .action(async (opts) => {
      const client = makeClient(program);
      const data = await client.request({ method: "POST", path: `/tasks/${encodeURIComponent(opts.id)}/complete` });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });

  cmd.command("approve")
    .description("Approve emails waiting in the Outbox")
    .usage("--ids <a,b> [--mode <schedule|now>]")
    .requiredOption("--ids <ids>", "Comma-separated task IDs (1 to 200) from tasks list --status review")
    .option("--mode <mode>", "schedule (default) sends at the scheduled time; now sends as soon as possible")
    .action(async (opts) => {
      const body = validateBody(pick({ ids: csvArr(opts.ids), mode: opts.mode }), TasksApproveBody);
      const client = makeClient(program);
      const data = await client.request({ method: "PUT", path: "/tasks/approve", body });
      printData(validated(data, AnyEnvelope), resolveFormat(program));
    });
}
