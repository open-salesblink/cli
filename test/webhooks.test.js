import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const entry = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "index.js");

// A full-length signing secret, built at run time: whsec_ + 48 characters, like the server's.
// A short fixture would fit in a table cell and hide a truncated or dropped secret.
const SECRET = "whsec_" + "a".repeat(47) + "Z";

const WEBHOOK = {
  id: "w1", name: "CRM sync", url: "https://example.com/hooks/salesblink", events: ["email.replied", "email.bounced"],
  scope: "account", user_id: null, sequence_id: null, sequence_ids: [], folder_id: null, active: true,
  filters: {}, headers: [{ name: "Authorization" }], neutral_headers: false,
  payload_options: { omit_reply_text: false, omit_email_body: false, omit_lead_fields: false },
  rate_limit_per_min: null, failing_since: null, disabled_reason: null, last_delivery: null,
  previous_secret_expires_at: null, created_by: "u1", created_via: "api",
  created_at: "2026-12-22T10:00:00.000Z", updated_at: "2026-12-22T10:00:00.000Z",
};

let server;
let baseUrl;
let requests = [];
let respond = () => ({ status: 200, body: { success: true, message: "ok", data: [] } });

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, body, headers: req.headers });
      const { status, body: out } = respond(req);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(out));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const ok = (data, extra = {}) => () => ({ status: 200, body: { success: true, message: "ok", data, ...extra } });

/** Run the CLI against the fake API. `answer` sets the response for this run only. */
function run(args, answer, env = {}) {
  requests = [];
  respond = answer ?? ok([]);
  const home = mkdtempSync(join(tmpdir(), "sb-cli-wh-"));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [entry, "--api-key", "sb-test", "--base-url", baseUrl, ...args], {
      env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: "1", ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr, requests: [...requests] }));
  });
}

function jsonFile(obj) {
  const file = join(mkdtempSync(join(tmpdir(), "sb-cli-wh-json-")), "body.json");
  writeFileSync(file, JSON.stringify(obj));
  return file;
}

// [args, method, path + query, exact JSON body (undefined: no body)]
const ROUTES = [
  [["webhooks", "events"], "GET", "/webhooks/events"],
  [["webhooks", "list"], "GET", "/webhooks"],
  [["webhooks", "list", "--scope", "sequence", "--sequence-id", "q1", "--user-id", "u1", "--active", "false", "--limit", "5", "--skip", "10"],
    "GET", "/webhooks?scope=sequence&sequence_id=q1&user_id=u1&active=false&limit=5&skip=10"],
  [["webhooks", "get", "--id", "a/b"], "GET", "/webhooks/a%2Fb"],
  [["webhooks", "create", "--url", "https://h/x", "--events", "email.replied,email.bounced"], "POST", "/webhooks",
    { url: "https://h/x", events: ["email.replied", "email.bounced"] }],
  [["webhooks", "create", "--url", "https://h/x", "--events", "*"], "POST", "/webhooks", { url: "https://h/x", events: ["*"] }],
  [["webhooks", "create", "--url", "https://h/x", "--events", "email.replied", "--name", "N", "--scope", "sequence",
    "--sequence-ids", "q1,q2", "--folder-id", "f1", "--rate-limit", "60", "--neutral-headers", "true", "--omit-reply-text", "--inactive"],
    "POST", "/webhooks", {
      url: "https://h/x", events: ["email.replied"], name: "N", scope: "sequence", sequence_ids: ["q1", "q2"], folder_id: "f1",
      rate_limit_per_min: 60, neutral_headers: true, payload_options: { omit_reply_text: true }, active: false,
    }],
  [["webhooks", "create", "--url", "https://h/x", "--events", "*", "--scope", "user", "--user-id", "u1"], "POST", "/webhooks",
    { url: "https://h/x", events: ["*"], scope: "user", user_id: "u1" }],
  [["webhooks", "update", "--id", "a/b", "--name", "x"], "PATCH", "/webhooks/a%2Fb", { name: "x" }],
  [["webhooks", "update", "--id", "w1", "--rate-limit", "none"], "PATCH", "/webhooks/w1", { rate_limit_per_min: null }],
  [["webhooks", "update", "--id", "w1", "--folder-id", "none", "--events", "*", "--omit-lead-fields", "false"], "PATCH", "/webhooks/w1",
    { folder_id: null, events: ["*"], payload_options: { omit_lead_fields: false } }],
  [["webhooks", "pause", "--id", "a/b"], "PATCH", "/webhooks/a%2Fb", { active: false }],
  [["webhooks", "resume", "--id", "a/b"], "PATCH", "/webhooks/a%2Fb", { active: true }],
  [["webhooks", "delete", "--id", "a/b", "--confirm"], "DELETE", "/webhooks/a%2Fb"],
  [["webhooks", "test", "--id", "a/b", "--event", "email.replied"], "POST", "/webhooks/a%2Fb/test", { event: "email.replied" }],
  [["webhooks", "rotate-secret", "--id", "a/b", "--confirm"], "POST", "/webhooks/a%2Fb/rotate-secret"],
  [["webhooks", "deliveries", "--id", "a/b", "--status", "failed", "--event", "email.replied", "--lead-email", "a+b@x.co", "--limit", "10", "--skip", "0"],
    "GET", "/webhooks/a%2Fb/deliveries?status=failed&event=email.replied&lead_email=a%2Bb%40x.co&limit=10&skip=0"],
  [["webhooks", "resend", "--id", "a/b", "--delivery-id", "d/1", "--confirm"], "POST", "/webhooks/a%2Fb/deliveries/d%2F1/resend"],
  [["webhooks", "resend-failed", "--id", "a/b", "--confirm"], "POST", "/webhooks/a%2Fb/deliveries/resend-failed", {}],
  [["webhooks", "resend-failed", "--id", "w1", "--since", "2026-12-20T00:00:00Z", "--confirm"], "POST", "/webhooks/w1/deliveries/resend-failed",
    { since: "2026-12-20T00:00:00.000Z" }],
  [["webhooks", "replay", "--id", "a/b", "--confirm"], "POST", "/webhooks/a%2Fb/deliveries/replay", {}],
  [["webhooks", "replay", "--id", "w1", "--status", "all", "--batch-id", "0123456789abcdef", "--confirm"], "POST", "/webhooks/w1/deliveries/replay",
    { status: "all", batch_id: "0123456789abcdef" }],
  [["webhooks", "stats", "--id", "a/b", "--days", "3"], "GET", "/webhooks/a%2Fb/stats?days=3"],
  [["webhooks", "stats", "--id", "w1"], "GET", "/webhooks/w1/stats"],
  [["webhooks", "history", "--id", "a/b", "--limit", "5", "--skip", "5"], "GET", "/webhooks/a%2Fb/history?limit=5&skip=5"],
];

for (const [args, method, url, body] of ROUTES) {
  test(`${args.join(" ")} -> ${method} ${url}`, async () => {
    const answer = method === "GET" && !url.startsWith("/webhooks/events") && /\/webhooks(\?|$)/.test(url) ? ok([WEBHOOK]) : ok({ ...WEBHOOK });
    const r = await run([...args, "--format", "json"], answer);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.requests.length, 1);
    assert.equal(r.requests[0].method, method);
    assert.equal(r.requests[0].url, url);
    if (body === undefined) {
      assert.equal(r.requests[0].body, "", "no request body expected");
    } else {
      assert.match(r.requests[0].headers["content-type"], /application\/json/);
      assert.deepEqual(JSON.parse(r.requests[0].body), body);
    }
  });
}

test("every webhooks subcommand has a route test", () => {
  const covered = new Set(ROUTES.map(([args]) => args[1]));
  for (const sub of ["events", "list", "get", "create", "update", "pause", "resume", "delete", "test", "rotate-secret",
    "deliveries", "resend", "resend-failed", "replay", "stats", "history"]) {
    assert.ok(covered.has(sub), sub);
  }
});

test("update --name sends no scope, and update without fields sends nothing", async () => {
  let r = await run(["webhooks", "update", "--id", "w1", "--name", "x"], ok(WEBHOOK));
  assert.equal(r.status, 0, r.stderr);
  assert.equal("scope" in JSON.parse(r.requests[0].body), false);
  r = await run(["webhooks", "update", "--id", "w1"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Nothing to update/);
  assert.equal(r.requests.length, 0);
});

test("update --from-json keeps a scope from the file (the server decides) and flags override the file", async () => {
  const file = jsonFile({ scope: "account", name: "from file", filters: { first_reply_only: true }, headers: [{ name: "Authorization" }] });
  const r = await run(["webhooks", "update", "--id", "w1", "--from-json", file, "--name", "flag"], ok(WEBHOOK));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.requests[0].body), {
    scope: "account", name: "flag", filters: { first_reply_only: true }, headers: [{ name: "Authorization" }],
  });
});

test("create --from-json sends filters and headers, merged with flags", async () => {
  const file = jsonFile({
    url: "https://h/old", events: ["email.replied"], filters: { list_ids: ["l1"] },
    headers: [{ name: "Authorization", value: "Bearer t" }], payload_options: { omit_email_body: true },
  });
  const r = await run(["webhooks", "create", "--from-json", file, "--url", "https://h/new", "--omit-reply-text", "--format", "json"], ok({ ...WEBHOOK, secret: SECRET }));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.requests[0].body), {
    url: "https://h/new", events: ["email.replied"], filters: { list_ids: ["l1"] },
    headers: [{ name: "Authorization", value: "Bearer t" }], payload_options: { omit_email_body: true, omit_reply_text: true },
  });
});

test("create checks url, events, the rate limit and header count before any request", async () => {
  for (const args of [
    ["webhooks", "create", "--events", "email.replied"],
    ["webhooks", "create", "--url", "https://h/x"],
    ["webhooks", "create", "--url", "https://h/x", "--events", "email.replied", "--rate-limit", "601"],
    ["webhooks", "create", "--url", "https://h/x", "--events", "email.replied", "--rate-limit", "fast"],
    ["webhooks", "create", "--url", "https://h/x", "--events", "email.replied", "--neutral-headers", "maybe"],
    ["webhooks", "create", "--url", "https://h/x", "--events", "email.replied", "--name", "n".repeat(81)],
    ["webhooks", "create", "--from-json", jsonFile({ url: "https://h/x", events: ["*"], headers: Array.from({ length: 6 }, (_, i) => ({ name: `X-${i}`, value: "v" })) })],
    ["webhooks", "create", "--from-json", jsonFile(["not", "an", "object"])],
  ]) {
    const r = await run(args);
    assert.equal(r.status, 1, args.join(" "));
    assert.equal(r.requests.length, 0, args.join(" "));
  }
});

test("delete, rotate-secret, resend, resend-failed and replay need --confirm and send nothing without it", async () => {
  for (const args of [
    ["webhooks", "delete", "--id", "w1"],
    ["webhooks", "rotate-secret", "--id", "w1"],
    ["webhooks", "resend", "--id", "w1", "--delivery-id", "d1"],
    ["webhooks", "resend-failed", "--id", "w1"],
    ["webhooks", "replay", "--id", "w1"],
  ]) {
    const r = await run(args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.stderr, /--confirm/, args.join(" "));
    assert.equal(r.requests.length, 0, args.join(" "));
  }
});

const created = () => ({ status: 201, body: { success: true, message: "Webhook created. Copy the secret now: it is shown only once.", data: { ...WEBHOOK, secret: SECRET } } });
const rotated = ok({ secret: SECRET, previous_secret_expires_at: "2026-12-23T10:00:00.000Z" }, { message: "Secret rotated. The previous secret stays valid for 24 hours." });
const SECRET_LINE = `Signing secret (shown only once, store it now): ${SECRET}`;

test("create --format table prints the whole secret on its own line and warns on stderr", async () => {
  for (const env of [{}, { COLUMNS: "80" }]) {
    const r = await run(["webhooks", "create", "--url", "https://h/x", "--events", "*", "--format", "table"], created, env);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.split(/\r?\n/).includes(SECRET_LINE), r.stdout);
    assert.equal(r.stdout.split(SECRET).length, 2, "the secret appears exactly once");
    assert.match(r.stderr, /will not show it again/);
  }
});

test("create --format csv has a secret column and nothing else on stdout", async () => {
  const r = await run(["webhooks", "create", "--url", "https://h/x", "--events", "*", "--format", "csv"], created);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split(/\r?\n/);
  assert.equal(lines.length, 2, r.stdout);
  const header = lines[0].split(",");
  assert.ok(header.includes("secret"));
  assert.ok(header.includes("url"));
  assert.ok(lines[1].includes(SECRET));
  assert.doesNotMatch(r.stdout, /Signing secret/);
});

test("create --format json keeps data.secret", async () => {
  const r = await run(["webhooks", "create", "--url", "https://h/x", "--events", "*", "--format", "json"], created);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).data.secret, SECRET);
});

test("rotate-secret prints the whole new secret in table and csv output", async () => {
  for (const env of [{}, { COLUMNS: "80" }]) {
    const r = await run(["webhooks", "rotate-secret", "--id", "w1", "--confirm", "--format", "table"], rotated, env);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.split(/\r?\n/).includes(SECRET_LINE), r.stdout);
    assert.equal(r.stdout.split(SECRET).length, 2, "the secret appears exactly once");
    assert.match(r.stdout, /2026-12-23T10:00:00.000Z/);
  }
  const csv = await run(["webhooks", "rotate-secret", "--id", "w1", "--confirm", "--format", "csv"], rotated);
  assert.equal(csv.status, 0, csv.stderr);
  const lines = csv.stdout.trim().split(/\r?\n/);
  assert.equal(lines.length, 2, csv.stdout);
  assert.ok(lines[0].split(",").includes("secret"));
  assert.ok(lines[1].includes(SECRET));
  const json = await run(["webhooks", "rotate-secret", "--id", "w1", "--confirm", "--format", "json"], rotated);
  assert.equal(JSON.parse(json.stdout).data.secret, SECRET);
});

test("list and get tables show url, events and active", async () => {
  const r = await run(["webhooks", "list", "--format", "csv"], ok([WEBHOOK]));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split(/\r?\n/)[0], "id,name,url,events,scope,active,disabled_reason");
  const g = await run(["webhooks", "get", "--id", "w1", "--format", "csv"], ok(WEBHOOK));
  assert.equal(g.stdout.trim().split(/\r?\n/)[0], "id,name,url,events,scope,active,disabled_reason");
});

test("test exits 1 when the endpoint rejected the event, and still prints the result", async () => {
  const rejected = ok({ ok: false, status_code: 500, duration_ms: 12, response: "boom", error: null, sample: { id: "evt_test_1" } });
  let r = await run(["webhooks", "test", "--id", "w1", "--event", "email.replied", "--format", "json"], rejected);
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).data.status_code, 500);
  assert.match(r.stderr, /did not accept the test event \(it answered HTTP 500\)/);
  r = await run(["webhooks", "test", "--id", "w1", "--event", "email.replied", "--format", "csv"], rejected);
  assert.equal(r.status, 1);
  assert.equal(r.stdout.trim().split(/\r?\n/)[0], "ok,status_code,duration_ms,error");
  const accepted = ok({ ok: true, status_code: 200, duration_ms: 12, response: "", error: null, sample: { id: "evt_test_2" } });
  r = await run(["webhooks", "test", "--id", "w1", "--event", "email.replied", "--format", "json"], accepted);
  assert.equal(r.status, 0, r.stderr);
});

test("replay sends ISO dates for ISO and Unix ms input", async () => {
  const r = await run(["webhooks", "replay", "--id", "w1", "--from", "2026-12-20", "--to", "1766300000000", "--confirm", "--format", "json"],
    ok({ replayed: 3, batch_id: "0123456789abcdef", more: false }));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.requests[0].body), {
    from: "2026-12-20T00:00:00.000Z", to: new Date(1766300000000).toISOString(),
  });
  assert.doesNotMatch(r.stderr, /--batch-id/);
});

test("replay refuses a bad date or batch id before any request", async () => {
  for (const args of [
    ["webhooks", "replay", "--id", "w1", "--from", "yesterday-ish", "--confirm"],
    ["webhooks", "replay", "--id", "w1", "--batch-id", "not-hex!", "--confirm"],
    ["webhooks", "replay", "--id", "w1", "--status", "bounced", "--confirm"],
    ["webhooks", "resend-failed", "--id", "w1", "--since", "nope", "--confirm"],
  ]) {
    const r = await run(args);
    assert.equal(r.status, 1, args.join(" "));
    assert.equal(r.requests.length, 0, args.join(" "));
  }
});

test("replay with more:true prints the continuation command and does not loop", async () => {
  const r = await run(["webhooks", "replay", "--id", "w1", "--from", "2026-12-20", "--status", "all", "--confirm", "--format", "json"],
    ok({ replayed: 1000, batch_id: "0123456789abcdef", more: true }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr,
    /salesblink webhooks replay --id w1 --from 2026-12-20T00:00:00.000Z --status all --batch-id 0123456789abcdef --confirm/);
});

test("stats --days outside 1-7 is refused locally", async () => {
  for (const days of ["0", "8", "two"]) {
    const r = await run(["webhooks", "stats", "--id", "w1", "--days", days]);
    assert.equal(r.status, 1, days);
    assert.equal(r.requests.length, 0, days);
  }
});

test("a 403 for leads.read on /webhooks adds the leads.read hint; exit code 2", async () => {
  const denied = () => ({ status: 403, body: { success: false, code: "INSUFFICIENT_SCOPE", required_scope: "leads.read", message: "This API key lacks the leads.read scope" } });
  const r = await run(["webhooks", "resume", "--id", "w1"], denied);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Error: Forbidden \(403\)/);
  assert.match(r.stderr, /also need leads\.read \(or leads\.write\)/);
});

test("a 402 plan error is reported as an API error with exit code 1", async () => {
  const plan = () => ({ status: 402, body: { success: false, code: "PLAN_UPGRADE_REQUIRED", message: "Webhooks need a plan with integrations" } });
  const r = await run(["webhooks", "create", "--url", "https://h/x", "--events", "*"], plan);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /API error 402/);
  assert.match(r.stderr, /PLAN_UPGRADE_REQUIRED/);
});

const SUBS = ["events", "list", "get", "create", "update", "pause", "resume", "delete", "test", "rotate-secret",
  "deliveries", "resend", "resend-failed", "replay", "stats", "history"];

test("webhooks --help lists every subcommand and the scope rules", async () => {
  const r = await run(["webhooks", "--help"]);
  assert.equal(r.status, 0);
  for (const sub of SUBS) assert.match(r.stdout, new RegExp(`^  ${sub} `, "m"), sub);
  assert.match(r.stdout, /leads\.read/);
});

test("webhooks <sub> --help exits 0 and shows that subcommand's usage", async () => {
  for (const sub of SUBS) {
    const r = await run(["webhooks", sub, "--help"]);
    assert.equal(r.status, 0, sub);
    assert.match(r.stdout, new RegExp(`^Usage: salesblink webhooks ${sub} `, "m"), sub);
    assert.equal(r.requests.length, 0, sub);
  }
});

test("create still prints the secret when the rest of the response is unexpected", async () => {
  const odd = () => ({ status: 201, body: { success: true, data: { id: 123, secret: SECRET } } });
  const r = await run(["webhooks", "create", "--url", "https://h/x", "--events", "*", "--format", "table"], odd);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.split(/\r?\n/).includes(SECRET_LINE), r.stdout);
});
