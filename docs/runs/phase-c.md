# Phase C on Linux amd64

The starting commit was `18404a8`. The build used Node 22.23.5, pnpm 10.15.1 and Go 1.27.4. The pinned archive checksum passed. This run retained the package version 0.1.0 while developing v0.2.

The earlier VFS host ran out of disk space during package installation and later when creating a container layer. The recovered Dockerfile builds in temporary mounts, uses the lockfile to deploy production dependencies offline, and removes apt metadata and the downloaded Go archive in the same layer. The restored workspace had 7.5 GiB available before setup. Registry connection resets during the build recovered on pnpm retries.

```sh
docker build --secret id=proxy_ca,src="$CODEX_PROXY_CERT" --progress=plain -t ts-anything:phase-c .
docker image inspect --format '{{.Size}} bytes' ts-anything:phase-c
# 595192784 bytes
docker run --rm ts-anything:phase-c --version
# 0.1.0
```

`pnpm pack:deb` built `ts-anything_0.1.0_amd64.deb`. The native package includes the CLI's locked production dependency tree. The six OS/Node combinations were checked by parsing the workflow YAML. The generated Scoop JSON and both SHA-256 values were checked against the same local npm archive.

```text
Package: ts-anything
Version: 0.1.0
Architecture: amd64
PASS archive and both manifests agree; rejected 3/3 corrupt distributions
```

See [platform checks](../STATUS.md) for reproduction commands and remaining host tests.

The extracted Debian entry point printed `0.1.0` when invoked with `--version`. The [build](c-build.log), [lint](c-lint.log) and [19 Vitest tests with V8 coverage](c-tests.log) passed. Core line coverage was 458/460 (99.56%). The [cumulative selftest](c-selftest.log) runs separately from that coverage measurement.
