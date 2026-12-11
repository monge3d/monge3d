# Security and privacy

## The distributed software

- Works without a network. No CDN, no remote asset, no tracker, no third-party reporting, no automatic connection.
- No account.
- The desktop shell will follow Electron's security practices: context isolation, minimal permissions, no Node.js exposed to interface content. This is a requirement, not yet an implementation.

## Dependencies and licences

- Original code is AGPL-3.0-or-later.
- Dependencies must be free software compatible with it. Third-party licences and notices are kept.
- `scripts/lint` checks the licences of the UI's shipped dependencies against an allowlist and checks REUSE compliance of the repository's own files.
- System libraries linked by the engine come from Ubuntu 24.04 packages: Open CASCADE is LGPL-2.1 with an exception.

## Development environment

The guarantees are listed in [DEV_ENV.md](DEV_ENV.md) and verified by `scripts/check-env`.

## Secrets

The repository needs none. Any future secret (signing key, forge token) stays outside the working tree and is never committed, printed or pasted.

## Reporting a vulnerability

There is no public release yet. A contact address will be added before the first one.
