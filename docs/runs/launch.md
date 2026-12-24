# Launch rehearsal

Ran the README commands from a clean export of `e9e10b3a862770e2550269a5f62ffcdee8f3aaf7` on Linux x64 with Node 22.23.5, pnpm 10.15.1, Python 3.12.14 and Go 1.27.4. All four commands exited 0. The sandbox probe reported a read-only filesystem while setting up the bubblewrap UID map. The proof ran unsandboxed.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm ts-anything doctor
pnpm proof
```

Selected output from the pinned pyhumps 3.8.0 proof follows. The [runner](../../scripts/proof.mjs) checks the archive hash before extracting it.

```text
Recorded 1150 cases (760 generated, 390 given, 0 from tests)
Recorded 1150 cases (760 generated, 390 given, 0 from tests)
Reproducible recording · 1150 distinct calls across 10 exports
1150/1150 recorded cases matched
PASS recorded replay 1150/1150
PASS fresh generated replay 320/320
PASS gate
```

## One-line failure

In the disposable copy of [port.ts](../../examples/pyhumps/ts-port/humps/src/port.ts), the only edit changed the separator in `decamelize`.

```diff
-    return isUpper(word) || numeric.test(word) ? value : caseWords(word, '_');
+    return isUpper(word) || numeric.test(word) ? value : caseWords(word, '-');
```

```sh
pnpm ts-anything diff examples/pyhumps/ts-port/humps
pnpm ts-anything gate examples/pyhumps/ts-port/humps
```

Both exited 1. The gate reported 973 matches out of 1,150. Case 0078 used the input `v3Lus8B`. The excerpt shows the match count and that case.

```text
Recorded replay: 973/1150 matched
0078-119ebc4bb121 decamelize /result/value/root: expected "v3_lus8_b", got "v3-lus8-b"
```

After restoring the original file, the same gate command exited 0. The recording's SHA-256 before and after was `4746cfbd4df7c553543709f22e2a8ad3f959e427c18cdeb299bd65c9ac87c69c`.

```text
PASS recorded replay 1150/1150
PASS source checks (any, suppressions, stubs, recorded-answer literals)
PASS fresh generated replay 320/320
PASS tsc --noEmit
PASS ESLint
PASS Vitest
PASS gate
```

## Privacy review

At intake, the local scan covered 200 tracked files, 10 commits, 281 reachable Git blobs, four additional dangling blobs and local Git metadata. It checked filenames, private key markers, common provider token formats, credential assignments, opaque strings, URL hosts, email addresses and absolute paths. This was a pattern scan with manual review. It can miss unusual or encoded secrets.

- All ten original commits include a personal author and committer email. It is also in the local reflogs. The address is intentionally omitted here. Review locally with `git log --all --format="%h %an <%ae> %cn <%ce>"`. Keep this output private.
- Archived run output in `docs/runs/` and `website/runs/` contains absolute build, toolchain and scratch paths. No personal home directory was identified. The paths identify the build environment. Historical evidence is unchanged.
- No likely credential or temporary hosted preview link was identified. Matches included a GitHub Actions secret reference, test fixture addresses, dependency metadata and encoded example payloads. Loopback URLs are used by local examples and tests.
- Before uploading, confirm the owner accepts the history exposure. Keep the ZIP private. Review future revisions and CI logs separately. No history was rewritten.
