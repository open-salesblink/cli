import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const entry = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "index.js");

let server;
let baseUrl;
let requests = [];

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: true, data: [] }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

/** Run the CLI against the local fake API. Async, so the server can answer while the child runs. */
function run(args) {
  requests = [];
  const home = mkdtempSync(join(tmpdir(), "sb-cli-cmd-"));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [entry, "--api-key", "sb-test", "--base-url", baseUrl, ...args], {
      env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: "1" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr, requests: [...requests] }));
  });
}

test("`mailboxes` is an alias of `senders` and calls the same /senders endpoint", async () => {
  const viaAlias = await run(["mailboxes", "list", "--format", "json"]);
  const viaName = await run(["senders", "list", "--format", "json"]);
  assert.equal(viaAlias.status, 0, viaAlias.stderr);
  assert.equal(viaName.status, 0, viaName.stderr);
  assert.equal(viaAlias.requests[0].method, "GET");
  assert.equal(new URL(viaAlias.requests[0].url, baseUrl).pathname, "/senders");
  assert.equal(viaAlias.requests[0].url, viaName.requests[0].url);
});

test("the top-level help lists the mailboxes alias and describes senders as mailboxes", async () => {
  const { status, stdout } = await run(["--help"]);
  assert.equal(status, 0);
  assert.match(stdout, /senders\|mailboxes\s+Manage mailboxes/);
});

test("lists archive --force sends force in the body", async () => {
  const { status, requests: sent } = await run(["lists", "archive", "--id", "l1", "--archived", "true", "--force"]);
  assert.equal(status, 0);
  assert.equal(sent[0].method, "PUT");
  assert.equal(new URL(sent[0].url, baseUrl).pathname, "/lists/l1/archive");
  assert.deepEqual(JSON.parse(sent[0].body), { archived: true, force: true });
});

test("templates archive without --force does not send force", async () => {
  const { status, requests: sent } = await run(["templates", "archive", "--id", "t1", "--archived", "true"]);
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(sent[0].body), { archived: true });
});

test("templates archive --force sends force in the body", async () => {
  const { status, requests: sent } = await run(["templates", "archive", "--id", "t1", "--archived", "true", "--force"]);
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(sent[0].body), { archived: true, force: true });
});

test("inbox update rejects an outcome too long to be a tag before any request", async () => {
  const { status, stderr, requests: sent } = await run(["inbox", "update", "--message-id", "m1", "--outcome", "x".repeat(43)]);
  assert.equal(status, 1);
  assert.match(stderr, /42/);
  assert.equal(sent.length, 0);
});

test("inbox update sends a custom tag id as is", async () => {
  const { status, requests: sent } = await run(["inbox", "update", "--message-id", "m1", "--outcome", "c-pricing-question"]);
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(sent[0].body), { outcome: "c-pricing-question" });
});

test("inbox update sends a valid reply tag", async () => {
  const { status, requests: sent } = await run(["inbox", "update", "--message-id", "m1", "--outcome", "meeting-request"]);
  assert.equal(status, 0);
  assert.equal(sent[0].method, "PATCH");
  assert.deepEqual(JSON.parse(sent[0].body), { outcome: "meeting-request" });
});

test("senders update rejects out-of-range warmup limits before any request", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sb-cli-cmd-"));
  const file = join(dir, "warmup.json");
  writeFileSync(file, JSON.stringify({ max_daily_frequency: 51 }));
  const { status, stderr, requests: sent } = await run(["senders", "update", "--id", "s1", "--from-json", file]);
  assert.equal(status, 1);
  assert.match(stderr, /max_daily_frequency/);
  assert.equal(sent.length, 0);
});

test("senders update accepts the new-mailbox warmup defaults", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sb-cli-cmd-"));
  const file = join(dir, "warmup.json");
  writeFileSync(file, JSON.stringify({ starting_warmup_frequency: 1, ramp_up_frequency: 1, max_daily_frequency: 30 }));
  const { status, requests: sent } = await run(["senders", "update", "--id", "s1", "--from-json", file]);
  assert.equal(status, 0);
  assert.equal(sent[0].method, "PATCH");
  assert.equal(new URL(sent[0].url, baseUrl).pathname, "/senders/s1");
});

test("workspaces create rejects a name shorter than 4 characters before any request", async () => {
  const { status, stderr, requests: sent } = await run(["workspaces", "create", "--name", "abc"]);
  assert.equal(status, 1);
  assert.match(stderr, /at least 4 characters/);
  assert.equal(sent.length, 0);
});

test("--sort-type desc is sent as DESC, the only value the API sorts descending", async () => {
  for (const cmd of [["lists", "list"], ["templates", "list"], ["sequences", "list"]]) {
    const { status, stderr, requests: sent } = await run([...cmd, "--sort-by", "name", "--sort-type", "desc", "--format", "json"]);
    assert.equal(status, 0, stderr);
    assert.equal(new URL(sent[0].url, baseUrl).searchParams.get("sortType"), "DESC", cmd.join(" "));
  }
});

test("leads add takes the contacts from --from-json and --list-id when the file has no list_id", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sb-cli-cmd-"));
  const file = join(dir, "contacts.json");
  writeFileSync(file, JSON.stringify({ contacts: [{ email: "ava@example.com" }] }));
  const { status, stderr, requests: sent } = await run(["leads", "add", "--from-json", file, "--list-id", "L1", "--format", "json"]);
  assert.equal(status, 0, stderr);
  assert.equal(new URL(sent[0].url, baseUrl).pathname, "/contacts");
  assert.deepEqual(JSON.parse(sent[0].body), { list_id: "L1", contacts: [{ email: "ava@example.com" }] });
});

test("leads add keeps the file's list_id over --list-id, and needs no --list-id when the file has one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sb-cli-cmd-"));
  const file = join(dir, "contacts.json");
  writeFileSync(file, JSON.stringify({ list_id: "FROM-FILE", contacts: [{ email: "ava@example.com" }] }));
  const both = await run(["leads", "add", "--from-json", file, "--list-id", "FLAG", "--format", "json"]);
  assert.equal(both.status, 0, both.stderr);
  assert.equal(JSON.parse(both.requests[0].body).list_id, "FROM-FILE");
  const fileOnly = await run(["leads", "add", "--from-json", file, "--format", "json"]);
  assert.equal(fileOnly.status, 0, fileOnly.stderr);
  assert.equal(JSON.parse(fileOnly.requests[0].body).list_id, "FROM-FILE");
});

test("leads add without --from-json explains that the contacts come from the file, before any request", async () => {
  const { status, stderr, requests: sent } = await run(["leads", "add", "--list-id", "L1"]);
  assert.notEqual(status, 0);
  assert.match(stderr, /--from-json/);
  assert.equal(sent.length, 0);
});

test("lists leads help says --sort is ignored instead of promising a sort order", async () => {
  const { status, stdout } = await run(["lists", "leads", "--help"]);
  assert.equal(status, 0);
  assert.doesNotMatch(stdout, /creation date/);
  assert.match(stdout, /ignored by the API/);
});

// [args, method, path + query, body]
const NEW_COMMANDS = [
  ["leads find --email a+b@x.co", "GET", "/leads?email=a%2Bb%40x.co"],
  ["leads get --id c1", "GET", "/leads/c1"],
  ["leads remove --list-id l1 --email a@x.co", "POST", "/contacts/remove", { list_id: "l1", email: "a@x.co" }],
  ["leads remove --list-id l1 --emails a@x.co,b@x.co", "POST", "/contacts/remove", { list_id: "l1", emails: ["a@x.co", "b@x.co"] }],
  ["leads archive --id c1 --archived true", "PUT", "/contacts/c1/archive", { archived: true }],
  ["leads archive --ids c1,c2 --archived false", "PUT", "/contacts/archive", { ids: ["c1", "c2"], archived: false }],
  ["lists leads --id l1 --updated-since 2026-12-01", "GET", "/lists/l1/leads?updated_since=2026-12-01"],
  ["blocklist list --created-since 2026-12-01", "GET", "/unsubscribe?created_since=2026-12-01"],
  ["senders get --id s1", "GET", "/senders/s1"],
  ["senders usage --id s1", "GET", "/senders/s1/usage"],
  ["senders domain-health --id s1", "GET", "/senders/s1/domain-health"],
  ["senders delete --id s1 --confirm", "DELETE", "/senders/s1"],
  ["senders delete --id s1 --confirm --force", "DELETE", "/senders/s1?force=true"],
  ["sequences step-stats --id q1", "GET", "/sequences/q1/steps/stats"],
  ["sequences sender-conflicts --id q1", "GET", "/sequences/q1/sender-conflicts"],
  ["sequences retry-scheduling --id q1", "POST", "/sequences/q1/retry-scheduling"],
  ["templates send-test --id t1 --sender-id s1", "POST", "/templates/t1/send-test", { sender_id: "s1" }],
  ["folders rename --id f1 --name New", "PATCH", "/folders/f1", { name: "New" }],
  ["folders delete --id f1 --confirm --force", "DELETE", "/folders/f1?force=true"],
  ["signatures create --name Main --content <p>Hi</p>", "POST", "/signatures", { name: "Main", content: "<p>Hi</p>" }],
  ["signatures update --id g1 --default true", "PATCH", "/signatures/g1", { default: true }],
  ["signatures delete --id g1 --confirm", "DELETE", "/signatures/g1"],
  ["users remove --id u1 --confirm --force", "DELETE", "/users/u1?force=true"],
  ["users invites", "GET", "/invites"],
  ["users cancel-invite --id i1", "DELETE", "/invites/i1"],
  ["inbox cancel --message-id <m1@x.co> --id t1", "POST", "/inbox/%3Cm1%40x.co%3E/cancel", { id: "t1" }],
  ["inbox preview --message-id m1 --mode reply", "POST", "/inbox/m1/send-preview", { mode: "reply" }],
  ["reply-tags list", "GET", "/reply-tags"],
  ["reply-tags update --id c-price --color blue", "PATCH", "/reply-tags/c-price", { color: "blue" }],
  ["reply-tags delete --id c-price --confirm", "DELETE", "/reply-tags/c-price"],
  ["tasks list --status review --limit 5", "GET", "/tasks?status=review&limit=5"],
  ["tasks complete --id k1", "POST", "/tasks/k1/complete"],
  ["tasks approve --ids k1,k2 --mode now", "PUT", "/tasks/approve", { ids: ["k1", "k2"], mode: "now" }],
  ["account usage", "GET", "/account/usage"],
  ["blocklist remove --emails a@x.co --preview", "POST", "/unsubscribe/remove/preview", { emails: ["a@x.co"] }],
  ["blocklist remove --emails a@x.co", "POST", "/unsubscribe/remove", { emails: ["a@x.co"] }],
  ["blocklist delete --id b1 --preview", "GET", "/unsubscribe/b1/delete-preview"],
  ["blocklist delete --id b1", "DELETE", "/unsubscribe/b1"],
];
for (const [line, method, url, body] of NEW_COMMANDS) {
  test(`${line} -> ${method} ${url}`, async () => {
    const { status, stderr, requests: sent } = await run(line.split(" "));
    assert.equal(status, 0, stderr);
    assert.equal(sent[0].method, method);
    assert.equal(sent[0].url, url);
    if (body) assert.deepEqual(JSON.parse(sent[0].body), body);
  });
}

test("deletes without --confirm and ambiguous targets send nothing", async () => {
  for (const line of ["senders delete --id s1", "folders delete --id f1", "signatures delete --id g1", "users remove --id u1",
    "reply-tags delete --id c-price", "leads remove --list-id l1", "leads archive --id c1 --ids c2 --archived true",
    "leads archive --ids c1 --archived maybe", "signatures update --id g1", "reply-tags update --id c-price"]) {
    const { status, requests: sent } = await run(line.split(" "));
    assert.notEqual(status, 0, line);
    assert.equal(sent.length, 0, line);
  }
});

test("sequences update --force and a flowchart from JSON reach the API unchanged", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "sb-cli-seq-")), "body.json");
  const steps = [{ type: "email", template_id: "t1" }];
  writeFileSync(file, JSON.stringify({ steps }));
  let result = await run(["sequences", "update", "--id", "q1", "--from-json", file, "--force"]);
  assert.deepEqual(JSON.parse(result.requests[0].body), { steps, force: true });
  const branched = { flowchart: { nodes: [], edges: [] }, revision: 3 };
  writeFileSync(file, JSON.stringify(branched));
  result = await run(["sequences", "update", "--id", "q1", "--from-json", file]);
  assert.deepEqual(JSON.parse(result.requests[0].body), branched);
});

test("a mistyped true/false option is refused instead of dropped", async () => {
  for (const args of [["leads", "archive", "--id", "x", "--archived", "flase"], ["sequences", "archive", "--id", "x", "--archived", "flase"], ["sequences", "update", "--id", "x", "--paused", "fals", "--name", "N"]]) {
    const r = await run(args);
    assert.notEqual(r.status, 0, args.join(" "));
    assert.equal(requests.length, 0, args.join(" "));
  }
});

test("senders add-sender help keeps the from_name default and the SMTP-only note", async () => {
  const { status, stdout } = await run(["senders", "add-sender", "--help"]);
  assert.equal(status, 0);
  assert.match(stdout, /from_name \(defaults to "Admin User"\)/);
  assert.match(stdout, /SMTP-only mailbox/);
  assert.doesNotMatch(stdout, /inbox_enable \(defaults/);
});

test("blocklist remove and delete help offer --preview", async () => {
  for (const sub of ["remove", "delete"]) {
    const { status, stdout } = await run(["blocklist", sub, "--help"]);
    assert.equal(status, 0);
    assert.match(stdout, /--preview/);
  }
});
