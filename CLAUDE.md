# Working on ts-anything

Phase 1 covers Python to TypeScript recording, replay, gate, and selftest.
The caller supplies the TypeScript implementation. Keep case capture and replay local.
Use only approved dependencies and preserve deterministic case files.

Run `pnpm build`, `pnpm lint`, `pnpm test`, `pnpm coverage`, `pnpm selftest`, and `pnpm proof` before reporting the phase.
Update DECISIONS.md and this file at every phase boundary.

The Phase 1 acceptance fixture is `examples/pyhumps/ts-port/humps`. Keep its inputs independent from its TypeScript implementation and reproduce the gate results before changing its status. Start with the replay diff when a port diverges.

## Phase 2

The CLI supports Python and JavaScript unit migration. Keep switch artifacts and audit entries under the target repository's `ts-port/`. Reproduce the JavaScript proof with `pnpm proof:js`. Run the full `pnpm selftest` before changing bridge receipt or state semantics.
