# Command reference

| Command                                             | Required inputs and behavior                                                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `analyze <repo>`                                    | Parse supported language files and rank exported functions by risks and dependencies                                      |
| `profile <repo> -- <workload>`                      | Measure Node files, Python files/modules, or Go test workloads                                                            |
| `bridge <repo> <source-file>`                       | Scaffold `ts-port/<unit>` with test configuration and port stubs                                                          |
| `record <pkg>`                                      | Accept `--inputs`, `--from-tests`, `--messages`, `--pin-clock`, `--sandbox`, and `--seed`. See platform constraints below |
| `diff <pkg>`                                        | Fail when an original observation differs from the candidate                                                              |
| `gate <pkg>`                                        | Replay recorded and fresh inputs, run source guards, then TypeScript, ESLint, and Vitest                                  |
| `bench <pkg>`                                       | Measure matching batches. Reports end-to-end latency, including interpreter or toolchain overhead                         |
| `fuzz <pkg>`                                        | Reject mismatches and write reproducible failing inputs under the unit                                                    |
| `enable <pkg>` / `disable <pkg>`                    | Install or remove a reversible switch backed by a current gate                                                            |
| `report <pkg>`                                      | Write REPORT.md and PR-CARD.md                                                                                            |
| `map [repo]` / `log [repo]`                         | Read migration status and audit events                                                                                    |
| `rules [repo] --add <text>`                         | Persist corrections used in every future `go` prompt                                                                      |
| `go -- <workload>`                                  | Profile, choose a supported export, record, run up to three agent rounds by default, and gate before enable               |
| `mcp` / `setup` / `doctor`                          | Start stdio MCP, configure supported project clients, and inspect local runtime capabilities                              |
| `app record <pkg> --inputs <file>`                  | Capture CLI or HTTP exchanges and optional effects or database dumps                                                      |
| `app front-door <pkg>`                              | Generate the TypeScript router. Add `--serve` to run it                                                                   |
| `app wire <pkg> <selector>`                         | Route a recorded key to a TypeScript handler. Add `--remove` to revert one route                                          |
| `app replay <pkg>` / `app drift <pkg>`              | Replay through the current router or compare the original with the baseline                                               |
| `app lift <pkg>`                                    | Freeze the compiled TypeScript app after zero fallback, quality checks, coverage, and attestations                        |
| `obligations <repo> --check`                        | List captured evidence or report blocked obligations                                                                      |
| `obligations attest <pkg> <family> --reason <text>` | Record the reviewer’s inventory assessment and ADR                                                                        |
| `obligations waive <pkg> <id> --reason <text>`      | Record why a known obligation can be omitted and write its ADR                                                            |
| `selftest`                                          | Execute deliberately wrong ports and migration actions. Use `--phase` to isolate one phase                                |

Go units use `"language": "go"` and specify `module` relative to the root that contains go.mod. Native bridge units also set `goFile`, which `bridge` generates. After enable, use the printed `-overlay=<path>` flag with `go build`, `go run`, or `go test`. Disable removes the source marker and active overlay. Native overlays and test capture require named fixed arguments and a single JSON-compatible return. The Go test suite must avoid concurrent or recursive calls across instrumented exports.

Go source capture works with local modules. The launcher disables automatic toolchain and dependency downloads. Prepare external dependencies in the configured Go cache before recording. Go’s runtime clock is outside the pinning adapter. Sandboxed Go test-suite capture fails closed. The JSON boundary in Go and in-place Python bridges does not preserve arbitrary cyclic graphs.

To gate a unit on every push, add a workflow with an `on: push` trigger, check out the repository, and use the published Gate Action with its `package` input set to the unit directory. The action definition is in action.yml. It runs the released CLI version selected with the `version` input.

## Recorder stability and hardening

Use `record <pkg> --check-stability` to repeat the full original capture, including any test command, before replacing cases. Use it on workloads whose side effects can safely repeat. The recorder compares inputs, return or throw outcomes, stdout and stderr across both runs. A discrepancy fails the recording and retains the previous evidence files. Unit JSON inputs and recordings read through the CLI have a 256 MiB file limit.

Run `pnpm selftest --phase B` for the hardening tests and `pnpm coverage` for the per-package Vitest report.
