import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, statSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const entry = join(root, "src", "index.js");

/** Run the CLI with an isolated HOME so tests never touch real credentials. */
function runCli(args, { home } = {}) {
  const fakeHome = home ?? mkdtempSync(join(tmpdir(), "sb-cli-e2e-"));
  const result = spawnSync(process.execPath, [entry, ...args], {
    encoding: "utf8",
    env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, NO_COLOR: "1" },
    timeout: 30000,
  });
  return { ...result, home: fakeHome };
}

test("--help exits 0 and describes the CLI", () => {
  const { status, stdout } = runCli(["--help"]);
  assert.equal(status, 0);
  assert.match(stdout, /CLI for the SalesBlink cold-email outreach platform/);
});

test("--version exits 0 and prints the version", () => {
  const { status, stdout } = runCli(["--version"]);
  assert.equal(status, 0);
  assert.match(stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test("commands requiring auth exit 2 with a helpful message when no key is set", () => {
  const { status, stderr } = runCli(["sequences", "list"]);
  assert.equal(status, 2);
  assert.match(stderr, /API key required/);
  assert.match(stderr, /salesblink config set api_key/);
});

test("config set/get/list/clear round-trips values", () => {
  const home = mkdtempSync(join(tmpdir(), "sb-cli-e2e-"));

  const set = runCli(["config", "set", "api_key", "sb-e2e-test-key"], { home });
  assert.equal(set.status, 0);
  assert.match(set.stderr, /Set api_key/);

  const get = runCli(["config", "get", "api_key"], { home });
  assert.equal(get.status, 0);
  assert.match(get.stdout, /sb-e2e-test-key/);

  const list = runCli(["config", "list"], { home });
  assert.equal(list.status, 0);
  assert.match(list.stdout, /sb-e2e-test-key/);

  const clear = runCli(["config", "clear"], { home });
  assert.equal(clear.status, 0);

  const gone = runCli(["config", "get", "api_key"], { home });
  assert.equal(gone.status, 1);
  assert.match(gone.stderr, /not set|not found|is not set/i);
});

test("config file is written with owner-only (0600) permissions", () => {
  const home = mkdtempSync(join(tmpdir(), "sb-cli-e2e-"));
  const { status } = runCli(["config", "set", "api_key", "sb-perms-check"], { home });
  assert.equal(status, 0);

  const configPath = join(home, ".salesblink", "config.json");
  if (process.platform !== "win32") {
    const mode = statSync(configPath).mode & 0o777;
    assert.equal(mode, 0o600);
  }
  assert.deepEqual(JSON.parse(readFileSync(configPath, "utf8")), { api_key: "sb-perms-check" });
});

// Note: private CLI does not implement --no-verify or key masking.

test("config set of a non-secret key prints the key name", () => {
  const { status, stderr } = runCli(["config", "set", "format", "json"]);
  assert.equal(status, 0);
  assert.match(stderr, /Set format/);
});

test("invalid request bodies are rejected client-side with exit 1 (no network call)", () => {
  // lists create without --name: zod requires `name` — fails before any HTTP request.
  const { status, stderr } = runCli(["--api-key", "sb-x", "lists", "create"]);
  assert.equal(status, 1);
  assert.match(stderr, /Invalid request body/);
  assert.match(stderr, /name/);
});

test("invalid enum values are rejected client-side", () => {
  const { status, stderr } = runCli(["--api-key", "sb-x", "sequences", "status", "--id", "123", "--status", "bogus"]);
  assert.equal(status, 1);
  assert.match(stderr, /Invalid enum value/);
});

test("unknown commands exit non-zero with an error on stderr", () => {
  const { status, stderr } = runCli(["frobnicate"]);
  assert.equal(status, 1);
  assert.match(stderr, /error/i);
});

test("every documented command group appears in --help", () => {
  const { stdout } = runCli(["--help"]);
  for (const group of [
    "config", "lists", "leads", "sequences", "templates", "senders", "inbox",
    "blocklist", "analytics", "inbox-placement", "sent", "opens", "clicks",
    "replies", "reports", "folders", "domains", "signatures", "users",
    "workspaces", "keys", "auth", "billing", "dfy",
    "reply-tags", "tasks", "account", "webhooks",
  ]) {
    assert.match(stdout, new RegExp(`\\b${group}\\b`), `missing command group: ${group}`);
  }
});

test("--version and the User-Agent version match package.json", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf-8"));
  const { stdout } = runCli(["--version"]);
  assert.equal(stdout.trim(), pkg.version);
  const client = readFileSync(join(root, "src", "client.js"), "utf-8");
  assert.match(client, new RegExp(`export const VERSION = "${pkg.version.replace(/\./g, "\\.")}"`));
});
