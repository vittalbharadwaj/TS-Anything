# v0.1.0 release checklist

- [ ] Check a clean checkout with `pnpm install --frozen-lockfile`.
- [x] Build and run the test suite and cumulative selftest on Linux with Node 20 and 22. Run lint and measure core coverage.
- [x] Run `pnpm proof && pnpm proof:js && pnpm proof:go && pnpm proof:apps`.
- [x] Run `pnpm pack:release` and install the generated archive into a clean npm prefix. Check its `ts-anything --version` and `npx --package ./release/ts-anything-0.1.0.tgz ts-anything --help`.
- [ ] Run the macOS and Windows CI jobs and the Docker commands in STATUS.md.
- [ ] Confirm package-name rights, configure npm trusted publishing, and publish the exact release archive with provenance. Check the recorded digest and version in the registry.
- [ ] Publish and exercise the Homebrew formula against that same archive and digest. Attach the archive and checksum to the GitHub release.
- [ ] Tag the reviewed commit `v0.1.0` and verify the README evidence and platform status against the published release.
