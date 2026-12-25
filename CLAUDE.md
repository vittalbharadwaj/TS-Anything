# Working on ts-anything

Phase 1 covers Python to TypeScript recording, replay, gate, and selftest.
The caller supplies the TypeScript implementation. Keep case capture and replay local.
Use only approved dependencies and preserve deterministic case files.

Run `pnpm build`, `pnpm lint`, `pnpm test`, `pnpm coverage`, `pnpm selftest`, and `pnpm proof` before reporting the phase.
Update DECISIONS.md and this file at every phase boundary.

The Phase 1 acceptance fixture is `examples/pyhumps/ts-port/humps`. Keep its inputs independent from its TypeScript implementation and reproduce the gate results before changing its status. Start with the replay diff when a port diverges.

## Phase 2

The CLI supports Python and JavaScript unit migration. Keep switch artifacts and audit entries under the target repository's `ts-port/`. Reproduce the JavaScript proof with `pnpm proof:js`. Run the full `pnpm selftest` before changing bridge receipt or state semantics.

## Phase 3

Use `analyze` to inspect source, then use `profile` with an actual workload. Keep user corrections in `ts-port/rules.json`. A local agent receives the prompt on stdin, plus `TS_ANYTHING_UNIT`, `TS_ANYTHING_ROUND`, and `TS_ANYTHING_PROMPT`. Every switch must originate from a passing gate. Use `selftest --phase 3` to isolate workflow and MCP tests during development.

## Phase 4

Whole-app recordings are protocol fixtures for a real CLI or HTTP server. Keep routing, evidence, and ADRs with the app under `ts-port/`. Rebuild after changing transport code and run `pnpm proof:apps`. Preserve fallback counts and compare response, effect, and database data before allowing lift.

## Phase 5

Use the Go proof and native-overlay selftest for Go recorder or bridge changes. Treat packed artifacts, Homebrew checksums, npm registry availability, and user runtime coverage as separate verification claims. Keep docs/STATUS.md and docs/README-EVIDENCE.md current with the exact commands and outcomes.

## v0.2 proof maintenance

Run the v0.2 proofs with Python 3.12+, a supported Node and Go, after building once. Keep that build in place until every replay exits. Use `python3 proofs/v02/run.py NAME` for each fixture in proofs/v02/archives.json. The optional `--cache DIR` reuses checked archives and vocabularies. Keep source, port and cases independent. Save the command output, including failures, under docs/runs/. Distinguish an implementation translated to TypeScript from one that uses a Node runtime primitive.

Use `python3 proofs/v02/measure.py` to reproduce physical line counts. Identify shared TypeScript and generated code in reports. Label a wrapper Tested even after its gate passes.

Verified requires a 3,000+ line third-party project, an agent-authored port implementation, and no built-in algorithm delegation. Generated translations count as Tested.

## v0.2 hardening

Run `pnpm selftest --phase B` to exercise the mutation gates, recorder failures and adversarial source checks. Run the cumulative selftest before committing the phase. Use `record --check-stability` when repeat execution of the original and any supplied tests is appropriate. The original runs twice and may repeat side effects. Use `pnpm coverage` for the per-file and per-package Vitest report.

## v0.2 distribution

Generate all three distribution formats from the built CLI. Use `pnpm pack:release`, `pnpm selftest:dist`, and on Debian `pnpm pack:deb`. See verification commands in docs/STATUS.md.

## v0.2 documentation

Keep the static guide and root README in sync. Copy the current llms.txt to website/llms.txt, check links and log contents, and use the keyboard and viewport checks in ACCESSIBILITY.md. Use the exact captured numbers in docs/runs/. Generate installer checksums from the final packed archive after documentation changes.

## GitHub launch

Keep the source quick start and [demo evidence](docs/runs/launch.md) together. Rehearse the intentional edit in a disposable copy and keep the recording fixed. Follow docs/GITHUB.md for private setup and docs/LAUNCH.md for draft copy. Get owner approval before uploading or changing visibility. A language stays Tested until its authorship and verification criteria are met.

## Public launch rehearsal

On Linux with Node 22.23.5, changing the pyhumps separator from underscore to hyphen left 973 of 1,150 recorded calls matching. Both diff and gate exited 1. Restoring the port with unchanged cases passed 1,150 recorded and 320 fresh calls. This checks the included port only.
