// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Where an endpoint is: on this machine or a private network, or anywhere else, which the part then reaches. */
export type EndpointPlace = "local" | "external";

const ipv4 = (host: string): number[] | null => {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((each) => !/^\d{1,3}$/.test(each) || Number(each) > 255)) return null;
  return parts.map(Number);
};

const localIpv4 = (a: number, b: number): boolean =>
  a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 0 && b === 0);

/** Loopback, a mapped local IPv4 address, unique local or link-local. */
const localIpv6 = (host: string): boolean => {
  if (host === "::1" || host === "::") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(host);
  if (mapped) {
    const [a = 1, b = 0] = ipv4(mapped[1] ?? "") ?? [];
    return localIpv4(a, b);
  }
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
  if (hex) {
    const high = parseInt(hex[1] ?? "0", 16);
    return localIpv4(high >> 8, high & 0xff);
  }
  const first = parseInt(host.split(":")[0] || "0", 16);
  // fc00::/7 unique local (RFC 4193), fe80::/10 link-local.
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
};

/** Loopback, the private ranges of RFC 1918 and RFC 4193, link-local, `localhost` and `.local` names are local; null for no address. */
export function endpointPlace(address: string): EndpointPlace | null {
  if (address.trim() === "") return null;
  let host: string;
  try {
    host = new URL(address.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host.startsWith("[") && host.endsWith("]")) return localIpv6(host.slice(1, -1)) ? "local" : "external";
  const name = host.replace(/\.$/, "");
  if (name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local")) return "local";
  const four = ipv4(name);
  if (four) return localIpv4(four[0] ?? 1, four[1] ?? 0) ? "local" : "external";
  return "external";
}
