// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { endpointPlace } from "./endpoint";

describe("endpointPlace", () => {
  it.each([
    "http://localhost:11434",
    "http://LOCALHOST",
    "http://api.localhost/v1",
    "http://gpu-box.local:8000",
    "http://127.0.0.1:8080",
    "http://127.1",
    "http://10.2.3.4",
    "http://172.16.0.1",
    "http://172.31.255.255",
    "http://192.168.7.20:11434",
    "http://169.254.10.1",
    "http://[::1]:8080",
    "http://[fd12:3456::1]",
    "http://[fc00::5]",
    "http://[fe80::1]",
    "http://[::ffff:192.168.0.3]",
  ])("%s is local", (address) => expect(endpointPlace(address)).toBe("local"));

  it.each([
    "https://api.anthropic.com",
    "https://api.openai.com/v1",
    "http://172.32.0.1",
    "http://172.15.0.1",
    "http://192.169.0.1",
    "http://8.8.8.8",
    "http://[2001:db8::1]",
    "http://[::ffff:8.8.8.8]",
    "http://local.example.com",
    "http://localhost.example.com",
  ])("%s is external", (address) => expect(endpointPlace(address)).toBe("external"));

  it("no address has no place", () => {
    expect(endpointPlace("")).toBeNull();
    expect(endpointPlace("not a url")).toBeNull();
  });
});
