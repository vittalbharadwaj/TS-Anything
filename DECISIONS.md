# Architecture decisions

## ADR 001 · Verify Python first

Phase 1 exercises an actual language boundary. The proof suite targets all ten public functions from pyhumps 3.8.0. Its upstream archive is hash-pinned and obtained separately from this repository.
JavaScript source support and the other CLI and agent workflows follow in later phases. The initial sequence reserved Go, whole-app migration, and distribution packaging for v0.2. The approved full build moved those features into Phases 4 and 5.

## ADR 002 · Preserve graph structure and process observations

A versioned graph represents repeated object identities and cycles. Recorded cases contain the invoked export, arguments, its returned value or error type, and independent stdout and stderr bytes. Error messages are opt-in. Comparisons preserve type and byte differences.

## ADR 003 · Gate current inputs and keep evidence local

The gate requires replay, fresh generated probes when generation is configured, and local quality checks. Gate receipts are written after a successful run and bind the checked files by digest. Hardcoded-answer detection is a source heuristic supplemented by fresh probes.

## ADR 004 · Measure the first port against published source

The proof uses a pinned release rather than a synthetic imitation of a third-party library. It applies the same declared inputs to each of the ten public exports, checks recording reproducibility, then gates the independently written TypeScript implementation with a separate seed. The core coverage runner and TypeScript ESLint parser are approved development dependencies.

Linux and macOS use separate OS isolation adapters. The Cloud workspace has bubblewrap installed but denies user namespace setup. Its proof run uses regular recording, and a separate negative check verifies that requesting isolation stops recording in this environment.

## Phase 2 acceptance criteria

- Record the pinned third-party JavaScript package `escape-string-regexp@5.0.0` and check its archive SHA-256 before executing it. Require at least 500 distinct cases, identical bytes on a second capture, and a passing TypeScript gate. Exercise JavaScript test-suite capture separately.
- Exercise Python and JavaScript bridge scaffolds on executable fixtures. A scaffold must fail gate. A completed, gated port must switch through the original entry point, preserve output and errors, and restore the original file byte-for-byte on disable. Refuse stale or missing gate evidence and modified switch blocks.
- Measure original and port end-to-end latency from repeated calls. Plant a slower port and require the measured report to label it slower. Require fuzz to detect an error on an input outside the recording and persist a reproducible case.
- Generate a map and Markdown and PR reports from current evidence. A changed port must be shown as stale. Verify audit entries append across recording, gates, benchmarks, fuzz failures, and switches.
- Build, lint, tests, selftest, and core coverage above 85% must pass before Phase 3. Record the observed outputs and make a conventional commit.

Phase 2 evidence on Linux and Node 22: JavaScript matched 609/609 recorded and 32/32 fresh cases. Python regression proof matched 1,150/1,150 recorded and 320/320 fresh cases. Two bridge fixtures each rejected 12/12 planted fuzz failures and refused a stale switch. The deliberately delayed 9-case port measured 319.848 ms versus 107.825 ms for the original over three batches. The audit test retained 18 events. Core line coverage was 99.56%, and 13/13 Vitest tests and the full selftest passed.

## Phase 3 acceptance criteria

- Analyze a repository with a module that throws on import. Produce stable unit, dependency, and risk results without executing that module.
- Detect an exercised function in a real CPU workload and reject an unsuccessful or unsupported workload without scaffolding a unit.
- Run an agent fixture that produces an incorrect port and then fixes it. Require the first gate to fail, the second to pass, and enable only after the passing gate. Show that an exhausted one-round run leaves callers on the original. Apply a persisted correction to every generated prompt.
- Connect an MCP SDK client over stdio, list tools, run static analysis, and require a failing gate to return an MCP error. Generate and check all five client configurations while preserving existing entries. Doctor must distinguish usable runtimes from unavailable sandbox isolation.
- Build, lint, tests, all cumulative selftests, and core coverage above 85% must pass before Phase 4.

Phase 3 evidence on Linux: static analysis returned identical plans without importing the planted failing module. Python measured 600 compute calls and 45.443 ms self time. A separate Node 20 run collected 38 in-repository samples and 77.228 ms self time. The workflow rejected round 1, enabled after round 2, and left the exhausted fixture untouched. Five client configurations passed the conflict and repeatability checks. A real SDK client listed 15 MCP tools and received a failing gate as an MCP error. Build, lint, 13/13 tests, all cumulative selftests, and 99.56% core line coverage passed.

## Phase 4 acceptance criteria

- Run an actual published CLI executable from a versioned, SHA-256-checked source archive, and a small HTTP service over loopback. Record real exit codes, output bytes, HTTP status, headers, and bodies. Show exact before-and-after fallback counts and require zero fallback before lift. Run a lifted entry with the original entry point removed.
- Capture HTTP and SMTP calls to local fixtures and each post-interaction database dump. A port that changes any one of those obligations must fail replay even if the client-facing response matches.
- Refuse early lift, stale evidence, unresolved obligation families, and tampered or unmatched wiring. Require explicit attestations or waivers with ADR files. Detect original drift independently of the TypeScript route table.
- Build, lint, tests, cumulative selftest, and core coverage above 85% must pass before Phase 5. Keep command-by-command proof reproducible from the checkout.

Phase 4 proof on Linux: the pinned is-docker CLI matched 3/3 exchanges as fallback fell from 3/3 to 0/3. The HTTP ledger matched 5/5 exchanges as fallback fell from 5/5 to 3/5 to 0/5. The lifted CLI reproduced exit code 2 and the lifted HTTP server served a real request with their original entry points removed. Replay rejected separate HTTP, SMTP, and database mutations. Drift detected the changed original response. Lift rejected fallback, stale evidence, and missing obligation decisions.

## Phase 5 acceptance criteria

- Record a versioned, SHA-256-pinned public Go utility, repeat acquisition of case bytes, and require a Go-to-TypeScript gate on at least 500 distinct cases. Execute a native Go bridge through the generated build overlay and restore the original file on disable. Reject a wrong TypeScript port and invalid or stale bridge evidence.
- Build and run the cumulative selftests on Linux with Node 20 and 22. Keep core coverage above 85%. Include CI for Linux, macOS, and Windows, a reusable gate Action, Changesets release automation, and npm provenance.
- Pack an installable CLI, install the tarball into a clean npm prefix, and exercise both its executable and npx. Include Docker and Homebrew distributions. Record exact commands for any unavailable platform or publication verification.
- Complete the requested project documents, verification status, v0.1.0 checklist, and a claim-to-evidence index for the README. Commit only after the available verification and proof commands pass.

Phase 5 evidence on Linux: Node 20.20.2 and 22.23.5 each passed all 13 Vitest tests and all five selftest phases. The pinned Go port matched 606/606 recorded and 32/32 fresh cases. Selftest verified a real CPU profile, the native build overlay, test-suite call capture, byte restoration, and stale switch rejection. The packed npm CLI and npx both ran locally and the installed CLI gated the JavaScript fixture. The provenance dry run passed. Docker package creation worked, and the final runtime install failed with ENOSPC. Docker execution, the remote platform matrix, Homebrew installation, and registry publication remain unverified.

Vitest counts the 13 tests under tests/ and V8 measures packages/core/src/. The phase selftests, third-party proofs, CLI, recorder adapters, bridges, and MCP code are outside that coverage report. There were no Phase 2–5 changes to the measured core files or to those 13 Vitest definitions.

The release workflow uses explicit dispatch. Pushing source to GitHub runs CI without starting registry publication.

## v0.2 Phase A acceptance criteria

- Verify pinned source archive SHA-256 before running each upstream. Identify the production source files backing each port, the line-count method, API scope and runtime. Require more than 3,000 source lines per language and at least 5,000 distinct recorded calls per unit gate. Keep test data independent from the candidate.
- Record and replay at least 100 distinct exchanges for each third-party CLI and HTTP server, target 5,000, demonstrate fallback reaching zero, lift, and exercise the lifted entry with the original unavailable.
- Keep command output and observed failures and fixes in docs/runs/. Run build, lint, tests, coverage and selftest before committing and advancing. Reserve Verified in v0.2 for completed large-project proofs.

Phase A passed on Linux. Python Snowball, JavaScript pako, Go Snowball and the additional Go Brotli adapter matched 12,176, 10,064, 18,264 and 5,064 recorded calls respectively. Both application proofs matched 5,000 exchanges, reached zero fallback and ran after the original entry was removed. Label mixed or native-backed codec proofs Tested. Report authored TypeScript separately from generated translation output and identify shared runtime code. Build, lint, 16 Vitest tests, 99.56% core line coverage and the cumulative selftest passed. See [Phase A runs](docs/runs/phase-a.md).

The clarified authorship rule excludes mechanically translated implementations from Verified. All three languages are Tested. See the compiler provenance in docs/STATUS.md.

## v0.2 Phase B acceptance criteria

- Reject at least 30 behavior mutations using actual gates across Python, JavaScript and Go, with a passing control for each.
- Exercise malformed recordings, oversized inputs, an original that times out, a crashed original and an unstable original. Confirm failure preserves complete prior evidence.
- Reject hidden lookup pairs, encoded answers, chains of recorded-input branches and template-message stubs. Keep legitimate controls passing.
- Publish V8 coverage for every workspace package with the measurement boundary, retain core coverage above 85%, and pass build, lint, tests and cumulative selftest.

Phase B Linux results: each correct clock port matched 16/16 inputs. All 36 mutated ports failed recorded replay. Four more ports passed replay and failed source inspection. Stability checking is opt-in because repeating a workload can repeat its side effects. The seeded case-file tests, oversized-file check and worker failure tests are part of the cumulative selftest. All 19 Vitest tests passed. Core line coverage was 458/460 (99.56%), and the all-package Vitest line coverage was 14.26%. See the [results and command logs](docs/runs/phase-b.md).

## v0.2 Phase C acceptance criteria

Require six OS/Node jobs, matching distribution checksums, a native Debian build, a Docker CLI smoke run, and passing build, lint, tests and selftest. Record remaining platform checks in docs/STATUS.md.

The Linux amd64 Docker build produced a 595,192,784-byte image. The Docker CLI and the extracted Debian CLI both printed 0.1.0. Build, lint and 19 Vitest tests passed. The manifest selftest rejected all three planted errors. Use the release archive generated with the reviewed source and regenerate the formula and Scoop manifest together. [Phase C evidence](docs/runs/phase-c.md)

The cumulative selftest passed, including 12 rejected mutations for each of Python, JavaScript and Go. The worker crash, timeout and unstable-capture checks retained prior evidence.

## v0.2 Phase D acceptance criteria

Provide a README and a standalone static site with the same setup, prompt, command reference, scope, language labels, privacy guidance and six linked large-proof logs. Check local links and compare the embedded logs with the original files. Exercise keyboard navigation and narrow and wide layouts. Include agent guidance, an original mark, accessibility and contributor guidance, change history, license, issue forms and a pull request template. Keep untested distribution and accessibility claims explicit.

The documentation site works without client-side JavaScript. Its 11 guide sections follow the README, and the six large-proof logs and cumulative selftest log ship with the site. Chromium exercised keyboard skip navigation, the results link and the pako log at 320, 390 and 1440 CSS pixels. Manual screen-reader and platform checks remain in docs/STATUS.md. The release version stays at 0.1.0 until the pending minor Changeset is applied.

## GitHub launch preparation

Use a source checkout as the entry point. The local pyhumps gate matched 1,150 recorded and 320 fresh calls. An underscore-to-hyphen edit broke 177 recorded cases and restoring the line passed with the same recording. Preserve the existing MIT license and upstream notices. Document history exposure without rewriting it. Require review of all six hosted CI jobs before a public launch. See [rehearsal and privacy findings](docs/runs/launch.md).

## Public launch rehearsal

On Linux with Node 22.23.5, changing the pyhumps separator from underscore to hyphen left 973 of 1,150 recorded calls matching. Both diff and gate exited 1. Restoring the port with unchanged cases passed 1,150 recorded and 320 fresh calls. This checks the included port only.
