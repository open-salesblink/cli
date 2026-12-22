import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
// Redirect HOME to an empty temp dir BEFORE importing the client, so the
// config fallback (~/.salesblink/config.json) never picks up a real API key
// from the developer's machine. config.js resolves homedir() at module load.
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const fakeHome = mkdtempSync(join(tmpdir(), "sb-cli-test-home-"));
process.env.HOME = fakeHome;
process.env.USERPROFILE = fakeHome; // Windows

const { SalesBlinkClient, CliError, EXIT_AUTH, EXIT_NOT_FOUND, EXIT_RATE_LIMITED } = await import("../src/client.js");

const API_KEY = "sb-testkey-1234567890abcdef";

let server;
let baseUrl;
let lastRequest;
let routeHandler = () => ({ status: 200, body: { success: true, data: [] } });

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      lastRequest = { method: req.method, url: req.url, headers: req.headers, body };
      const { status, headers = {}, body: resBody } = routeHandler(req);
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(typeof resBody === "string" ? resBody : JSON.stringify(resBody));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test("sends the raw API key in the Authorization header (no Bearer prefix)", async () => {
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await client.request({ path: "/lists" });
  assert.equal(lastRequest.headers["authorization"], API_KEY);
  assert.match(lastRequest.headers["user-agent"], /^salesblink-cli\//);
});

test("appends query params and skips undefined values", async () => {
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await client.request({ path: "/lists", params: { limit: 10, search: undefined, skip: 0 } });
  const url = new URL(lastRequest.url, baseUrl);
  assert.equal(url.searchParams.get("limit"), "10");
  assert.equal(url.searchParams.get("skip"), "0");
  assert.equal(url.searchParams.has("search"), false);
});

test("sends JSON bodies with the right content type", async () => {
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await client.request({ method: "POST", path: "/lists", body: { name: "Test" } });
  assert.match(lastRequest.headers["content-type"], /application\/json/);
  assert.deepEqual(JSON.parse(lastRequest.body), { name: "Test" });
});

test("401 throws EXIT_AUTH and masks the API key", async () => {
  routeHandler = () => ({ status: 401, body: { message: "unauthorized" } });
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await assert.rejects(() => client.request({ path: "/lists" }), (err) => {
    assert.equal(err.exitCode, EXIT_AUTH);
    assert.ok(!err.message.includes(API_KEY), "full key must not leak into the error");
    assert.match(err.message, /\*\*\*\*cdef/); // only last 4 chars shown
    assert.match(err.message, /^Authentication failed.*Check your API key/);
    return true;
  });
  routeHandler = () => ({ status: 200, body: { success: true } });
});

test("403 reports the server's reason and does not blame the API key", async () => {
  routeHandler = () => ({
    status: 403,
    body: { success: false, message: 'This API key does not have the "sequences.write" scope.', code: "INSUFFICIENT_SCOPE" },
  });
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await assert.rejects(() => client.request({ path: "/sequences" }), (err) => {
    assert.equal(err.exitCode, EXIT_AUTH);
    assert.match(err.message, /^Forbidden \(403\)/);
    assert.match(err.message, /does not have the .*sequences\.write.* scope/);
    assert.match(err.message, /INSUFFICIENT_SCOPE/);
    assert.ok(!/Check your API key/.test(err.message));
    assert.ok(!err.message.includes(API_KEY), "full key must not leak into the error");
    return true;
  });
  routeHandler = () => ({ status: 200, body: { success: true } });
});

test("404 throws EXIT_NOT_FOUND", async () => {
  routeHandler = () => ({ status: 404, body: { message: "nope" } });
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await assert.rejects(() => client.request({ path: "/lists/x" }), (err) => err.exitCode === EXIT_NOT_FOUND);
  routeHandler = () => ({ status: 200, body: { success: true } });
});

test("429 without --retry throws EXIT_RATE_LIMITED", async () => {
  routeHandler = () => ({ status: 429, headers: { "retry-after": "30" }, body: {} });
  const client = new SalesBlinkClient(API_KEY, baseUrl, false);
  await assert.rejects(() => client.request({ path: "/lists" }), (err) => err.exitCode === EXIT_RATE_LIMITED);
  routeHandler = () => ({ status: 200, body: { success: true } });
});

test("429 with --retry retries and eventually succeeds", async () => {
  let calls = 0;
  routeHandler = () => {
    calls++;
    return calls === 1
      ? { status: 429, headers: { "retry-after": "0" }, body: {} }
      : { status: 200, body: { success: true, data: [{ id: "1" }] } };
  };
  const client = new SalesBlinkClient(API_KEY, baseUrl, true);
  const result = await client.request({ path: "/lists" });
  assert.equal(calls, 2);
  assert.deepEqual(result.data, [{ id: "1" }]);
  routeHandler = () => ({ status: 200, body: { success: true } });
});

test("429 without a Retry-After header says an unknown time, not 'unknowns'", async () => {
  routeHandler = () => ({ status: 429, body: {} });
  const client = new SalesBlinkClient(API_KEY, baseUrl, false);
  await assert.rejects(() => client.request({ path: "/lists" }), (err) => {
    assert.equal(err.exitCode, EXIT_RATE_LIMITED);
    assert.match(err.message, /Retry after an unknown time\./);
    return true;
  });
  routeHandler = () => ({ status: 200, body: { success: true } });
});

test("429 with a Retry-After header shows the seconds", async () => {
  routeHandler = () => ({ status: 429, headers: { "retry-after": "30" }, body: {} });
  const client = new SalesBlinkClient(API_KEY, baseUrl, false);
  await assert.rejects(() => client.request({ path: "/lists" }), /Retry after 30s\./);
  routeHandler = () => ({ status: 200, body: { success: true } });
});

test("missing API key throws EXIT_AUTH before any request", () => {
  assert.throws(() => new SalesBlinkClient("", baseUrl), (err) => err instanceof CliError && err.exitCode === EXIT_AUTH);
});

test("non-JSON responses raise a descriptive error", async () => {
  routeHandler = () => ({ status: 200, headers: { "content-type": "text/html" }, body: "<html>oops</html>" });
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await assert.rejects(() => client.request({ path: "/lists" }), /non-JSON response/);
  routeHandler = () => ({ status: 200, body: { success: true } });
});

test("403 shows the API message instead of blaming the API key", async () => {
  routeHandler = () => ({ status: 403, body: { success: false, code: "INSUFFICIENT_SCOPE", message: "This API key lacks the lists.write scope" } });
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await assert.rejects(() => client.request({ path: "/lists" }), (err) => {
    assert.ok(err instanceof CliError);
    assert.equal(err.exitCode, EXIT_AUTH);
    assert.match(err.message, /Forbidden \(403\)/);
    assert.match(err.message, /INSUFFICIENT_SCOPE/);
    assert.doesNotMatch(err.message, /Check your API key/);
    return true;
  });
});

test("409 IN_USE suggests --force", async () => {
  routeHandler = () => ({ status: 409, body: { success: false, code: "IN_USE", message: "in use", sequences: [{ id: "s1", name: "Q4" }] } });
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await assert.rejects(() => client.request({ method: "PUT", path: "/lists/x/archive", body: { archived: true } }), (err) => {
    assert.match(err.message, /API error 409/);
    assert.match(err.message, /--force/);
    return true;
  });
});

test("other 409s do not suggest --force", async () => {
  routeHandler = () => ({ status: 409, body: { success: false, message: "Another lead in this list already has this email" } });
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await assert.rejects(() => client.request({ method: "PATCH", path: "/leads/x", body: {} }), (err) => {
    assert.doesNotMatch(err.message, /--force/);
    return true;
  });
});

test("403 for leads.read on a /webhooks path adds the leads.read hint after the server text", async () => {
  const body = { success: false, code: "INSUFFICIENT_SCOPE", required_scope: "leads.read", message: "This API key lacks the leads.read scope" };
  routeHandler = () => ({ status: 403, body });
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await assert.rejects(() => client.request({ method: "POST", path: "/webhooks", body: {} }), (err) => {
    assert.equal(err.exitCode, EXIT_AUTH);
    assert.match(err.message, /^Forbidden \(403\): \{/);
    assert.match(err.message, /\nWebhook changes that can send lead data .* also need leads\.read \(or leads\.write\)/);
    assert.doesNotMatch(err.message, /Check your API key/);
    return true;
  });
  await assert.rejects(() => client.request({ method: "PATCH", path: "/webhooks/w1", body: { active: true } }), /also need leads\.read/);
  // the same body anywhere else: no webhook hint
  await assert.rejects(() => client.request({ path: "/leads" }), (err) => {
    assert.match(err.message, /^Forbidden \(403\)/);
    assert.doesNotMatch(err.message, /Webhook changes/);
    return true;
  });
  // another scope on /webhooks: no hint
  routeHandler = () => ({ status: 403, body: { ...body, required_scope: "webhooks.write" } });
  await assert.rejects(() => client.request({ method: "POST", path: "/webhooks", body: {} }), (err) => {
    assert.doesNotMatch(err.message, /Webhook changes/);
    return true;
  });
  routeHandler = () => ({ status: 200, body: { success: true } });
});

test("402 plan errors are reported as API errors, exit code 1", async () => {
  routeHandler = () => ({ status: 402, body: { success: false, code: "PLAN_UPGRADE_REQUIRED", message: "Upgrade" } });
  const client = new SalesBlinkClient(API_KEY, baseUrl);
  await assert.rejects(() => client.request({ method: "POST", path: "/webhooks", body: {} }), (err) => {
    assert.equal(err.exitCode, 1);
    assert.match(err.message, /^API error 402: .*PLAN_UPGRADE_REQUIRED/);
    return true;
  });
  routeHandler = () => ({ status: 200, body: { success: true } });
});
