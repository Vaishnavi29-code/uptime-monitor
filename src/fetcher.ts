import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import type { LookupFunction } from "node:net";
import {
  BlockedTargetError,
  isBlockedIp,
  parseTargetUrl,
  stripBrackets,
} from "./ssrf";

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface CheckOptions {
  timeoutMs?: number;
  maxRedirects?: number;
}

// Test seams: production code never passes these.
export interface CheckDeps {
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  isBlocked?: (ip: string) => boolean;
}

export interface CheckResult {
  statusCode: number | null;
  responseMs: number;
  finalUrl: string;
  error: string | null;
}

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

async function defaultResolve(hostname: string): Promise<ResolvedAddress[]> {
  return dnsLookup(hostname, { all: true });
}

/** Resolve the host and make sure EVERY address is allowed. */
async function resolveSafe(
  hostname: string,
  deps: CheckDeps
): Promise<ResolvedAddress> {
  const host = stripBrackets(hostname);
  const isBlocked = deps.isBlocked ?? isBlockedIp;
  const literal = isIP(host);

  const addresses: ResolvedAddress[] =
    literal !== 0
      ? [{ address: host, family: literal }]
      : await (deps.resolve ?? defaultResolve)(host);

  if (addresses.length === 0) {
    throw Object.assign(new Error("No DNS records"), { code: "ENOTFOUND" });
  }
  if (addresses.some((a) => isBlocked(a.address))) {
    throw new BlockedTargetError("Address not allowed");
  }

  // Prefer IPv4: many home networks have broken IPv6.
  const sorted = [...addresses].sort((a, b) => a.family - b.family);
  return sorted[0] as ResolvedAddress;
}

function withDeadline<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    });
    promise.then(resolve, reject);
  });
}

/** One request to a pre-checked IP. Reads only the status line and headers. */
function requestOnce(
  url: URL,
  target: ResolvedAddress,
  signal: AbortSignal
): Promise<{ statusCode: number; location: string | undefined }> {
  return new Promise((resolve, reject) => {
    const doRequest = url.protocol === "https:" ? httpsRequest : httpRequest;

    // Force the connection to the IP we already validated (stops DNS rebinding).
    const lookup: LookupFunction = (_hostname, options, callback) => {
      if (options.all) {
        callback(null, [{ address: target.address, family: target.family }]);
      } else {
        callback(null, target.address, target.family);
      }
    };

    const req = doRequest(
      {
        protocol: url.protocol,
        hostname: stripBrackets(url.hostname),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: { "User-Agent": "uptime-monitor/1.0", Accept: "*/*" },
        lookup,
        signal,
        agent: false, // no connection pooling across hosts
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const location = res.headers.location;
        res.on("error", () => {});
        res.destroy(); // never download the body
        resolve({ statusCode, location });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function classifyError(err: unknown): string {
  if (err instanceof BlockedTargetError) return "blocked_target";
  const e = err as { name?: string; code?: string } | null;
  if (
    e?.name === "TimeoutError" ||
    e?.name === "AbortError" ||
    e?.code === "ABORT_ERR"
  ) {
    return "timeout";
  }
  if (e?.code === "ENOTFOUND" || e?.code === "EAI_AGAIN") return "dns_failed";
  if (e?.code === "ECONNREFUSED") return "connection_refused";
  if (e?.code === "ECONNRESET") return "connection_reset";
  if (typeof e?.code === "string" && /CERT|TLS|SSL/i.test(e.code)) {
    return "tls_error";
  }
  return "request_failed";
}

/** Never throws. Always returns a result describing what happened. */
export async function checkUrl(
  rawUrl: string,
  options: CheckOptions = {},
  deps: CheckDeps = {}
): Promise<CheckResult> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxRedirects = options.maxRedirects ?? 3;
  const started = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);
  const elapsed = () => Math.round(performance.now() - started);

  let current = rawUrl;
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const url = parseTargetUrl(current);
      const target = await withDeadline(resolveSafe(url.hostname, deps), signal);
      const { statusCode, location } = await requestOnce(url, target, signal);

      if (REDIRECT_CODES.has(statusCode) && location) {
        current = new URL(location, url).toString(); // validated again next loop
        continue;
      }
      return {
        statusCode,
        responseMs: elapsed(),
        finalUrl: url.toString(),
        error: null,
      };
    }
    return {
      statusCode: null,
      responseMs: elapsed(),
      finalUrl: current,
      error: "too_many_redirects",
    };
  } catch (err) {
    return {
      statusCode: null,
      responseMs: elapsed(),
      finalUrl: current,
      error: classifyError(err),
    };
  }
}