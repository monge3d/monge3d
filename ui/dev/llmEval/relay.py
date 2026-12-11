#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Monge3D contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Relay of the evaluation bench: HTTP on a Unix socket to HTTPS through an ssh local forward.

Usage: relay.py HOST FORWARD SOCKET
Listens on the Unix socket SOCKET (mode 0600) and sends each request to https://HOST by way of
127.0.0.1:FORWARD, keeping HOST for TLS and the Host header. A Unix socket in the working tree is how
the build container reaches it: the container has no route to the host's loopback, and no TCP port
is opened anywhere.
"""
import http.client
import os
import socket
import socketserver
import ssl
import sys
from http.server import BaseHTTPRequestHandler

HOST, FORWARD, SOCKET = sys.argv[1], int(sys.argv[2]), sys.argv[3]
CTX = ssl.create_default_context()
PASSED = ("content-type", "anthropic-version", "anthropic-beta", "x-api-key", "authorization", "accept")


class Upstream(http.client.HTTPSConnection):
    def connect(self):
        raw = socket.create_connection(("127.0.0.1", FORWARD), self.timeout)
        self.sock = CTX.wrap_socket(raw, server_hostname=HOST)


class Relay(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def address_string(self):
        return "unix"

    def log_message(self, fmt, *args):
        sys.stderr.write("relay: " + fmt % args + "\n")

    def forward(self, data):
        headers = {"Host": HOST}
        for name in PASSED:
            if self.headers.get(name):
                headers[name] = self.headers[name]
        up = Upstream(HOST, timeout=600)
        try:
            up.request(self.command, self.path, body=data, headers=headers)
            resp = up.getresponse()
            body = resp.read()
            self.send_response(resp.status)
            self.send_header("Content-Type", resp.getheader("Content-Type", "application/json"))
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)
        except OSError as err:
            sys.stderr.write("relay: %s\n" % err)
            try:
                self.send_error(502, str(err))
            except OSError:
                pass
        finally:
            up.close()
            self.close_connection = True

    def do_POST(self):
        self.forward(self.rfile.read(int(self.headers.get("Content-Length", 0))))

    def do_GET(self):
        self.forward(None)


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


if os.path.exists(SOCKET):
    os.unlink(SOCKET)
old = os.umask(0o177)
server = Server(SOCKET, Relay)
os.umask(old)
server.serve_forever()
