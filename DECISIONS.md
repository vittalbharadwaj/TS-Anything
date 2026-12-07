# Architecture decisions

## ADR 001 · Verify Python first

Phase 1 exercises an actual language boundary. The proof suite targets all ten public functions from pyhumps 3.8.0. Its upstream archive is hash-pinned and obtained separately from this repository.
JavaScript source support and the other CLI and agent workflows follow in later phases. Go, whole-app migration, and distribution packaging are reserved for v0.2.

## ADR 002 · Preserve graph structure and process observations

A versioned graph represents repeated object identities and cycles. Recorded cases contain the invoked export, arguments, its returned value or error type, and independent stdout and stderr bytes. Error messages are opt-in. Comparisons preserve type and byte differences.

## ADR 003 · Gate current inputs and keep evidence local

The gate requires replay, fresh generated probes when generation is configured, and local quality checks. Gate receipts are written after a successful run and bind the checked files by digest. Hardcoded-answer detection is a source heuristic supplemented by fresh probes.

## ADR 004 · Measure the first port against published source

The proof uses a pinned release rather than a synthetic imitation of a third-party library. It applies the same declared inputs to each of the ten public exports, checks recording reproducibility, then gates the independently written TypeScript implementation with a separate seed. The core coverage runner and TypeScript ESLint parser are approved development dependencies.

Linux and macOS use separate OS isolation adapters. The Cloud workspace has bubblewrap installed but denies user namespace setup. Its proof run uses regular recording, and a separate negative check verifies that requesting isolation stops recording in this environment.
