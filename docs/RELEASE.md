# v0.1.0 release checklist

- [ ] Check a clean checkout with `pnpm install --frozen-lockfile`.
- [x] Build and run the test suite and cumulative selftest on Linux with Node 20 and 22. Run lint and measure core coverage.
- [x] Run `pnpm proof && pnpm proof:js && pnpm proof:go && pnpm proof:apps`.
- [x] Run `pnpm pack:release` and install the generated archive into a clean npm prefix. Check its `ts-anything --version` and `npx --package ./release/ts-anything-0.1.0.tgz ts-anything --help`.
- [ ] Run the hosted matrix and the full container selftest in STATUS.md. The Linux amd64 Docker version smoke test passed.
- [ ] Confirm package-name rights, configure npm trusted publishing, and publish the exact release archive with provenance. Check the recorded digest and version in the registry.
- [ ] Publish and exercise the Homebrew formula against that same archive and digest. Attach the archive and checksum to the GitHub release.
- [ ] Tag the reviewed commit `v0.1.0` and verify the README evidence and platform status against the published release.

## v0.2 release preparation

- [ ] Apply the pending minor Changeset during release preparation and confirm the CLI, MCP and package versions agree.
- [ ] Run the platform-specific checks in STATUS.md, including native arm64, Homebrew, Scoop and the managed Debian installation.
- [ ] Regenerate distribution manifests from the exact tarball being published, run `pnpm selftest:dist`, and compare the published artifact against its SHA-256.
- [ ] Run the manual checks in ACCESSIBILITY.md and review the updated evidence index before publication.
