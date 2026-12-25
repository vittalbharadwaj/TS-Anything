<img src="docs/mark.svg" width="64" height="64" alt="">

# ts-anything

[![CI](https://github.com/vittalbharadwaj/TS-Anything/actions/workflows/ci.yml/badge.svg)](https://github.com/vittalbharadwaj/TS-Anything/actions/workflows/ci.yml)

Created by [Vittal Bharadwaj](https://github.com/vittalbharadwaj) · [Website](https://vittalbharadwaj.github.io/TS-Anything/)

**Catch behavior changes when you port Python, JavaScript or Go to TypeScript.**

You or an AI agent write the TypeScript. ts-anything records what the original does, runs the same calls against your port and shows where they disagree. A passing gate proves agreement on tested inputs only.

**Status** · Python, JavaScript and Go are **Tested**. **None are Verified.** The large proofs use generated translations or native codecs. See [language criteria](#languages) and [run logs](#results).

Inspired by Rust Anything; not affiliated with it.

[▶ Watch the 45-second demo](https://vittalbharadwaj.github.io/TS-Anything/#demo)

## Quick start from source

Use a trusted checkout. From the repository root, you'll need Node 20.19+ on the 20.x line or Node 22.12+ on the 22.x line, pnpm 10, Python 3.10+, curl and tar. The example downloads and runs third-party Python code. Go 1.22+ is needed for Go recording and the full selftest.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm ts-anything doctor
pnpm proof
```

`doctor` reports available tools. Check its sandbox result separately. This example runs without sandboxing. `proof` checks the SHA-256 of pyhumps 3.8.0, records ten exports twice, compares the recordings byte for byte and gates the included TypeScript port. To use a local archive, set `PYHUMPS_ARCHIVE` to its path.

On Linux with Node 22.23.5 and Python 3.12.14, the [quick start](docs/runs/launch.md) produced these lines.

```text
PASS recorded replay 1150/1150
PASS fresh generated replay 320/320
PASS gate
```

## Try it

What happens if a port turns `v3Lus8B` into `v3-lus8-b` instead of `v3_lus8_b`? In a disposable checkout after the quick start, give your agent this prompt.

> In examples/pyhumps/ts-port/humps/src/port.ts, change the decamelize separator from an underscore to a hyphen. Run pnpm ts-anything diff examples/pyhumps/ts-port/humps and then gate on the same unit. Show the mismatch for v3Lus8B. Undo only your edit and rerun gate. Leave cases.json untouched.

See the [demo script and launch drafts](docs/LAUNCH.md), [private GitHub setup](docs/GITHUB.md) and [platform and distribution status](docs/STATUS.md).

## How it works

1. **Record** calls from explicit inputs, generated domains or instrumented tests. Capture return values, errors and both output streams.
2. **Compare** the TypeScript exports with those observations. Use the smallest failing example to refine the implementation.
3. **Gate** the candidate with recorded replay, source checks, fresh inputs where available, strict TypeScript, ESLint and Vitest. The receipt is bound to the source, configuration, tests, cases and port.
4. **Switch** a unit after a passing gate. For an app, wire one route at a time and count how many requests still reach the original.

## Results

These Linux runs cover the APIs named below. Each fixture links to its full run log. Timings are median batch milliseconds across three rounds, including runtime startup, serialization and Go build work. They describe those runs only.

| Source and run log                                             | Recorded matches | Fresh matches |    Original / port ms |
| -------------------------------------------------------------- | ---------------: | ------------: | --------------------: |
| [Python · Snowball 3.0.1](docs/runs/a-snowball-vocabulary.log) |    12,176/12,176 |         64/64 | 8,839.422 / 4,665.262 |
| [JavaScript · pako 2.1.0](docs/runs/a-pako-release.log)        |    10,064/10,064 |         32/32 | 6,190.759 / 4,725.589 |
| [Go · Snowball v0.9.0](docs/runs/a-go-stemmers-vocabulary.log) |    18,264/18,264 |         96/96 | 3,251.209 / 2,583.344 |
| [Go · Brotli v1.1.1](docs/runs/a-brotli-release.log)           |      5,064/5,064 |         32/32 | 3,370.110 / 2,180.065 |

| Application and run log                           | Recorded matches | Fallback before lift |
| ------------------------------------------------- | ---------------: | -------------------: |
| [base58 2.1.1 CLI](docs/runs/a-base58-02.log)     |      5,000/5,000 |            5,000 → 0 |
| [RangeHTTPServer 1.4.0](docs/runs/a-range-04.log) |      5,000/5,000 |            5,000 → 0 |

Both lifted applications served a call with the original entry point removed. Use `pnpm proof:large --help` to choose a fixture and `pnpm proof:large range` to reproduce the static-file HTTP run. The large proofs require Python 3.12+ and Node 22. The small pyhumps proof matched 1,150 recorded and 320 fresh calls.

The deliberately delayed Python-to-TypeScript control ran slower. Its median batch took 331.042 ms against 129.474 ms for the original. The [selftest log](docs/runs/c-selftest.log) includes the three-round measurement and the behavioral mutations. See the [evidence index](docs/README-EVIDENCE.md) for the checks behind these claims.

## Languages

| Source     | Status | Scope of the large proof                                                           |
| ---------- | ------ | ---------------------------------------------------------------------------------- |
| Python     | Tested | English and Serbian stemming from compiler-generated Snowball state machines       |
| JavaScript | Tested | Mechanically translated pako compression and Node zlib decompression               |
| Go         | Tested | French, Portuguese and Spanish Snowball translations and Node zlib Brotli decoding |

**Verified** requires a passing third-party project of at least 3,000 source lines, an agent-authored implementation and no delegation of the algorithm to a built-in. All three languages are **Tested**. The translated implementations and native wrappers fall outside that verification rule.

## Port one of your own modules

Create `<repo>/ts-port/<unit>/ts-anything.json` and the TypeScript file `<repo>/ts-port/<unit>/src/port.ts`. The original and TypeScript modules export functions of the same names. For example, a repository with `original/converter.py` and a `scale` function can use this configuration.

```json
{
  "source": "../../original",
  "module": "converter",
  "port": "src/port.ts",
  "casesPerTarget": 64,
  "targets": {
    "scale": [{ "kind": "integer", "min": -100, "max": 100 }]
  }
}
```

Each target lists a domain for each positional parameter. Supported domains are an integer range, a string alphabet and length range, or `{ "kind": "pick", "values": [...] }`. An empty array generates calls with no parameters. A `null` domain uses only supplied or test-suite cases. The unit needs a strict `tsconfig.json` that includes its implementation, an ESLint flat config available to the unit, and a Vitest suite.

```sh
pnpm ts-anything record /path/to/repo/ts-port/unit --inputs ./inputs.json --pin-clock
pnpm ts-anything diff /path/to/repo/ts-port/unit
pnpm ts-anything gate /path/to/repo/ts-port/unit
```

An inputs file is an array such as `[{ "target": "scale", "args": [7] }]`. To capture calls made by the original's test suite, use `record <pkg> --from-tests -- python -m unittest discover` or another Python module or script supported by the interpreter configured for the unit. Add `--messages` when error text is part of the API contract. Error types and both output streams are always compared. Each successful gate writes a content-bound `gate.json` alongside `cases.json`.

## Limitations

- Case files preserve graphs, including cycles and aliases, and distinguish null, undefined, NaN, signed zero, and BigInt. They also support timezone-aware millisecond dates, bytes, maps, and sets. Python has no undefined value. Python set ordering follows the capture runtime. String-key dictionaries follow JavaScript property enumeration rules. Tuples are represented as arrays.
- Graphs exclude functions, class instances, accessors, symbols, sparse arrays, and opaque runtime handles. Python maps and sets must have hashable decoded keys or members. A TypeScript implementation belongs under `src/` and is loaded as ESM.
- Test capture instruments configured synchronous module exports. Test setup, external processes, keyword-only calls, and asynchronous activity outside the call are outside the replay model. Unit replay compares returns, thrown error types, and per-call output. Native writes that bypass Node's streams fail the replay protocol.
- Clock pinning covers wall-clock timestamps and the shared `random.random()` / `Math.random()` stream. OS entropy, monotonic clocks, third-party random generators, and scheduling can still vary. The result covers the cases exercised against the specific revisions. The source check detects common forms of pasted answers and the gate probes additional inputs when the generator can supply them.

## Security and privacy

The CLI stores recordings and audit data locally. Arguments, stdout, stderr, exception messages and HTTP exchanges can all contain credentials or personal data. Review the files before sharing them. An agent command or a program you run can make its own network requests. Use `record --check-stability` only when the original and its tests can safely run twice.

The tool executes the source, candidate, and local quality configuration. Use trusted projects. `record --sandbox` requires bubblewrap on Linux or sandbox-exec on macOS and fails closed on backend errors. It applies a read-only source mount or write restrictions, network isolation, and CPU and wall-clock limits to Python recording. For a sandboxed recording the gate also requires isolation for fresh Python probes. TypeScript replay and quality commands run as local subprocesses.

## Unit migration commands

| Command                             | What it does                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `record <pkg>` / `diff <pkg>`       | Capture observations or compare the candidate                                                             |
| `gate <pkg>`                        | Require matching behavior and passing quality checks                                                      |
| `analyze <repo>` / `profile <repo>` | Rank source units or measure a workload                                                                   |
| `go` / `rules`                      | Run agent rounds or record project guidance                                                               |
| `setup` / `doctor` / `mcp`          | Configure clients, check runtimes or start the stdio server                                               |
| `app` / `obligations`               | Record, wire, replay, check obligations, lift or detect drift                                             |
| `selftest`                          | Run the built-in positive and negative controls                                                           |
| `bridge <repo> <source-file>`       | Creates a unit with TypeScript stubs and local quality configuration                                      |
| `enable <pkg>` / `disable <pkg>`    | Applies or removes one switch in the original module after gate                                           |
| `fuzz <pkg>`                        | Replays newly generated cases and saves inputs that disagree                                              |
| `bench <pkg>`                       | Measures the median batch time for each implementation, including original runtime and toolchain overhead |
| `report <pkg>`                      | Writes a Markdown report and pull request card                                                            |
| `map [repo]` / `log [repo]`         | Reads unit status and the append-only audit                                                               |

JavaScript supports ESM and CommonJS calls. Go exposes package-level functions, with a native switch through Go build overlays. For a JavaScript test entry script, use `record <pkg> --from-tests -- node tests.mjs`. In-place switching supports named ESM function declarations and CommonJS exports. The Python in-place adapter accepts positional, unaliased JSON data and forwards output and exceptions. Direct record and replay also support the case file's graph values. A switch deploys the compiled revision attested by the gate receipt.

Run `pnpm proof:go` for the pinned Go library. Run `pnpm proof:js` to reproduce the `escape-string-regexp@5.0.0` result. The archive is SHA-256 pinned and can be supplied locally with `ESCAPE_ARCHIVE`.

## Work with a coding agent

```sh
pnpm ts-anything analyze /path/to/repo
pnpm ts-anything profile /path/to/repo -- python workload.py
pnpm ts-anything rules /path/to/repo --add "Preserve the public error type"
pnpm ts-anything go --repo /path/to/repo --agent "your-local-agent" -- python workload.py
```

`analyze` parses source files without loading the application. `profile` executes the supplied workload and reports measured in-repository function time. `go` selects a sampled export, scaffolds and records it, sends each agent round the current prompt and corrections, and switches it on only after a passing gate. Provide `--domains` or `--inputs` when a generator cannot be inferred safely from a signature. The default cap is three rounds. When an agent command is absent, `go` saves the prompt to the unit.

`setup [repo]` adds the local stdio MCP server to project configuration for Claude Code, Codex, Cursor, Gemini CLI, and OpenCode. Use `--client` to select one. `mcp` starts the server directly and `doctor` checks runtimes and OS sandbox availability.

## Move a whole application

Create `<repo>/ts-port/<app>/app.json` with a `kind` of `cli` or `http` and an `original` executable and argument array. The command runs from `source`, which defaults to the repository root. HTTP originals listen on the loopback port supplied in `PORT` or `TS_ANYTHING_PORT`. Each isolated recording has its own `TS_ANYTHING_STATE` directory.

```sh
pnpm ts-anything app record /path/to/ts-port/app --inputs scenarios.json
pnpm ts-anything app front-door /path/to/ts-port/app
pnpm ts-anything app wire /path/to/ts-port/app 'GET /items'
pnpm ts-anything app replay /path/to/ts-port/app
pnpm ts-anything obligations /path/to/repo --check
pnpm ts-anything app lift /path/to/ts-port/app
```

Implement the generated `src/app.ts` handler before wiring it. CLI cases supply argv and optional base64 stdin. HTTP cases supply a method, local path, headers, and optional base64 body. `app front-door --serve` runs the same routing logic for live traffic. When a route is wired, the request executes only in that handler. Before lift, an unwired request uses the original.

Use `--effects http,smtp` to capture HTTP calls and SMTP messages with local fixtures, and `--db-dump <command>` to compare exact bytes after each interaction. `app drift` reruns the original against the baseline. Lift requires a current, fully matching replay with zero fallback, passing source and quality checks, and obligation coverage or an ADR-backed waiver. Each obligation family requires an explicit attestation. Static inventory is approximate and the attestation records the reviewer’s assessment of completeness.

Run `pnpm proof:apps` to exercise a small CLI and HTTP fixture, including drift detection and refusal to lift while fallback remains.
