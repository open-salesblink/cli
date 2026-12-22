import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const entry = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "index.js");

// Three export pages, linked by X-Next-Cursor, each starting with a BOM and the header row.
const PAGES = {
  "": { body: "\uFEFFemail,name\na@x.co,A\nb@x.co,\"B, Jr\"\n", next: "c2" },
  c2: { body: "\uFEFFemail,name\nc@x.co,C\n", next: "c3" },
  c3: { body: "\uFEFFemail,name\n", next: null },
};

let server;
let baseUrl;
let seen = [];

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    seen.push(url.pathname + url.search);
    const cursor = url.searchParams.get("cursor") ?? "";
    // /sequences/loop/: the API hands back a cursor it gave before. /sequences/endless/: a new cursor every time.
    // /sequences/odd/: a cursor that needs shell quoting.
    const page = url.pathname.includes("/loop/")
      ? { body: "\uFEFFemail\na@x.co\n", next: cursor === "k2" ? "k1" : cursor === "k1" ? "k2" : "k1" }
      : url.pathname.includes("/endless/")
        ? { body: "\uFEFFemail\na@x.co\n", next: `n${seen.length}` }
        : url.pathname.includes("/odd/")
          ? { body: "\uFEFFemail\na@x.co\n", next: "it's a&b" }
          : PAGES[cursor];
    const headers = { "content-type": "text/csv; charset=utf-8", "x-total-count": "3" };
    if (page.next) headers["x-next-cursor"] = page.next;
    res.writeHead(200, headers);
    res.end(page.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function run(args) {
  seen = [];
  const home = mkdtempSync(join(tmpdir(), "sb-cli-export-"));
  const out = join(home, "out.csv");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [entry, "--api-key", "sb-test", "--base-url", baseUrl,
      "sequences", "export", "--id", "s1", "--output", out, ...args], {
      env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: "1" },
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => {
      let csv = null;
      try { csv = readFileSync(out, "utf-8"); } catch { /* no file written */ }
      resolve({ status, stderr, csv, requests: [...seen] });
    });
  });
}

test("sequences export --all follows X-Next-Cursor and keeps one header row", async () => {
  const r = await run(["--all"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.requests, ["/sequences/s1/export", "/sequences/s1/export?cursor=c2", "/sequences/s1/export?cursor=c3"]);
  assert.equal(r.csv.replace(/^\uFEFF/, ""), "email,name\na@x.co,A\nb@x.co,\"B, Jr\"\nc@x.co,C\n");
  assert.doesNotMatch(r.stderr, /More leads remain/);
});

test("sequences export without --all saves one page and prints the next cursor", async () => {
  const r = await run([]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.requests.length, 1);
  assert.match(r.stderr, /--cursor c2/);
});

test("sequences export --cursor starts at that page", async () => {
  const r = await run(["--cursor", "c2"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.requests, ["/sequences/s1/export?cursor=c2"]);
  assert.match(r.stderr, /--cursor c3/);
});

test("sequences export refuses --cursor with --all before any request", async () => {
  const r = await run(["--all", "--cursor", "c2"]);
  assert.notEqual(r.status, 0);
  assert.equal(r.requests.length, 0);
  assert.match(r.stderr, /--cursor or --all/);
});

test("sequences export --all stops when the API repeats a cursor, and saves nothing", async () => {
  const r = await run(["--id", "loop", "--all"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /returned the cursor k1 twice/);
  assert.equal(r.csv, null);
  assert.deepEqual(r.requests, ["/sequences/loop/export", "/sequences/loop/export?cursor=k1", "/sequences/loop/export?cursor=k2"]);
});

test("sequences export --all stops after 1000 pages", async () => {
  const r = await run(["--id", "endless", "--all"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /after 1000 pages/);
  assert.equal(r.requests.length, 1000);
  assert.equal(r.csv, null);
});

test("sequences export quotes a next-page cursor that needs it", async () => {
  const r = await run(["--id", "odd"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /--cursor 'it'\\''s a&b'/);
});
