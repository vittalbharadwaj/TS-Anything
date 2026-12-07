import { defineConfig } from 'tsup';

export default defineConfig(
  [
    {
      entry: ['packages/core/src/index.ts'],
      outDir: 'packages/core/dist',
      dts: true,
    },
    {
      entry: ['packages/recorders/src/index.ts'],
      outDir: 'packages/recorders/dist',
      dts: true,
    },
    {
      entry: [
        'packages/cli/src/index.ts',
        'packages/cli/src/replay-worker.ts',
        'packages/cli/src/app-worker.ts',
      ],
      noExternal: ['zod'],
      outDir: 'packages/cli/dist',
    },
  ].map((config) => ({
    ...config,
    clean: true,
    format: ['esm'],
    target: 'node20',
    external: [
      'typescript',
      'zod',
      'execa',
      'commander',
      '@modelcontextprotocol/sdk',
    ],
    sourcemap: true,
  })),
);
