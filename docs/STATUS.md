# Verification status

## Demonstrated on Linux

| Target                                                       | Status                                                       | Reproduce                          |
| ------------------------------------------------------------ | ------------------------------------------------------------ | ---------------------------------- |
| Python / pyhumps 3.8.0                                       | Verified on ten public exports                               | `pnpm proof`                       |
| JavaScript / escape-string-regexp 5.0.0                      | Verified on its default export                               | `pnpm proof:js`                    |
| Go / agnivade/levenshtein v1.2.1                             | Verified on ComputeDistance, 606 recorded and 32 fresh cases | `pnpm proof:go`                    |
| CLI / is-docker 3.0.0 and HTTP ledger                        | Verified at zero fallback for the recorded exchanges         | `pnpm proof:apps`                  |
| Local unit, quality, agent, MCP, app, and Go negative checks | See DECISIONS.md for observed outcomes                       | `pnpm selftest`                    |
| Local npm archive, installed CLI, and npx                    | Verified locally, including replay from an installed prefix  | `pnpm pack:release` and RELEASE.md |

The successful local npm dry run used `npm publish --dry-run --access public --provenance ./release/ts-anything-0.1.0.tgz`. It did not publish or obtain a provenance attestation.

The upstream hashes and URLs are defined beside the proof commands in scripts/. GitHub Actions declares Linux, macOS, and Windows jobs for Node 20 and 22. The checks below distinguish published pipeline configuration from observed execution.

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
