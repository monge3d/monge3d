// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later

// 'unsafe-inline' for styles because React and three.js set style attributes; scripts stay limited
// to the page's own files, and workers, a journal's among them, inherit the page's policy.
const directives = (/** @type {string} */ scripts) =>
  [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval'${scripts}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "connect-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

/** The policy of the built pages: a header from the desktop shell, a meta tag on the website. */
export const pageSecurityPolicy = directives("");

/** The development server's module preamble is an inline script; remote code stays refused. */
export const devSecurityPolicy = directives(" 'unsafe-inline'");

/**
 * Sent with every response by the desktop shell and the development server, so that the page is
 * cross-origin isolated and has shared memory (a journal's step held in a function that is not
 * async). Everything the page loads is of its own origin; a meta tag cannot carry these, so the
 * website stays without them.
 */
export const isolationHeaders = Object.freeze({ "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" });

/**
 * Writes the policy into every page as its first tag, so that it holds before any script.
 *
 * @returns {import("vite").Plugin}
 */
export function pagePolicy() {
  let serving = false;
  return {
    name: "page-policy",
    configResolved(config) {
      serving = config.command === "serve";
    },
    configureServer(server) {
      server.middlewares.use((_request, response, next) => {
        for (const [name, value] of Object.entries(isolationHeaders)) response.setHeader(name, value);
        next();
      });
    },
    transformIndexHtml: () => [
      { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: serving ? devSecurityPolicy : pageSecurityPolicy }, injectTo: "head-prepend" },
    ],
  };
}
