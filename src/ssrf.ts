import { BlockList, isIP } from "node:net";

export class BlockedTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedTargetError";
  }
}

const IPV4_RANGES: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

const IPV6_RANGES: Array<[string, number]> = [
  ["::", 96],
  ["64:ff9b::", 96],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
];

const blockList = new BlockList();
for (const [network, prefix] of IPV4_RANGES) {
  blockList.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of IPV6_RANGES) {
  blockList.addSubnet(network, prefix, "ipv6");
}

export function stripBrackets(host: string): string {
  return host.replace(/^\[|\]$/g, "");
}

export function isBlockedIp(input: string): boolean {
  const ip = stripBrackets(input).split("%")[0] ?? "";
  const family = isIP(ip);
  if (family === 0) return true; // not a valid IP, so refuse

  if (family === 6) {
    const lower = ip.toLowerCase();

    // IPv4-mapped IPv6, dotted form: ::ffff:127.0.0.1
    const dotted = lower.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (dotted?.[1]) return isBlockedIp(dotted[1]);

    // IPv4-mapped IPv6, hex form (what URL parsing produces): ::ffff:7f00:1
    const hex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex?.[1] && hex[2]) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      return isBlockedIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
  }

  return blockList.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/** Checks a URL without any network access. Throws BlockedTargetError. */
export function parseTargetUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedTargetError("Invalid URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BlockedTargetError("Only http and https are allowed");
  }
  if (url.username || url.password) {
    throw new BlockedTargetError("Credentials in URLs are not allowed");
  }

  const host = stripBrackets(url.hostname).toLowerCase().replace(/\.$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new BlockedTargetError("Host not allowed");
  }
  if (isIP(host) !== 0 && isBlockedIp(host)) {
    throw new BlockedTargetError("Address not allowed");
  }

  return url;
}