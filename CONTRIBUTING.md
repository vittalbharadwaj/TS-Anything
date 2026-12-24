# Contributing

Install dependencies with `pnpm install --frozen-lockfile`. Build with `pnpm build` and use `pnpm ts-anything --help` to explore the local CLI.

Use strict TypeScript and the existing versioned case schema. For behavioral regressions, add a fixture that succeeds with the correct port and fails for an incorrect port. Keep test input generation separate from the port. Do not check in private recordings, runtime state, or upstream proof archives.

Run build, lint, tests, coverage, and selftest before opening a change. Questions about supported runtime behavior belong in docs/STATUS.md. Update DECISIONS.md when a decision changes what gate or lift accepts. Use a conventional commit and add a Changeset for a user-facing release change.

For documentation changes, preview the static guide with `python3 -m http.server 8100 --directory website`. Keep the README, guide and llms.txt aligned. Link measured results to the corresponding run log and disclose any generated code or native delegation. See [accessibility checks](ACCESSIBILITY.md).
