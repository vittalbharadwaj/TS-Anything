# ts-anything repository guide

Use pnpm 10, supported Node 20 or 22, Python 3.10+, and Go 1.22+. Keep tooling in strict TypeScript. Put migration artifacts under the target repository's `ts-port/` directory. The in-place switch marker and explicitly requested MCP client configuration are the exceptions.

Before accepting changes, run `pnpm build`, `pnpm lint`, `pnpm test`, `pnpm coverage`, and `pnpm selftest`. The proof scripts are `pnpm proof`, `pnpm proof:js`, `pnpm proof:go`, and `pnpm proof:apps`. Keep benchmark measurements local and label what the timing includes.

Update CLAUDE.md, DECISIONS.md, and docs/STATUS.md with new evidence. Preserve user corrections and mark any unverified platform or release claim explicitly.
