# Phase B hardening on Linux

| Command                        | Evidence                                                |
| ------------------------------ | ------------------------------------------------------- |
| `pnpm build`                   | [Build output](b-build.log)                             |
| `pnpm lint`                    | [ESLint and Prettier](b-lint.log)                       |
| `pnpm test --reporter=verbose` | [Named tests](b-tests.log)                              |
| `pnpm coverage`                | [Per-file V8 report and package totals](b-coverage.log) |
| `pnpm selftest`                | [Cumulative integration run](b-selftest.log)            |
| `pnpm proof`                   | [Pinned pyhumps regression run](b-pyhumps.log)          |

The mutation fixture represents signed seconds as a clock string. Each of three source recorders captured the same 16 boundary values. Each accepted the correct TypeScript implementation. Each gate rejected the same 12 mutations on recorded behavior, for 36 rejected ports across three languages. Defects include the sign of zero, hour and minute rollover, truncation, field order and padding. A failed gate must remove its receipt.

Four more ports agreed with the JavaScript original on all 16 inputs. The gate rejected a lookup table of pairs, a base64-encoded answer table, a chain of input-specific answers and an unimplemented branch with a template-string error. The checks use syntax and recorded values. A differently constructed table or an unexercised defect can still pass.

A seeded mutator corrupted 36 case files across six categories. A truncated JSON file also failed. A 268,435,457-byte sparse input exercised the 256 MiB file limit. Recording a worker that exited with code 27, one that exceeded its 30-second timeout, and one whose counter changed between captures each failed. The selftest checks prior case and receipt bytes after recording failures. `record --check-stability` compares two runs before replacing existing evidence. It repeats the original's side effects and can only detect differences observed on those runs.

Coverage includes all workspace package TypeScript sources. The V8 report measures the Vitest process and its test workers. The separate CLI selftest, language subprocesses and proof runs have their own logs and contribute no coverage counts. The summary truncates percentages to two decimals to match Vitest.
