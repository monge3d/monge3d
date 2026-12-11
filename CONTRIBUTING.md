# Contributing

The project is at an early stage and its architecture is still being validated, so please open an issue before writing a large change.

## Working on the code

Everything runs in the toolchain container; see [docs/DEV_ENV.md](docs/DEV_ENV.md).

```bash
scripts/build   # compile the engine
scripts/test    # all test suites, engine under ASan and UBSan
scripts/lint    # clang-tidy, type checking, ESLint, licence allowlist, REUSE
```

A change is ready when `scripts/test` and `scripts/lint` both pass.

## Rules

- **Dependencies.** Free software compatible with AGPL-3.0-or-later only. A new dependency needs a licence check first; `scripts/lint` enforces an allowlist for the UI.
- **Geometry library.** No Open CASCADE type may appear in `engine/include/`. That boundary is what allows the library to be upgraded.
- **Tests.** A geometric operation is not done because it works on one simple case. Tests assert measurable facts: volume, area, counts of faces and edges, validity.
- **Comments.** Code explains itself by default. A comment states an invariant, a trap, or a decision and why the alternative was rejected. No narration of what the code used to do, no paraphrase of the next line.
- **Licensing headers.** Every file carries SPDX copyright and licence tags, or is covered by `REUSE.toml`.
- **Unfinished features.** A command that does not work is absent from the interface or visibly marked as simulated.
