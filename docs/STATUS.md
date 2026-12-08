# Verification status

## v0.2 large library proofs on Linux

The Python, JavaScript and Go unit plugins each passed a gate against more than 3,000 lines of third-party source. The table identifies the exercised API. Run `pnpm proof:large NAME` with the name in the last column.

| Plugin     | Status and API                                                    | Recorded matches | Command name |
| ---------- | ----------------------------------------------------------------- | ---------------: | ------------ |
| Python     | Tested, English and Serbian Snowball stemmers                     |    12,176/12,176 | snowball     |
| JavaScript | Tested, translated pako compression and Node-backed decompression |    10,064/10,064 | pako         |
| Go         | Tested, French, Portuguese and Spanish Snowball stemmers          |    18,264/18,264 | go-stemmers  |
| Go         | Tested additional native Brotli decoder replacement               |      5,064/5,064 | brotli       |

**Verified languages: none. Tested languages: Python, JavaScript and Go.** Verification requires a passing port of a 3,000+ line third-party project whose implementation was written by the agent without delegating the algorithm to a built-in. Passing the behavioral gate is a separate result.

The agent wrote three local generators: [Python Snowball](../proofs/v02/snowball/translate.py), [Go Snowball](../proofs/v02/go-stemmers/translate.py), and [pako](../proofs/v02/pako/translate.py). They emitted all 3,363, 3,326 and 3,480 generated TypeScript lines, respectively. Upstream Snowball compilers had already emitted the source-language state machines. The pako generator mechanically adapted published JavaScript compression code, and the decompressor calls Node zlib. The Go Brotli port also calls Node zlib. See the [authored/generated breakdown](runs/phase-a.md).

| App             | Upstream lines | Authored TS | Generated TS | Recorded matches | Built-in use                 | Status |
| --------------- | -------------: | ----------: | -----------: | ---------------: | ---------------------------- | ------ |
| RangeHTTPServer |            147 |          86 |            0 |      5,000/5,000 | File I/O and path resolution | Tested |

Both the [base58 CLI](runs/a-base58-02.log) and [RangeHTTPServer](runs/a-range-04.log) matched 5,000/5,000 exchanges, reached zero fallback and ran lifted with the original entry point removed.

[Authored and generated TypeScript lines, fresh probes, batch timings, failures and complete logs](runs/phase-a.md)

## v0.1 regression proofs on Linux

| Target                                                       | Status                                                      | Reproduce                          |
| ------------------------------------------------------------ | ----------------------------------------------------------- | ---------------------------------- |
| Python / pyhumps 3.8.0                                       | Tested on ten public exports                                | `pnpm proof`                       |
| JavaScript / escape-string-regexp 5.0.0                      | Tested on its default export                                | `pnpm proof:js`                    |
| Go / agnivade/levenshtein v1.2.1                             | Tested on ComputeDistance, 606 recorded and 32 fresh cases  | `pnpm proof:go`                    |
| CLI / is-docker 3.0.0 and HTTP ledger                        | Verified at zero fallback for the recorded exchanges        | `pnpm proof:apps`                  |
| Local unit, quality, agent, MCP, app, and Go negative checks | See DECISIONS.md for observed outcomes                      | `pnpm selftest`                    |
| Local npm archive, installed CLI, and npx                    | Verified locally, including replay from an installed prefix | `pnpm pack:release` and RELEASE.md |

The successful local npm dry run used `npm publish --dry-run --access public --provenance ./release/ts-anything-0.1.0.tgz`. It did not publish or obtain a provenance attestation.

The upstream hashes and URLs are defined beside the proof commands in scripts/. GitHub Actions declares Linux, macOS, and Windows jobs for Node 20 and 22. The checks below distinguish published pipeline configuration from observed execution.

## v0.2 hardening on Linux

All three correct clock ports matched 16/16 calls. The targeted run rejected 12 behavior mutations per language (36 total) and four additional JavaScript implementations that passed recorded replay. See the [hardening results and reproduction commands](runs/phase-b.md).

| Package   | Covered lines | Line coverage |
| --------- | ------------: | ------------: |
| bridges   |        30/137 |        21.89% |
| cli       |     260/5,431 |         4.78% |
| core      |       458/460 |        99.56% |
| mcp       |       126/136 |        92.64% |
| recorders |        92/609 |        15.10% |

These are Vitest V8 measurements. CLI selftest and proof subprocesses run separately. [Per-file coverage and package totals](runs/b-coverage.log)

## Not verified

| Target                                 | Current scope and exact check                                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Successful Linux sandbox recording     | The Cloud host rejects nested bubblewrap user namespace setup. On a Linux host with bubblewrap, run `pnpm build`, `pnpm ts-anything doctor`, and `pnpm proof --sandbox`. Expect a successful recording and proof.                                                                                                                      |
| Successful macOS sandbox recording     | On macOS with sandbox-exec, Node, pnpm, Python, and Go, run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm ts-anything doctor`, and `pnpm proof --sandbox`.                                                                                                                                                                     |
| macOS and Windows matrix               | With Node 20 and 22, Python, Go, and pnpm installed, run the steps in .github/workflows/ci.yml on each host. The native recording sandbox has no Windows backend.                                                                                                                                                                      |
| GitHub Actions hosted release          | Push to the intended repository and confirm all six CI jobs succeed. Run the Release workflow there after configuring trusted publishing and confirming the intended version.                                                                                                                                                          |
| Docker distribution                    | **Not verified.** The build verified the pinned Go archive and packed the CLI. The final runtime dependency installation failed with `ENOSPC`. See Docker commands below.                                                                                                                                                              |
| Homebrew installation                  | After npm publishes the exact release archive, run `brew install --build-from-source Formula/ts-anything.rb`, `ts-anything --version`, and `brew test ts-anything`.                                                                                                                                                                    |
| npm publishing and provenance          | Configure the npm trusted publisher for .github/workflows/release.yml. Run the release workflow and check `npm view ts-anything@0.1.0 version` and the provenance section on the npm package page. The registry currently returns an old unpublished-name record. Publishing rights have to be confirmed by an authorized npm account. |
| End-to-end IDE and agent client launch | On a workstation with the five clients installed, run `ts-anything setup .`, open the trusted project in each client, and call its `analyze` MCP tool. Project config generation and SDK stdio communication are exercised locally.                                                                                                    |

## Docker commands

Run on a Docker host with room for both build stages.

```sh
docker build -t ts-anything:0.1.0 .
docker run --rm ts-anything:0.1.0 --version
docker run --rm ts-anything:0.1.0 selftest
```

For a configured proxy requiring its CA, use this build command.

```sh
docker build --secret id=proxy_ca,src="$CODEX_PROXY_CERT" -t ts-anything:0.1.0 .
```
