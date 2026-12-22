import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { readConfig } from "./config.js";

const DEFAULT_BASE_URL = "https://run.salesblink.io/api/public/v1.0.0";
export const VERSION = "0.5.0";

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_AUTH = 2;
export const EXIT_NOT_FOUND = 3;
export const EXIT_RATE_LIMITED = 4;

export class CliError extends Error {
  constructor(message, exitCode = EXIT_ERROR) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

function maskApiKey(key) {
  if (key.length <= 4) return "****";
  return "****" + key.slice(-4);
}

function nonEmpty(v) {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

const DEFAULT_MAX_RETRIES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SalesBlinkClient {
  constructor(apiKey, baseUrl, retry) {
    const cfg = readConfig();
    const resolved = nonEmpty(apiKey) ?? nonEmpty(cfg.api_key);
    if (!resolved) {
      throw new CliError(
        "API key required. Pass --api-key or run: salesblink config set api_key <key>",
        EXIT_AUTH,
      );
    }
    this.apiKey = resolved;
    this.baseUrl = nonEmpty(baseUrl) ?? nonEmpty(cfg.base_url) ?? DEFAULT_BASE_URL;
    this.retryEnabled = retry ?? false;
    this.maxRetries = DEFAULT_MAX_RETRIES;
    this.userAgent = `salesblink-cli/${VERSION}`;
  }

  async request(opts) {
    // withHeaders (with rawText): return { text, headers } so a caller can read paging headers
    const { method = "GET", path, params, body, file, files, rawText, withHeaders } = opts;
    const url = new URL(`${this.baseUrl}${path}`);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }

    const headers = {
      // SalesBlink expects the raw key in the Authorization header (no "Bearer" prefix).
      Authorization: this.apiKey,
      "User-Agent": this.userAgent,
    };

    let requestBody;
    const fileList = files ?? (file ? [file] : undefined);
    if (fileList && fileList.length > 0) {
      const form = new FormData();
      for (const f of fileList) {
        const buf = readFileSync(f.path);
        form.append(f.field, new Blob([buf]), basename(f.path));
      }
      if (body && typeof body === "object") {
        for (const [k, v] of Object.entries(body)) {
          if (v !== undefined) form.set(k, typeof v === "string" ? v : JSON.stringify(v));
        }
      }
      requestBody = form; // fetch sets the multipart boundary — do not set Content-Type
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      requestBody = JSON.stringify(body);
    }

    let attempt = 0;
    const maxAttempts = this.retryEnabled ? this.maxRetries + 1 : 1;

    while (attempt < maxAttempts) {
      attempt++;

      let response;
      try {
        response = await fetch(url.toString(), { method, headers, body: requestBody });
      } catch (err) {
        throw new CliError(
          `fetch failed: ${err instanceof Error ? err.message : err}\nAttempted URL: ${url.toString()}\nMake sure the server is running and the base URL includes the API path (e.g. http://localhost:8080/api/public/v1.0.0).`,
          EXIT_ERROR,
        );
      }


      if (response.status === 401) {
        const text = await response.text().catch(() => "");
        throw new CliError(
          `Authentication failed (key ${maskApiKey(this.apiKey)}). Check your API key.${text ? " " + text : ""}`,
          EXIT_AUTH,
        );
      }

      // 403 is not always an auth problem: it also covers missing key scopes
      // (INSUFFICIENT_SCOPE), plan limits and blocklisted reply/forward recipients.
      if (response.status === 403) {
        const text = await response.text().catch(() => "");
        let hint = "";
        // webhooks that can send lead data also need leads.read: say so, the server text alone names only the scope
        if (/^\/webhooks(\/|$)/.test(path)) {
          try {
            const err = JSON.parse(text);
            if (err?.code === "INSUFFICIENT_SCOPE" && err?.required_scope === "leads.read") {
              hint = "\nWebhook changes that can send lead data (create, resume, or changing the URL, events, targets, filters or headers) also need leads.read (or leads.write) on the API key.";
            }
          } catch {
            // not JSON: show the raw text only
          }
        }
        throw new CliError(`Forbidden (403): ${text || response.statusText}${hint}`, EXIT_AUTH);
      }

      if (response.status === 404) {
        const text = await response.text().catch(() => "");
        throw new CliError(`Not found: ${path}${text ? " — " + text : ""}`, EXIT_NOT_FOUND);
      }

      if (response.status === 429) {
        const retryAfterHeader = response.headers.get("retry-after");
        const retryAfterSeconds = retryAfterHeader ? parseInt(retryAfterHeader, 10) : undefined;
        const retryAfterDisplay = retryAfterSeconds && !isNaN(retryAfterSeconds) ? `${retryAfterSeconds}s` : "an unknown time";
        const text = await response.text().catch(() => "");

        if (this.retryEnabled && attempt < maxAttempts) {
          const baseDelay = retryAfterSeconds && !isNaN(retryAfterSeconds) ? retryAfterSeconds * 1000 : 1000;
          const delay = baseDelay * Math.pow(2, attempt - 1);
          process.stderr.write(
            `Rate limited. Retry after ${retryAfterDisplay}. Retrying in ${Math.ceil(delay / 1000)}s (attempt ${attempt}/${maxAttempts})...\n`,
          );
          await sleep(delay);
          continue;
        }
        throw new CliError(
          `Rate limited. Retry after ${retryAfterDisplay}.${text ? " " + text : ""}`,
          EXIT_RATE_LIMITED,
        );
      }

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        let hint = "";
        if (response.status === 409) {
          try {
            if (JSON.parse(text)?.code === "IN_USE") {
              hint = "\nSequences still use it, and archiving, deleting or removing it can stop them from working. Re-run with --force only if that is intended (agents: confirm with the user first).";
            }
          } catch {
            // not JSON: show the raw text only
          }
        }
        throw new CliError(`API error ${response.status}: ${text || response.statusText}${hint}`, EXIT_ERROR);
      }

      if (rawText && withHeaders) return { text: await response.text(), headers: response.headers };
      if (rawText) return await response.text();
      const text = await response.text();
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch (parseErr) {
        const contentType = response.headers.get("content-type") || "unknown";
        const preview = text.slice(0, 200).replace(/\s+/g, " ");
        throw new CliError(
          `API returned a non-JSON response (content-type: ${contentType}). The endpoint may be unavailable or returning an error page. Preview: ${preview}`,
          EXIT_ERROR,
        );
      }
    }

    throw new CliError("Max retries exceeded", EXIT_RATE_LIMITED);
  }
}
