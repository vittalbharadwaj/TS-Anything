# ts-anything

Move a Python, JavaScript, or Go utility to TypeScript with a replayable record of how the original behaves. Capture its output and edge cases while it still runs, then show exactly where a candidate port disagrees. Your coding agent writes the TypeScript. The tool gives it concrete failures to fix and gives reviewers a repeatable acceptance check.

## Install

Build from a checkout with `pnpm install --frozen-lockfile` and `pnpm build`. The npm archive is built with `pnpm pack:release`. Once v0.1.0 is published, use `npm i -g ts-anything` or `npx ts-anything`.

Give your coding agent this prompt:

> Install ts-anything, run `ts-anything go -- <slow command>` and finish the port until `ts-anything gate` passes.

For Docker, Homebrew, and platform checks, see [Verification status](docs/STATUS.md). The [evidence index](docs/README-EVIDENCE.md) links claims to their tests and proof commands.

## Run the Python proof

Use Node 20.19+ or 22.12+, pnpm 10, Python 3.10+, and `curl` and `tar` to fetch and unpack the proof fixture.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm proof
pnpm selftest
```

The proof downloads the SHA-256-pinned source archive for [pyhumps 3.8.0](https://pypi.org/project/pyhumps/3.8.0/), a 288-line Python package. Its TypeScript port implements all ten public exports. The runner records the same corpus twice, requires byte-identical recordings, compares the port, then runs the gate against the recording and fresh inputs. Set `PYHUMPS_ARCHIVE=/path/to/pyhumps-3.8.0.tar.gz` to use a local archive. The recorder and gate operate locally with zero telemetry. The complete selftest also requires Go.

## Results

| Source                                       | Status            | Recorded calls | Fresh gate probes |
| -------------------------------------------- | ----------------- | -------------: | ----------------: |
| pyhumps 3.8.0, all ten public exports        | Verified on Linux |  1,150 / 1,150 |         320 / 320 |
| escape-string-regexp 5.0.0, default export   | Verified on Linux |      609 / 609 |           32 / 32 |
| agnivade/levenshtein v1.2.1, ComputeDistance | Verified on Linux |      606 / 606 |           32 / 32 |

The pyhumps recording includes 760 seeded cases and 390 curated calls. Two captures produced identical case files. `selftest` confirms that both diff and gate reject ten deliberate behavior changes and that gate rejects seven additional quality failures. Test-suite capture is exercised separately with a Python unittest fixture. The pyhumps proof uses generated and supplied inputs.

The Cloud host blocks bubblewrap namespace setup. On that host, `--sandbox` exits with an error before running the original. Successful Linux sandboxing and the macOS backend still need platform verification.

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

## Verification scope

- Case files preserve graphs, including cycles and aliases, and distinguish null, undefined, NaN, signed zero, and BigInt. They also support timezone-aware millisecond dates, bytes, maps, and sets. Python has no undefined value. Python set ordering follows the capture runtime. String-key dictionaries follow JavaScript property enumeration rules. Tuples are represented as arrays.
- Graphs exclude functions, class instances, accessors, symbols, sparse arrays, and opaque runtime handles. Python maps and sets must have hashable decoded keys or members. A TypeScript implementation belongs under `src/` and is loaded as ESM.
- Test capture instruments configured synchronous module exports. Test setup, external processes, keyword-only calls, and asynchronous activity outside the call are outside the replay model. Unit replay compares returns, thrown error types, and per-call output. Native writes that bypass Node's streams fail the replay protocol.
- Clock pinning covers wall-clock timestamps and the shared `random.random()` / `Math.random()` stream. OS entropy, monotonic clocks, third-party random generators, and scheduling can still vary. The result covers the cases exercised against the specific revisions. The source check detects common forms of pasted answers and the gate probes additional inputs when the generator can supply them.
- The tool executes the source, candidate, and local quality configuration. Use trusted projects. `record --sandbox` requires bubblewrap on Linux or sandbox-exec on macOS and fails closed on backend errors. It applies a read-only source mount or write restrictions, network isolation, and CPU and wall-clock limits to Python recording. For a sandboxed recording the gate also requires isolation for fresh Python probes. TypeScript replay and quality commands run as local subprocesses.

## Unit migration commands

| Command                          | What it does                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `bridge <repo> <source-file>`    | Creates a unit with TypeScript stubs and local quality configuration                                      |
| `enable <pkg>` / `disable <pkg>` | Applies or removes one switch in the original module after gate                                           |
| `fuzz <pkg>`                     | Replays newly generated cases and saves inputs that disagree                                              |
| `bench <pkg>`                    | Measures the median batch time for each implementation, including original runtime and toolchain overhead |
| `report <pkg>`                   | Writes a Markdown report and pull request card                                                            |
| `map [repo]` / `log [repo]`      | Reads unit status and the append-only audit                                                               |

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

| Application         | Exchanges matched | Fallback before lift  |
| ------------------- | ----------------: | --------------------- |
| is-docker 3.0.0 CLI |             3 / 3 | 3 / 3 → 0 / 3         |
| HTTP ledger service |             5 / 5 | 5 / 5 → 3 / 5 → 0 / 5 |

Run `pnpm proof:apps` for the pinned is-docker CLI and the HTTP ledger proof. The proof checks progressive routing, earlier lift refusal, deliberate drift, and execution after removing each original entry point.
