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

## Phase C distribution

The Linux amd64 build produced an 18,214,072-byte Debian package. Docker reported 595,192,784 bytes for the multi-stage image. Running `docker run --rm ts-anything:phase-c --version` printed `0.1.0` as the image's default user. The three distribution checks rejected a changed archive, a bad Homebrew digest and a bad Scoop digest. [Phase C run details](runs/phase-c.md)

The CI workflow defines six jobs across Ubuntu, macOS and Windows with Node 20 and 22. The Linux Node 22 job also exercises Debian packaging and Docker. The package manifests use the current CLI version (0.1.0 during v0.2 development) and the SHA-256 of the same npm tarball. Regenerate both manifests whenever the archive changes.

## Phase D documentation

Chromium with JavaScript disabled passed the skip-link, section navigation, log access and page-width checks at 320, 390 and 1440 CSS pixels. All seven site logs match their source files byte for byte. Serve the folder with `python3 -m http.server 8100 --directory website`. The site includes the guide, downloadable run logs and llms.txt. Use ACCESSIBILITY.md for the manual test procedure.

## GitHub launch preparation

The [clean Linux quick start](runs/launch.md) matched 1,150 recorded and 320 fresh pyhumps calls. A one-line separator change failed both diff and gate with 177 mismatches. Restoring the file passed gate against the same recording. The doctor command succeeded and reported bubblewrap unavailable. See the [privacy findings](runs/launch.md#privacy-review) before sharing history.

## Not verified

- **Hosted GitHub CI and visibility** — Follow the [private setup guide](GITHUB.md) only with owner permission. Check all six CI jobs on the latest commit before considering public access. No hosted run or registry publication is part of this rehearsal.

- **Manual assistive technology and platform checks** — Run `python3 -m http.server 8100 --directory website`, open http://localhost:8100 with NVDA or VoiceOver, and follow the keyboard, zoom, table and screen-reader checks in ACCESSIBILITY.md.

### Platform and installation checks

Use a clean checkout with the prerequisites in AGENTS.md. Run these common steps before testing package managers.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm pack:release
pnpm selftest:dist
```

- **Hosted CI, macOS and Windows** — On a pushed branch with Actions enabled, run `gh workflow run ci.yml --ref "$(git branch --show-current)"` and `gh run list --workflow ci.yml --limit 1`, then `gh run watch RUN_ID --exit-status` with the returned ID. Check all six jobs.
- **Homebrew** — After publishing the exact npm tarball used to generate the formula, run `brew tap-new ts-anything/local`, `cp release/ts-anything.rb "$(brew --repo ts-anything/local)/Formula/"`, `brew install --build-from-source ts-anything/local/ts-anything` and `brew test ts-anything/local/ts-anything`.
- **Scoop** — After publishing the same archive, in Windows PowerShell run `scoop install .\release\ts-anything.json`, `ts-anything --version` and `scoop uninstall ts-anything`.
- **Debian system install and native arm64 build** — On a disposable Debian machine with an OS-managed supported Node package, run `pnpm pack:deb`, `sudo apt install ./release/ts-anything_$(node -p 'require("./packages/cli/package.json").version')_$(dpkg --print-architecture).deb`, `ts-anything --version` and `sudo apt remove ts-anything`. Repeat on arm64.
- **Full Docker selftest and arm64 image** — Run the following on native amd64 and arm64 hosts. Add `--secret id=proxy_ca,src="$CODEX_PROXY_CERT"` to the build if your proxy requires a CA.

```sh
docker build --progress=plain -t ts-anything:phase-c .
docker run --rm ts-anything:phase-c --version
docker run --rm ts-anything:phase-c selftest
```

### Sandbox, release and integration checks

- **Linux and macOS isolation** — On Linux with bubblewrap or macOS with sandbox-exec, run `pnpm ts-anything doctor` and `pnpm proof --sandbox`. The earlier Linux host rejected nested namespace creation. Windows has no recording sandbox backend.
- **Hosted release, registry access and provenance** — After confirming package ownership, the release version and npm trusted publisher configuration, an authorized maintainer can publish with `gh workflow run release.yml --ref main`. Check `gh run list --workflow release.yml --limit 1`, `gh run watch RUN_ID --exit-status` and `npm view ts-anything@0.1.0 version dist.integrity dist.attestations` for that version.
- **IDE launches** — On a machine with the clients installed, run `pnpm ts-anything setup .`, open the trusted project in each client and call its MCP `analyze` tool with the checkout path. The local tests cover SDK communication and configuration generation.

## Public launch rehearsal

On Linux with Node 22.23.5, changing the pyhumps separator from underscore to hyphen left 973 of 1,150 recorded calls matching. Both diff and gate exited 1. Restoring the port with unchanged cases passed 1,150 recorded and 320 fresh calls. This checks the included port only.
